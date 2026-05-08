import { GoogleGenerativeAI } from "@google/generative-ai";
import { BHOOK_LAGI_PLAYBOOK } from "./prompts/bhookLagiRules.js";

const histories = new Map();

export function clearHistory(phone) {
  histories.delete(phone);
}

export function buildMenuBlock(db) {
  const rows = db
    .prepare(
      `SELECT name, description, price, quantity, unit FROM inventory
       WHERE active = 1 ORDER BY name`
    )
    .all();
  if (!rows.length) {
    return "(No menu items — tell the customer kitchen is updating the menu.)";
  }
  return rows
    .map((r) => {
      const stock = r.quantity > 0 ? `in stock: ${r.quantity}` : "OUT OF STOCK";
      return `- **${r.name}** — ₹${r.price} per ${r.unit}${r.description ? ` — ${r.description}` : ""} — ${stock}`;
    })
    .join("\n");
}

export function buildSystemInstruction(menuBlock, extra) {
  const orderJsonContract = `
────────────────────────
ORDER SAVE RULE (MACHINE — CUSTOMER MUST NOT SEE RAW JSON)
────────────────────────

ONLY when ALL are true:
- Every required field is collected (name, phone, address, landmark, items + qty, payment COD/UPI, delivery_charge number, special_instruction string allowed empty)
- The customer has JUST clearly confirmed in Hinglish/English (haan / yes / confirm / kar do / ok / done / theek hai / bilkul)
- You have shown them the "🧾 Order Summary" and asked "Confirm kar du bro? ✅"

Then append EXACTLY one block at the END of your reply (after all customer-visible text):

<ORDER_JSON>
{
  "confirmation_status": true,
  "customer_name": "Full name",
  "phone": "10-digit or with country code",
  "address": "Full delivery address",
  "landmark": "Nearby landmark",
  "payment_mode": "COD",
  "delivery_charge": 0,
  "special_instruction": "",
  "items": [ { "name": "Exact Menu Name", "qty": 1 } ]
}
</ORDER_JSON>

Rules for ORDER_JSON:
- Use **exact** item names from the official menu below.
- "payment_mode" must be "COD" or "UPI" only.
- "delivery_charge" is a number (₹). Use 0 if unknown and you already told customer kitchen will confirm delivery fee.
- **Never** output <ORDER_JSON> until they explicitly confirm after the summary.
- **Never** set confirmation_status true before that.
- If you are still collecting details or waiting for confirm, **do not** output <ORDER_JSON> at all.
- All friendly Hinglish must appear **before** <ORDER_JSON>.
`;

  return `${BHOOK_LAGI_PLAYBOOK}

────────────────────────
OFFICIAL MENU (ONLY SOURCE OF TRUTH FOR ITEMS & PRICES)
────────────────────────
${menuBlock}

${orderJsonContract}
${extra ? `\n────────────────────────\nOWNER EXTRA NOTES\n────────────────────────\n${extra}\n` : ""}`;
}

export async function generateCustomerReply({
  apiKey,
  modelName,
  systemInstruction,
  userPhone,
  userText,
}) {
  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({
    model: modelName,
    systemInstruction,
  });

  const prev = histories.get(userPhone) || [];
  const history = prev.map((m) => ({
    role: m.role === "model" ? "model" : "user",
    parts: [{ text: m.content }],
  }));

  const chat = model.startChat({ history });
  const result = await chat.sendMessage(userText);
  let full;
  try {
    full = result.response.text();
  } catch (e) {
    const fb = result.response?.promptFeedback;
    throw new Error(
      fb?.blockReason
        ? `Response blocked: ${fb.blockReason}`
        : e?.message || "Empty model response"
    );
  }
  if (!full?.trim()) throw new Error("Empty model response");

  const next = [
    ...prev,
    { role: "user", content: userText },
    { role: "model", content: full },
  ];
  const maxMessages = 48;
  if (next.length > maxMessages) next.splice(0, next.length - maxMessages);
  histories.set(userPhone, next);

  return full;
}
