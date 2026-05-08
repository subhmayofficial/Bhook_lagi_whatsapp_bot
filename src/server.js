import express from "express";
import session from "express-session";
import path from "path";
import { fileURLToPath } from "url";
import { getSetting, setSetting } from "./db.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function createServer(db) {
  const app = express();
  const sessionSecret =
    process.env.SESSION_SECRET || "dev-only-change-session-secret";

  app.use(express.json({ limit: "1mb" }));
  app.use(
    session({
      secret: sessionSecret,
      resave: false,
      saveUninitialized: false,
      cookie: { httpOnly: true, maxAge: 7 * 24 * 60 * 60 * 1000, sameSite: "lax" },
    })
  );

  const requireAdmin = (req, res, next) => {
    if (req.session?.admin) return next();
    return res.status(401).json({ error: "Unauthorized" });
  };

  const adminPassword = process.env.ADMIN_PASSWORD || "change-me-now";

  app.post("/api/auth/login", (req, res) => {
    const p = req.body?.password;
    if (p && p === adminPassword) {
      req.session.admin = true;
      return res.json({ ok: true });
    }
    res.status(401).json({ error: "Invalid password" });
  });

  app.post("/api/auth/logout", (req, res) => {
    req.session.destroy(() => res.json({ ok: true }));
  });

  app.get("/api/auth/me", (req, res) => {
    res.json({ admin: !!req.session?.admin });
  });

  app.get("/api/orders", requireAdmin, (req, res) => {
    const status = req.query.status;
    let rows;
    if (status && typeof status === "string") {
      rows = db
        .prepare(
          `SELECT * FROM orders WHERE status = ? ORDER BY datetime(created_at) DESC LIMIT 500`
        )
        .all(status);
    } else {
      rows = db
        .prepare(`SELECT * FROM orders ORDER BY datetime(created_at) DESC LIMIT 500`)
        .all();
    }
    res.json(rows);
  });

  app.patch("/api/orders/:id", requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const status = req.body?.status;
    const allowed = [
      "pending",
      "confirmed",
      "preparing",
      "ready",
      "completed",
      "cancelled",
    ];
    if (!allowed.includes(status)) {
      return res.status(400).json({ error: "Invalid status" });
    }
    const r = db.prepare(`UPDATE orders SET status = ? WHERE id = ?`).run(status, id);
    if (r.changes === 0) return res.status(404).json({ error: "Not found" });
    res.json({ ok: true });
  });

  app.get("/api/inventory", requireAdmin, (req, res) => {
    const rows = db.prepare(`SELECT * FROM inventory ORDER BY name`).all();
    res.json(rows);
  });

  app.post("/api/inventory", requireAdmin, (req, res) => {
    const { name, description, price, quantity, unit, active } = req.body || {};
    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: "name required" });
    }
    try {
      const r = db
        .prepare(
          `INSERT INTO inventory (name, description, price, quantity, unit, active, updated_at)
           VALUES (?,?,?,?,?,?, datetime('now'))`
        )
        .run(
          String(name).trim(),
          description != null ? String(description) : "",
          Number(price) || 0,
          Math.max(0, Math.floor(Number(quantity) || 0)),
          unit ? String(unit) : "portion",
          active === undefined ? 1 : active ? 1 : 0
        );
      res.json({ id: r.lastInsertRowid });
    } catch (e) {
      if (String(e.message).includes("UNIQUE")) {
        return res.status(409).json({ error: "Item name already exists" });
      }
      throw e;
    }
  });

  app.patch("/api/inventory/:id", requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const cur = db.prepare(`SELECT * FROM inventory WHERE id = ?`).get(id);
    if (!cur) return res.status(404).json({ error: "Not found" });

    const b = req.body || {};
    const name = b.name !== undefined ? String(b.name).trim() : cur.name;
    const description = b.description !== undefined ? String(b.description) : cur.description;
    const price = b.price !== undefined ? Number(b.price) : cur.price;
    const quantity =
      b.quantity !== undefined ? Math.max(0, Math.floor(Number(b.quantity))) : cur.quantity;
    const unit = b.unit !== undefined ? String(b.unit) : cur.unit;
    const active = b.active !== undefined ? (b.active ? 1 : 0) : cur.active;

    try {
      db.prepare(
        `UPDATE inventory SET name=?, description=?, price=?, quantity=?, unit=?, active=?, updated_at=datetime('now') WHERE id=?`
      ).run(name, description, price, quantity, unit, active, id);
      res.json({ ok: true });
    } catch (e) {
      if (String(e.message).includes("UNIQUE")) {
        return res.status(409).json({ error: "Item name already exists" });
      }
      throw e;
    }
  });

  app.delete("/api/inventory/:id", requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const r = db.prepare(`DELETE FROM inventory WHERE id = ?`).run(id);
    if (r.changes === 0) return res.status(404).json({ error: "Not found" });
    res.json({ ok: true });
  });

  app.get("/api/settings", requireAdmin, (req, res) => {
    res.json({
      geminiEnabled: getSetting(db, "gemini_enabled", "1") === "1",
      botPaused: getSetting(db, "bot_paused", "0") === "1",
      systemPromptExtra: getSetting(db, "system_prompt_extra", ""),
    });
  });

  app.patch("/api/settings", requireAdmin, (req, res) => {
    const b = req.body || {};
    if (b.geminiEnabled !== undefined) {
      setSetting(db, "gemini_enabled", b.geminiEnabled ? "1" : "0");
    }
    if (b.botPaused !== undefined) {
      setSetting(db, "bot_paused", b.botPaused ? "1" : "0");
    }
    if (b.systemPromptExtra !== undefined) {
      setSetting(db, "system_prompt_extra", String(b.systemPromptExtra));
    }
    res.json({ ok: true });
  });

  app.use(express.static(path.join(__dirname, "..", "public")));

  return app;
}
