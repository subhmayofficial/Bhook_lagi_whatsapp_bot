const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

const api = (path, opts = {}) =>
  fetch(path, {
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
    ...opts,
  }).then(async (r) => {
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || r.statusText);
    return data;
  });

function showLogin(err) {
  $("#app").innerHTML = "";
  const wrap = document.createElement("div");
  wrap.className = "login-wrap";
  wrap.innerHTML = `
    <h1>Bhook Lagi</h1>
    <p class="muted">Admin sign-in</p>
    <form id="login-form">
      <input type="password" id="pw" placeholder="Password" autocomplete="current-password" required />
      <button type="submit" class="btn btn-primary" style="width:100%">Sign in</button>
    </form>
    <p class="err" id="login-err"></p>
  `;
  $("#app").appendChild(wrap);
  if (err) $("#login-err").textContent = err;
  $("#login-form").onsubmit = async (e) => {
    e.preventDefault();
    $("#login-err").textContent = "";
    try {
      await api("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ password: $("#pw").value }),
      });
      await boot();
    } catch (ex) {
      $("#login-err").textContent = ex.message;
    }
  };
}

function layoutShell() {
  $("#app").innerHTML = `
    <header>
      <div>
        <h1>Bhook Lagi</h1>
        <span class="tag">Cloud kitchen · Admin</span>
      </div>
      <button type="button" class="btn btn-ghost" id="logout">Log out</button>
    </header>
    <nav class="tabs">
      <button type="button" class="tab active" data-tab="orders">Orders</button>
      <button type="button" class="tab" data-tab="inventory">Inventory</button>
      <button type="button" class="tab" data-tab="bot">Bot & AI</button>
    </nav>
    <main>
      <section class="panel active" id="panel-orders"></section>
      <section class="panel" id="panel-inventory"></section>
      <section class="panel" id="panel-bot"></section>
    </main>
  `;

  $("#logout").onclick = async () => {
    await api("/api/auth/logout", { method: "POST" });
    location.reload();
  };

  $$(".tab").forEach((btn) => {
    btn.onclick = () => {
      $$(".tab").forEach((b) => b.classList.remove("active"));
      $$(".panel").forEach((p) => p.classList.remove("active"));
      btn.classList.add("active");
      $("#panel-" + btn.dataset.tab).classList.add("active");
      if (btn.dataset.tab === "orders") loadOrders();
      if (btn.dataset.tab === "inventory") loadInventory();
      if (btn.dataset.tab === "bot") loadBot();
    };
  });
}

function statusClass(s) {
  return "status-pill status-" + String(s || "").toLowerCase();
}

function formatItems(json) {
  try {
    const arr = JSON.parse(json);
    return arr
      .map((x) => `${x.qty}× ${x.name} @ ₹${x.unitPrice} = ₹${x.lineTotal}`)
      .join("; ");
  } catch {
    return json;
  }
}

function formatOrderDelivery(o) {
  const parts = [];
  if (o.customer_name) parts.push(`<strong>${escapeHtml(o.customer_name)}</strong>`);
  if (o.customer_phone) parts.push(`📞 ${escapeHtml(o.customer_phone)}`);
  if (o.delivery_address) parts.push(`📍 ${escapeHtml(o.delivery_address)}`);
  if (o.landmark) parts.push(`Landmark: ${escapeHtml(o.landmark)}`);
  if (o.payment_mode) parts.push(`💸 ${escapeHtml(o.payment_mode)}`);
  if (o.delivery_charge != null && o.delivery_charge > 0) {
    parts.push(`Delivery ₹${o.delivery_charge}`);
  }
  if (o.food_subtotal != null && o.food_subtotal !== o.total) {
    parts.push(`Food ₹${o.food_subtotal}`);
  }
  return parts.length ? parts.join("<br/>") : "—";
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function kitchenBlock(o) {
  if (!o.kitchen_summary) return "—";
  return `<details><summary class="small muted" style="cursor:pointer">Kitchen note</summary><pre class="small" style="white-space:pre-wrap;margin:0.5rem 0">${escapeHtml(o.kitchen_summary)}</pre></details>`;
}

async function loadOrders() {
  const el = $("#panel-orders");
  el.innerHTML = `<div class="card"><p class="muted">Loading…</p></div>`;
  try {
    const orders = await api("/api/orders");
    const filter = `
      <div class="row">
        <label class="muted">Filter</label>
        <select id="order-filter">
          <option value="">All</option>
          <option value="pending">Pending</option>
          <option value="confirmed">Confirmed</option>
          <option value="preparing">Preparing</option>
          <option value="ready">Ready</option>
          <option value="completed">Completed</option>
          <option value="cancelled">Cancelled</option>
        </select>
        <button type="button" class="btn btn-primary" id="order-refresh">Refresh</button>
      </div>`;

    const rowHtml = (o) => `
      <tr>
        <td>#${o.id}<br/><span class="small muted">${o.created_at}</span></td>
        <td>${o.customer_label || "—"}<br/><span class="small muted">${o.wa_id}</span></td>
        <td class="small">${formatOrderDelivery(o)}</td>
        <td>${formatItems(o.items_json)}</td>
        <td>₹${o.total}</td>
        <td class="small">${kitchenBlock(o)}</td>
        <td><span class="${statusClass(o.status)}">${o.status}</span></td>
        <td>
          <select data-order-id="${o.id}" class="order-status">
            ${["pending", "confirmed", "preparing", "ready", "completed", "cancelled"]
              .map(
                (s) =>
                  `<option value="${s}" ${o.status === s ? "selected" : ""}>${s}</option>`
              )
              .join("")}
          </select>
        </td>
      </tr>`;

    const rows = orders.map((o) => rowHtml(o)).join("");

    el.innerHTML = `
      <div class="card">
        <h2>Orders</h2>
        ${filter}
        <div style="overflow-x:auto">
          <table>
            <thead><tr><th>ID</th><th>WA</th><th>Delivery</th><th>Items</th><th>Total</th><th>Kitchen</th><th>Status</th><th>Update</th></tr></thead>
            <tbody>${rows || '<tr><td colspan="8" class="muted">No orders yet</td></tr>'}</tbody>
          </table>
        </div>
      </div>`;

    $("#order-refresh").onclick = loadOrders;
    $("#order-filter").onchange = async () => {
      const v = $("#order-filter").value;
      const q = v ? "?status=" + encodeURIComponent(v) : "";
      const list = await api("/api/orders" + q);
      /* simplified: reload full panel */
      $("#panel-orders").dataset.filter = v;
      const tbody = $("tbody", el);
      tbody.innerHTML =
        list.map((o) => rowHtml(o)).join("") ||
        '<tr><td colspan="8" class="muted">No orders</td></tr>';
      bindOrderStatus();
    };

    function bindOrderStatus() {
      $$(".order-status", el).forEach((sel) => {
        sel.onchange = async () => {
          const id = sel.dataset.orderId;
          try {
            await api("/api/orders/" + id, {
              method: "PATCH",
              body: JSON.stringify({ status: sel.value }),
            });
            await loadOrders();
          } catch (ex) {
            alert(ex.message);
          }
        };
      });
    }
    bindOrderStatus();
  } catch (ex) {
    el.innerHTML = `<div class="card err">${ex.message}</div>`;
  }
}

async function loadInventory() {
  const el = $("#panel-inventory");
  el.innerHTML = `<div class="card"><p class="muted">Loading…</p></div>`;
  try {
    const items = await api("/api/inventory");
    el.innerHTML = `
      <div class="card">
        <h2>Add item</h2>
        <div class="inventory-grid">
          <input id="ni-name" placeholder="Name" />
          <input id="ni-price" type="number" placeholder="Price (₹)" step="0.01" />
          <input id="ni-qty" type="number" placeholder="Quantity" />
          <input id="ni-unit" placeholder="Unit (portion, plate…)" />
        </div>
        <textarea id="ni-desc" placeholder="Description"></textarea>
        <button type="button" class="btn btn-primary" id="ni-add">Add</button>
        <p class="err" id="ni-err"></p>
      </div>
      <div class="card">
        <h2>Menu / stock</h2>
        <div class="inventory-grid" id="inv-list"></div>
      </div>`;

    const listEl = $("#inv-list");
    function renderList(data) {
      listEl.innerHTML = data
        .map(
          (it) => `
        <div class="inv-item" data-id="${it.id}">
          <div class="flex-between">
            <h3>${it.name}</h3>
            <label class="small"><input type="checkbox" class="inv-active" data-id="${it.id}" ${it.active ? "checked" : ""}/> active</label>
          </div>
          <p class="muted small">${it.description || ""}</p>
          <div class="row" style="margin:0">
            <label class="small">₹</label>
            <input type="number" class="inv-price" data-id="${it.id}" value="${it.price}" step="0.01" style="width:6rem"/>
            <label class="small">Qty</label>
            <input type="number" class="inv-qty" data-id="${it.id}" value="${it.quantity}" style="width:5rem"/>
            <label class="small">Unit</label>
            <input type="text" class="inv-unit" data-id="${it.id}" value="${it.unit}" style="width:6rem"/>
            <button type="button" class="btn btn-primary inv-save" data-id="${it.id}">Save</button>
            <button type="button" class="btn btn-ghost inv-del" data-id="${it.id}">Delete</button>
          </div>
        </div>`
        )
        .join("");
      $$(".inv-save", listEl).forEach((b) => {
        b.onclick = async () => {
          const id = b.dataset.id;
          const root = $(`.inv-item[data-id="${id}"]`, listEl);
          const price = $(".inv-price", root).value;
          const quantity = $(".inv-qty", root).value;
          const unit = $(".inv-unit", root).value;
          const active = $(".inv-active", root).checked;
          await api("/api/inventory/" + id, {
            method: "PATCH",
            body: JSON.stringify({
              price: Number(price),
              quantity: Number(quantity),
              unit,
              active,
            }),
          });
          loadInventory();
        };
      });
      $$(".inv-active", listEl).forEach((cb) => {
        cb.onchange = async () => {
          const id = cb.dataset.id;
          const root = $(`.inv-item[data-id="${id}"]`, listEl);
          const price = $(".inv-price", root).value;
          const quantity = $(".inv-qty", root).value;
          const unit = $(".inv-unit", root).value;
          await api("/api/inventory/" + id, {
            method: "PATCH",
            body: JSON.stringify({
              price: Number(price),
              quantity: Number(quantity),
              unit,
              active: cb.checked,
            }),
          });
        };
      });
      $$(".inv-del", listEl).forEach((b) => {
        b.onclick = async () => {
          if (!confirm("Delete this item?")) return;
          await api("/api/inventory/" + b.dataset.id, { method: "DELETE" });
          loadInventory();
        };
      });
    }
    renderList(items);

    $("#ni-add").onclick = async () => {
      $("#ni-err").textContent = "";
      try {
        await api("/api/inventory", {
          method: "POST",
          body: JSON.stringify({
            name: $("#ni-name").value,
            price: Number($("#ni-price").value),
            quantity: Number($("#ni-qty").value),
            unit: $("#ni-unit").value || "portion",
            description: $("#ni-desc").value,
          }),
        });
        $("#ni-name").value = "";
        $("#ni-price").value = "";
        $("#ni-qty").value = "";
        $("#ni-unit").value = "";
        $("#ni-desc").value = "";
        loadInventory();
      } catch (ex) {
        $("#ni-err").textContent = ex.message;
      }
    };
  } catch (ex) {
    el.innerHTML = `<div class="card err">${ex.message}</div>`;
  }
}

async function loadBot() {
  const el = $("#panel-bot");
  el.innerHTML = `<div class="card"><p class="muted">Loading…</p></div>`;
  try {
    const s = await api("/api/settings");
    el.innerHTML = `
      <div class="card">
        <h2>Gemini & bot controls</h2>
        <p class="muted">WhatsApp replies use <code>GEMINI_API_KEY</code> and optional <code>GEMINI_MODEL</code> (default <code>gemini-2.5-flash</code>). Customers can send <strong>MENU</strong> for a plain list.</p>
        <label class="row" style="cursor:pointer">
          <input type="checkbox" id="set-gemini" ${s.geminiEnabled ? "checked" : ""}/>
          <span>Enable Gemini AI for chat</span>
        </label>
        <label class="row" style="cursor:pointer">
          <input type="checkbox" id="set-pause" ${s.botPaused ? "checked" : ""}/>
          <span>Pause bot (auto-reply with “not taking orders”)</span>
        </label>
        <label class="muted small">Extra instructions (appended to AI system prompt)</label>
        <textarea id="set-extra">${s.systemPromptExtra || ""}</textarea>
        <button type="button" class="btn btn-primary" id="set-save">Save settings</button>
        <p class="err" id="set-err"></p>
        <p class="muted small" id="set-ok"></p>
      </div>`;
    $("#set-save").onclick = async () => {
      $("#set-err").textContent = "";
      $("#set-ok").textContent = "";
      try {
        await api("/api/settings", {
          method: "PATCH",
          body: JSON.stringify({
            geminiEnabled: $("#set-gemini").checked,
            botPaused: $("#set-pause").checked,
            systemPromptExtra: $("#set-extra").value,
          }),
        });
        $("#set-ok").textContent = "Saved.";
      } catch (ex) {
        $("#set-err").textContent = ex.message;
      }
    };
  } catch (ex) {
    el.innerHTML = `<div class="card err">${ex.message}</div>`;
  }
}

async function boot() {
  try {
    const me = await api("/api/auth/me");
    if (!me.admin) {
      showLogin();
      return;
    }
    layoutShell();
    loadOrders();
  } catch {
    showLogin();
  }
}

boot();
