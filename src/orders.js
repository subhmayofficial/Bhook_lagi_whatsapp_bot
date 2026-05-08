function normalizeName(s) {
  return String(s || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function normalizePhone(p) {
  const d = String(p || "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : d;
}

function normalizePaymentMode(m) {
  const u = String(m || "")
    .trim()
    .toUpperCase();
  if (u === "COD" || u === "CASH" || u === "CASH ON DELIVERY") return "COD";
  if (u === "UPI" || u.includes("UPI")) return "UPI";
  return "";
}

export function splitAssistantReply(full) {
  const text = String(full || "");
  const start = text.indexOf("<ORDER_JSON>");
  const end = text.indexOf("</ORDER_JSON>");
  if (start === -1 || end === -1 || end <= start) {
    return { userFacing: text.trim(), orderPayload: null };
  }
  const userFacing = text.slice(0, start).trim();
  const jsonRaw = text.slice(start + "<ORDER_JSON>".length, end).trim();
  let orderPayload = null;
  try {
    orderPayload = JSON.parse(jsonRaw);
  } catch {
    orderPayload = null;
  }
  return { userFacing, orderPayload };
}

export function buildKitchenSummary({
  customerName,
  phone,
  address,
  landmark,
  lines,
  special,
  paymentMode,
  grandTotal,
}) {
  const itemLines = lines
    .map((r) => `- ${r.qty}x ${r.name} — ₹${r.unitPrice}`)
    .join("\n");
  return `🚨 NEW BHOOK LAGI ORDER

Customer: ${customerName}
Phone: ${phone}
Address: ${address}
Landmark: ${landmark}

Items:
${itemLines}

Special Instruction:
${special || "None"}

Payment Mode: ${paymentMode}
Total Amount: ₹${grandTotal}

Status: PREPARE NOW`;
}

export function createOrderFromAiPayload(db, waId, waPushname, payload) {
  if (!payload || typeof payload !== "object") {
    throw new Error("Invalid order payload");
  }

  if (payload.confirmation_status !== true) {
    throw new Error(
      "Order not confirmed — customer must clearly say haan/yes/confirm before saving."
    );
  }

  const customerName = String(payload.customer_name || "").trim();
  const phoneRaw = String(payload.phone || "").trim();
  const address = String(payload.address || "").trim();
  const landmark = String(payload.landmark || "").trim();
  const paymentMode = normalizePaymentMode(payload.payment_mode);
  const phone = normalizePhone(phoneRaw);

  if (customerName.length < 2) throw new Error("Customer name required");
  if (phone.length < 10) throw new Error("Valid 10-digit phone required");
  if (address.length < 5) throw new Error("Full address required");
  if (landmark.length < 2) throw new Error("Landmark required");
  if (!paymentMode) throw new Error("Payment mode must be COD or UPI");

  let deliveryCharge = Number(payload.delivery_charge);
  if (!Number.isFinite(deliveryCharge) || deliveryCharge < 0) deliveryCharge = 0;
  if (deliveryCharge > 250) deliveryCharge = 250;

  const special =
    typeof payload.special_instruction === "string"
      ? payload.special_instruction.trim()
      : "";

  if (!Array.isArray(payload.items)) {
    throw new Error("Invalid items in order");
  }

  const invRows = db
    .prepare(
      `SELECT id, name, price, quantity, active FROM inventory WHERE active = 1`
    )
    .all();
  const byName = new Map(invRows.map((r) => [normalizeName(r.name), r]));

  const resolved = [];
  for (const line of payload.items) {
    const key = normalizeName(line.name);
    const inv = byName.get(key);
    if (!inv) throw new Error(`Unknown item: ${line.name}`);
    const qty = Math.max(1, Math.floor(Number(line.qty) || 1));
    if (qty > inv.quantity) {
      throw new Error(`Not enough stock for ${inv.name} (have ${inv.quantity})`);
    }
    resolved.push({
      inventoryId: inv.id,
      name: inv.name,
      qty,
      unitPrice: inv.price,
      lineTotal: inv.price * qty,
    });
  }

  if (!resolved.length) throw new Error("No items in order");

  const foodSubtotal = resolved.reduce((s, x) => s + x.lineTotal, 0);
  const grandTotal = foodSubtotal + deliveryCharge;

  const kitchenSummary = buildKitchenSummary({
    customerName,
    phone: phoneRaw || phone,
    address,
    landmark,
    lines: resolved,
    special,
    paymentMode,
    grandTotal,
  });

  const notes = special || null;

  const insertOrder = db.prepare(`
    INSERT INTO orders (
      wa_id, customer_label, status, items_json, total, notes,
      customer_name, customer_phone, delivery_address, landmark, payment_mode,
      delivery_charge, food_subtotal, kitchen_summary
    )
    VALUES (?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const dec = db.prepare(
    `UPDATE inventory SET quantity = quantity - ?, updated_at = datetime('now') WHERE id = ?`
  );

  let orderId;
  const tx = db.transaction(() => {
    const r = insertOrder.run(
      waId,
      waPushname || null,
      JSON.stringify(resolved),
      grandTotal,
      notes,
      customerName,
      phone,
      address,
      landmark,
      paymentMode,
      deliveryCharge,
      foodSubtotal,
      kitchenSummary
    );
    orderId = r.lastInsertRowid;
    for (const row of resolved) dec.run(row.qty, row.inventoryId);
  });
  tx();

  return { orderId, total: grandTotal, foodSubtotal, deliveryCharge, items: resolved };
}
