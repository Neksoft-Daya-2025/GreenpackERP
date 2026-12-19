const by = (id) => document.getElementById(id),
  main = by("portalMain"),
  panel = by("panel");
const esc = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const btn = (label, fn, cls = "border") =>
  `<button type="button" class="${cls}" onclick="${fn}">${label}</button>`;
const date = (s) =>
  new Date(s).toLocaleString("en-GB", { timeZone: "Europe/Bucharest" });
const row = (k, v) => `<div class="row"><span>${k}</span><b>${v}</b></div>`;
const field = (key, label, type = "text", extra = "") =>
  `<label>${label}<input name="${key}" type="${type}" required maxlength="${type === "password" ? 256 : 180}" ${extra}></label>`;
const note = (label) =>
  `<label>${label}<textarea required rows="4" maxlength="2000" name="body"></textarea></label>`;
const card = (heading, body) =>
  `<section class="biCard"><h2>${heading}</h2>${body}</section>`;
const tabs = ["Collections", "Contracts", "Invoices", "Payments", "Complaints"];
let state,
  tab = 0,
  serial = 0,
  busy = false,
  timer;
const money = (n) =>
  (n / 100).toLocaleString("en-GB", {
    style: "currency",
    currency: state.currency,
  });
const contract = (id) => state.contracts.find((k) => k.id === id);
const doc = (id) => state.invoices.find((d) => d.id === id);
const usable = (k) => !k.ended && k.accepted && k.ends >= state.today;
const warning = '<p class="warn" role="alert"></p>';
const primary = (s) =>
  warning + `<button class="primary" type="submit">${s}</button>`;
function notice(msg) {
  by("toast").textContent = msg;
  clearTimeout(timer);
  timer = setTimeout(() => (by("toast").textContent = ""), 3200);
}
async function api(v, auth = false) {
  const r = await fetch(
    "/portal/" + (auth ? "auth" : "api"),
    v
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(v),
        }
      : { cache: "no-store" },
  );
  const body = await r.text();
  if (r.status === 401 && !auth) login();
  if (!r.ok) throw Error(body);
  return JSON.parse(body);
}
function submit(form, handler) {
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    busy = true;
    serial++;
    const submit = form.querySelector("[type=submit]");
    submit.disabled = true;
    try {
      await handler(Object.fromEntries(new FormData(form)));
    } catch (e) {
      form.querySelector(".warn").textContent = e.message;
    } finally {
      busy = false;
      submit.disabled = false;
    }
  };
}
function login() {
  serial++;
  state = null;
  tab = 0;
  panel.close();
  panel.innerHTML = "";
  by("actions").innerHTML = "";
  main.innerHTML = `<form class="entry"><h1>Customer sign in</h1><p>Manage collections, invoices and support for your company.</p>
 ${field("email", "Email", "email", 'autocomplete="username"') + field("password", "Password", "password", 'autocomplete="current-password"') + primary("Sign in")}<p>Need access or a password reset? Contact your Greenpack branch.</p></form>`;
  submit(main.querySelector("form"), async (v) => {
    await api(v, true);
    await refresh();
  });
}
async function logout() {
  serial++;
  try {
    await api({ action: "logout" }, true);
    login();
  } catch (e) {
    notice("Sign out failed. Retry when connected.");
  }
}
async function refresh() {
  const seq = ++serial;
  try {
    const data = await api();
    if (seq !== serial) return;
    state = data;
    render();
  } catch (e) {
    if (seq === serial) {
      main.innerHTML = card("Service unavailable", btn("Retry", "refresh()"));
      panel.close();
    }
  }
}
function popup(title, body, caption, handler) {
  panel.innerHTML = `<form><h2 class="printHide">${title}${btn("×", "panel.close()", "link")}</h2>${body}${caption ? primary(caption) : ""}</form>`;
  if (caption)
    submit(panel.querySelector("form"), async (v) => {
      const req = handler(v);
      state = await api(req);
      panel.close();
      panel.innerHTML = "";
      render();
      notice("Saved successfully");
    });
  if (!panel.open) panel.showModal();
}
function changePassword(force) {
  const fields =
    field(
      "current",
      force ? "Temporary password" : "Current password",
      "password",
      'autocomplete="current-password"',
    ) +
    field(
      "password",
      "New password · at least 12 characters",
      "password",
      'minlength="12" autocomplete="new-password"',
    ) +
    field(
      "confirm",
      "Repeat password",
      "password",
      'autocomplete="new-password"',
    );
  const change = (v) => {
    if (v.password !== v.confirm) throw Error("Passwords do not match");
    return { ...v, action: "password" };
  };
  if (!force) return popup("Change password", fields, "Save password", change);
  main.innerHTML = `<form class="entry"><h1>Activate your account</h1><p>Replace your temporary password to access company records.</p>${fields + primary("Activate account")}</form>`;
  submit(main.querySelector("form"), async (v) => {
    state = await api(change(v));
    render();
  });
}
function go(i) {
  tab = i;
  render();
}
function render() {
  by("actions").innerHTML =
    (state.temporary ? "" : btn("Password", "changePassword(false)", "")) +
    btn("Sign out", "logout()", "");
  if (state.temporary) return changePassword(true);
  const a = state.clients[0],
    active = state.requests.filter(
      (r) => r.status === "Pending" || (r.load_id && r.stage < 4),
    ).length;
  const open = state.cases.filter((t) =>
    ["Open", "Investigating"].includes(t.status),
  ).length;
  const outstanding = state.invoices.reduce((n, d) => n + d.outstanding, 0);
  const tile = (n, v, i) => btn(`<span>${n}</span><b>${v}</b>`, `go(${i})`, "");
  const contents = [collections, contracts, invoices, payments, cases][tab]();
  main.innerHTML = `<div class="bi"><div class="hero"><div><h1>${esc(a.name)}</h1><p>${esc(state.branch)} · ${esc(a.contact)}</p></div>${btn("Request collection", "requestPickup()", "primary")}</div>
 <div class="summary">${tile("Active pickups", active, 0) + tile("Balance due", money(outstanding), 2) + tile("Active complaints", open, 4)}</div>
 <div class="biTabs">${tabs.map((t, i) => btn(t, `go(${i})`, i === tab ? "chosen" : "")).join("")}</div>
 <div class="row"><h2>${tabs[tab]}</h2><div class="biRow">${tab === 4 ? btn("New complaint", "complaint()", "primary") : ""}${btn("Refresh", "refresh()")}</div></div>
 ${tab === 0 ? `<p>Pickup times in Bucharest · Updated ${date(Date.now())} · Refreshes every 15 seconds</p>` : ""}
 ${contents || card("No records yet", "<p>New activity will appear here.</p>")}</div>`;
}
function contracts() {
  return state.contracts
    .map((k) => {
      const label = k.ended
        ? "Ended"
        : k.ends < state.today
          ? "Expired"
          : k.accepted
            ? k.starts > state.today
              ? "Upcoming"
              : "Active"
            : "Awaiting acceptance";
      return card(
        esc(k.reference) + " · " + label,
        row(esc(k.material), esc(k.site)) +
          row(
            k.starts + " – " + k.ends,
            money(k.rate * 100) + " / tonne before tax",
          ) +
          `<div class="crmText">${esc(k.terms)}</div>` +
          (k.accepted ? "<p>Accepted " + date(k.accepted) + "</p>" : "") +
          (k.ended
            ? "<p>" + esc(k.ended) + "</p>"
            : usable(k)
              ? btn("Request pickup", `requestPickup(${k.id})`)
              : label === "Awaiting acceptance"
                ? btn("Review and accept", `accept(${k.id})`, "primary")
                : ""),
      );
    })
    .join("");
}
function accept(id) {
  const k = contract(id);
  popup(
    esc(k.reference),
    row(k.starts, k.ends) +
      row(esc(k.material), esc(k.site)) +
      row("Rate per tonne before tax", money(k.rate * 100)) +
      `<div class="crmText">${esc(k.terms)}</div><label class="checkstock"><input type="checkbox" required>I am authorised to accept these terms for my company.</label>`,
    "Accept terms",
    () => ({ action: "accept", id, confirmed: true }),
  );
}
function requestPickup(id) {
  const list = state.contracts.filter(usable);
  if (!list.length) {
    go(1);
    return notice(
      "An accepted contract is required. Contact your branch if none is available.",
    );
  }
  popup(
    "Request collection",
    `<label>Contract and site<select name="id">${list.map((k) => `<option value="${k.id}" ${id === k.id ? "selected" : ""}>${esc(k.reference + " · " + k.material + " · " + k.site + " · " + k.starts + " – " + k.ends)}</option>`).join("")}</select></label>` +
      field("time", "Requested date and time · Bucharest", "datetime-local") +
      field("kg", "Estimated weight in kg", "number", 'min="1" max="1000000"') +
      field("note", "Pickup instructions or contact") +
      "<p>The branch will confirm availability before dispatch.</p>",
    "Submit request",
    (v) => {
      tab = 0;
      return { ...v, action: "request", id: +v.id, kg: +v.kg };
    },
  );
}
function collections() {
  const stages = [
    "Booked",
    "In transit",
    "Weighbridge",
    "Unloading",
    "Sorting",
    "In stock",
    "Dispatched",
    "Paid",
  ];
  return state.requests
    .map((r) => {
      const k = contract(r.contract);
      const gps = r.gps
        ? `<div class="crmText">Vehicle position · ${date(r.gps.at)}<br>${r.gps.lat.toFixed(5)}, ${r.gps.lon.toFixed(5)} · <a target="_blank" rel="noopener noreferrer" href="https://www.openstreetmap.org/?mlat=${r.gps.lat}&mlon=${r.gps.lon}#map=15/${r.gps.lat}/${r.gps.lon}">Open in OpenStreetMap ↗</a></div>`
        : r.stage === 1
          ? "<p>No fresh GPS signal in the last five minutes.</p>"
          : "";
      return card(
        (r.load_id ? "GP-" + r.load_id : "Request #" + r.id) +
          " · " +
          (r.load_id ? stages[r.stage] : r.status),
        row(
          esc(k.material) + " · " + esc(k.site),
          r.requested.slice(0, 16).replace("T", " "),
        ) +
          row(
            "Estimated " + r.kg + " kg",
            r.net ? "Weighed " + r.net + " kg" : "",
          ) +
          (r.load_id
            ? `<ol class="journey">${stages.map((s, i) => `<li class="${i <= r.stage ? "done" : ""} ${i === r.stage ? "now" : ""}">${s}</li>`).join("")}</ol>`
            : "") +
          gps +
          "<p>" +
          esc(r.note) +
          "</p>" +
          (r.reply ? "<p>" + esc(r.reply) + "</p>" : "") +
          (r.status === "Pending"
            ? btn("Cancel request", `cancelPickup(${r.id})`)
            : ""),
      );
    })
    .join("");
}
function cancelPickup(id) {
  popup(
    "Cancel request #" + id,
    "<p>This releases the requested time.</p>",
    "Confirm cancellation",
    () => ({ action: "cancel", id }),
  );
}
function pending(id) {
  return state.transfers
    .filter((t) => t.document === id && !t.declined && !t.payment)
    .reduce((n, t) => n + t.amount, 0);
}
function invoices() {
  return state.invoices
    .map((d) =>
      card(
        esc(d.number) +
          " · " +
          (d.outstanding === 0
            ? "Paid"
            : d.due < state.today
              ? "Overdue"
              : "Open"),
        row("Issued " + d.issued + " · Due " + d.due, money(d.total)) +
          row("Balance due", money(d.outstanding)) +
          (pending(d.id)
            ? row("Awaiting verification", money(pending(d.id)))
            : "") +
          `<div class="biRow">${btn("View invoice", `invoice(${d.id})`)}${d.outstanding > pending(d.id) ? btn("Report bank transfer", `transfer(${d.id})`, "primary") : ""}</div>`,
      ),
    )
    .join("");
}
function invoice(id) {
  const d = doc(id),
    identity = (p) =>
      esc(
        [p.name, p.cui, p.address, p.city, p.state]
          .filter(Boolean)
          .join(" · "),
      );
  popup(
    "Invoice copy",
    `<article class="copy"><h2>Invoice ${esc(d.number)}</h2>${row("Issued " + d.issued, "Due " + d.due)}<b>Supplier</b><p>${identity(d.firm)}</p><b>Customer</b><p>${identity(d.contact)}</p><hr>
 ${d.lines.map((l) => row(esc(l.description), money(l.total)) + row(esc(l.quantity / 1000 + " " + l.unit) + " × " + money(l.price), l.reverse ? "Reverse charge" : "Tax " + l.rate / 100 + "%")).join("")}<hr>
 ${row("Before tax", money(d.base)) + row("Tax", money(d.total - d.base)) + row("Invoice total", money(d.total))}
 ${d.notes.map((n) => row(esc(n.number) + " · " + n.issued, money(n.total))).join("")}
 ${d.payments.map((p) => row("Receipt #" + p.id + " · " + p.day + " · " + esc(p.method), money(-p.amount))).join("")}
 ${row("Outstanding", money(d.outstanding))}<p>Customer copy · Includes subsequent adjustments and receipts.</p></article>` +
      btn("Print / Save PDF", "window.print()", "primary printHide"),
  );
}
function transfer(id) {
  const d = doc(id),
    max = ((d.outstanding - pending(id)) / 100).toFixed(2);
  popup(
    "Report transfer",
    fullNotice(d) +
      field(
        "amount",
        "Amount · " + state.currency,
        "number",
        `min="0.01" step="0.01" max="${max}" value="${max}"`,
      ) +
      field(
        "day",
        "Transfer date",
        "date",
        `min="${d.issued}" max="${state.today}" value="${state.today}"`,
      ) +
      field("reference", "Bank transaction reference"),
    "Submit for verification",
    (v) => {
      tab = 3;
      return {
        ...v,
        id,
        amount: Math.round(+v.amount * 100),
        action: "transfer",
      };
    },
  );
}
function fullNotice(d) {
  return (
    "<p>Pay " +
    esc(d.number) +
    " through your bank using the agreed payment instructions. This form records an existing transfer. Finance checks it against the bank statement before updating your balance. Never enter banking credentials.</p>"
  );
}
function payments() {
  return (
    state.transfers
      .map((t) =>
        card(
          esc(t.number) +
            " · " +
            (t.reversed
              ? "Reversed"
              : t.payment
                ? "Verified"
                : t.declined
                  ? "Rejected"
                  : "Under review"),
          row(t.day + " · " + esc(t.reference), money(t.amount)) +
            (t.declined ? "<p>" + esc(t.declined) + "</p>" : ""),
        ),
      )
      .join("") +
    state.invoices
      .flatMap((d) =>
        d.payments.map((p) =>
          card(
            (p.amount < 0 ? "Reversal" : "Receipt") + " #" + p.id,
            row(
              esc(d.number) + " · " + p.day + " · " + esc(p.method),
              money(p.amount),
            ),
          ),
        ),
      )
      .join("")
  );
}
function cases() {
  return state.cases
    .map((t) =>
      card(
        "#" + t.id + " · " + esc(t.subject) + " · " + t.status,
        t.messages
          .map(
            (m) =>
              `<div class="bubble ${m.staff ? "staff" : ""}"><small>${m.staff ? "Greenpack" : "You"} · ${date(m.at)} · ${m.status}</small>${esc(m.text)}</div>`,
          )
          .join("") +
          `<div class="biRow">${btn(["Closed", "Resolved"].includes(t.status) ? "Reopen" : "Reply", `complaint(${t.id})`)}${t.status === "Resolved" ? btn("Confirm resolution", `complaint(${t.id},true)`, "primary") : ""}</div>`,
      ),
    )
    .join("");
}
function complaint(id, close = false) {
  popup(
    close
      ? "Confirm resolution"
      : id
        ? "Reply to complaint #" + id
        : "New complaint",
    (id ? "" : field("subject", "Subject")) + note("Message"),
    "Send",
    (v) => ({ ...v, action: id ? "reply" : "complaint", id, close }),
  );
}
refresh();
setInterval(() => {
  if (
    state &&
    !state.temporary &&
    !busy &&
    tab === 0 &&
    !panel.open &&
    !document.hidden
  )
    refresh();
}, 15000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && state && !busy && !panel.open) refresh();
});
