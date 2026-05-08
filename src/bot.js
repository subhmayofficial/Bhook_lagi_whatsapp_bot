import qrcode from "qrcode-terminal";
import pkg from "whatsapp-web.js";
import { getSetting } from "./db.js";
import { buildMenuBlock, buildSystemInstruction, generateCustomerReply } from "./gemini.js";
import { createOrderFromAiPayload, splitAssistantReply } from "./orders.js";

const { Client, LocalAuth } = pkg;

const processedMessageIds = new Set();

/** Private 1:1 chats use @c.us (phone) or @lid (linked id). Groups use @g.us. */
function isDirectUserChat(jid) {
  if (!jid || typeof jid !== "string") return false;
  if (jid === "status@broadcast") return false;
  return jid.endsWith("@c.us") || jid.endsWith("@lid");
}

async function safeReply(msg, client, text) {
  const t = String(text || "").trim();
  if (!t) return;
  try {
    await msg.reply(t);
  } catch (e) {
    console.error("[Bhook Lagi] msg.reply failed, trying sendMessage:", e?.message || e);
    await client.sendMessage(msg.from, t);
  }
}

function formatMenuFallback(db) {
  const rows = db
    .prepare(
      `SELECT name, price, quantity, unit FROM inventory WHERE active = 1 AND quantity > 0 ORDER BY name`
    )
    .all();
  if (!rows.length) return "Menu is being updated. Please try again soon.";
  const lines = rows.map((r) => `• ${r.name} — ₹${r.price}/${r.unit} (qty ${r.quantity})`);
  return `*Bhook Lagi — today's menu*\n\n${lines.join("\n")}\n\nReply here to order; our AI assistant will help.`;
}

export function startBot(db) {
  const authDataPath = process.env.WEBJS_AUTH_PATH?.trim() || ".wwebjs_auth";
  const client = new Client({
    authStrategy: new LocalAuth({ dataPath: authDataPath }),
    puppeteer: {
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
        "--disable-accelerated-2d-canvas",
      ],
    },
  });

  client.on("qr", (qr) => {
    console.log("Scan QR (WhatsApp → Linked devices):");
    qrcode.generate(qr, { small: true });
  });

  client.on("ready", () => {
    console.log("WhatsApp bot ready (Bhook Lagi).");
  });

  const handleIncoming = async (msg) => {
    try {
      if (msg.fromMe) return;
      if (msg.isStatus) return;
      if (!isDirectUserChat(msg.from)) return;

      const sid = msg.id?._serialized;
      if (sid) {
        if (processedMessageIds.has(sid)) return;
        processedMessageIds.add(sid);
        if (processedMessageIds.size > 5000) processedMessageIds.clear();
      }

      const text = msg.body?.trim() ?? "";
      if (!text) return;

      const waId = msg.from;
      let customerLabel = waId;
      try {
        const contact = await msg.getContact();
        customerLabel = contact.pushname || contact.name || waId;
      } catch (e) {
        console.warn("[Bhook Lagi] getContact skipped:", e?.message || e);
      }

      if (process.env.WA_DEBUG === "1") {
        console.log("[Bhook Lagi] msg in:", waId, text.slice(0, 80));
      }

      if (getSetting(db, "bot_paused", "0") === "1") {
        await safeReply(
          msg,
          client,
          "Bhook Lagi is not taking chat orders right now. Please try again later."
        );
        return;
      }

      const lower = text.toLowerCase();
      if (lower === "!ping") {
        await safeReply(msg, client, "pong — Bhook Lagi bot");
        return;
      }
      if (lower === "!menu" || lower === "menu") {
        await safeReply(msg, client, formatMenuFallback(db));
        return;
      }

      const geminiOn = getSetting(db, "gemini_enabled", "1") === "1";
      const apiKey = process.env.GEMINI_API_KEY?.trim();
      const modelName =
        process.env.GEMINI_MODEL?.trim() || "gemini-2.5-flash";

      if (!geminiOn || !apiKey) {
        await safeReply(
          msg,
          client,
          formatMenuFallback(db) +
            (geminiOn && !apiKey
              ? "\n\n_(AI is enabled but GEMINI_API_KEY is missing on the server.)_"
              : "")
        );
        return;
      }

      const menuBlock = buildMenuBlock(db);
      const extra = getSetting(db, "system_prompt_extra", "");
      const systemInstruction = buildSystemInstruction(menuBlock, extra);

      let full;
      try {
        full = await generateCustomerReply({
          apiKey,
          modelName,
          systemInstruction,
          userPhone: waId,
          userText: text,
        });
      } catch (e) {
        const detail = e?.message || String(e);
        console.error("Gemini error:", detail);
        const quota =
          /429|quota|rate-limits/i.test(detail) ||
          /RESOURCE_EXHAUSTED/i.test(detail);
        await safeReply(
          msg,
          client,
          quota
            ? "Our AI hit a usage limit on the cloud. Send MENU for the menu, or try again in a few minutes. If this keeps happening, switch GEMINI_MODEL in .env (e.g. gemini-flash-latest)."
            : "Sorry, our assistant hit a snag. Please try again in a moment or send MENU for the list."
        );
        return;
      }

      const { userFacing, orderPayload } = splitAssistantReply(full);
      let out = userFacing;

      if (orderPayload) {
        try {
          const { orderId, total } = createOrderFromAiPayload(
            db,
            waId,
            customerLabel,
            orderPayload
          );
          out =
            (out ? `${out}\n\n` : "") +
            `✅ *Order #${orderId} lock ho gaya bro!* Total ₹${total}. Kitchen jaldi confirm karegi. Bhook Lagi choose karne ke liye thanks 🍔`;
        } catch (e) {
          console.error("Order save error:", e?.message || e);
          out =
            (out ? `${out}\n\n` : "") +
            `⚠️ Order save nahi ho paya: ${e.message}. Details / spelling check karke dubara try karo bro.`;
        }
      }

      if (!out?.trim()) {
        out =
          "Thanks for messaging Bhook Lagi! Send MENU to see dishes, or say what you'd like to order.";
      }
      await safeReply(msg, client, out);
    } catch (e) {
      console.error("message handler:", e);
    }
  };

  client.on("message_create", handleIncoming);
  client.on("message", handleIncoming);

  client.on("auth_failure", (m) => console.error("Auth failure:", m));
  client.on("disconnected", (reason) => console.log("Disconnected:", reason));

  client.initialize();
  return client;
}
