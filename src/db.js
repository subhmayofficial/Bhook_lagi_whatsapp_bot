import Database from "better-sqlite3";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dbPath = path.join(__dirname, "..", "data", "bhooklagi.db");

function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS inventory (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      description TEXT,
      price REAL NOT NULL DEFAULT 0,
      quantity INTEGER NOT NULL DEFAULT 0,
      unit TEXT NOT NULL DEFAULT 'portion',
      active INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      wa_id TEXT NOT NULL,
      customer_label TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      items_json TEXT NOT NULL,
      total REAL NOT NULL,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
    CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at);
  `);
  ensureOrderColumns(db);
}

function ensureOrderColumns(db) {
  const cols = new Set(
    db.prepare("PRAGMA table_info(orders)").all().map((r) => r.name)
  );
  const additions = [
    ["customer_name", "TEXT"],
    ["customer_phone", "TEXT"],
    ["delivery_address", "TEXT"],
    ["landmark", "TEXT"],
    ["payment_mode", "TEXT"],
    ["delivery_charge", "REAL DEFAULT 0"],
    ["food_subtotal", "REAL"],
    ["kitchen_summary", "TEXT"],
  ];
  for (const [name, def] of additions) {
    if (!cols.has(name)) {
      db.exec(`ALTER TABLE orders ADD COLUMN ${name} ${def}`);
    }
  }
}

function seedIfEmpty(db) {
  const row = db.prepare("SELECT COUNT(*) AS c FROM inventory").get();
  if (row.c > 0) return;

  const insert = db.prepare(
    `INSERT INTO inventory (name, description, price, quantity, unit) VALUES (@name, @desc, @price, @qty, @unit)`
  );
  const defaults = [
    { name: "Butter Chicken", desc: "Rich tomato-butter gravy", price: 249, qty: 40, unit: "portion" },
    { name: "Dal Makhani", desc: "Slow-cooked black lentils", price: 179, qty: 50, unit: "portion" },
    { name: "Paneer Tikka", desc: "Charred cottage cheese, smoky", price: 219, qty: 30, unit: "plate" },
    { name: "Chicken Biryani", desc: "Hyderabadi style, raita", price: 289, qty: 35, unit: "portion" },
    { name: "Veg Fried Rice", desc: "Wok-tossed with spring onion", price: 149, qty: 45, unit: "portion" },
    { name: "Masala Chaas", desc: "Spiced buttermilk", price: 49, qty: 60, unit: "glass" },
  ];
  const tx = db.transaction((rows) => {
    for (const r of rows) insert.run({ name: r.name, desc: r.desc, price: r.price, qty: r.qty, unit: r.unit });
  });
  tx(defaults);

  const defaultsSettings = [
    ["gemini_enabled", "1"],
    ["bot_paused", "0"],
    ["system_prompt_extra", ""],
  ];
  const upsert = db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING`
  );
  for (const [k, v] of defaultsSettings) upsert.run(k, v);
}

export function openDb() {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  migrate(db);
  seedIfEmpty(db);
  return db;
}

export function getSetting(db, key, fallback = "") {
  const r = db.prepare("SELECT value FROM settings WHERE key = ?").get(key);
  return r ? r.value : fallback;
}

export function setSetting(db, key, value) {
  db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(key, String(value));
}
