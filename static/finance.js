let bookTab = 0,
  bookQuery = "",
  bookReport = "Profitability",
  bookStart = "",
  bookEnd = "",
  bookParty = 0;
const books = () => session.books;
const bookTabs = [
  "Summary",
  "Sales",
  "Procurement",
  "Receivables",
  "Payables",
  "Payments",
  "Reports",
  "Parties",
];
const formatRon = (n) =>
  "RON " +
  (n / 100).toLocaleString("ro-RO", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
const toBani = (n) => Math.round(Number(n) * 100);
const docBy = (id) => books().docs.find((d) => d.id === id);
const orderBill = (id) => books().docs.find((d) => d.po === id);
const trade = (d) => ["Sale", "Collection"].includes(d.kind);
const billed = (d) => d.kind !== "Order";
const dueNow = (d) =>
  d.total +
  sum(
    books().notes.filter((n) => n.document === d.id),
    (n) => n.total,
  ) -
  d.paid;
const overdue = (d) => dueNow(d) > 0 && d.due < dateKey();
const daysLate = (d) =>
  Math.max(
    0,
    Math.round((Date.parse(dateKey()) - Date.parse(d.due)) / 86400000),
  );
const openDoc = (d) =>
  actionButton(esc(d.number), "viewDocument(" + d.id + ")");
const purchaseSteps = (d) => books().steps.filter((s) => s.po === d.id);
function docStatus(d) {
  if (d.kind === "Order")
    return orderBill(d.id)
      ? "Billed"
      : purchaseSteps(d).at(-1)?.step || "Ordered";
  return !dueNow(d)
    ? "Paid"
    : overdue(d)
      ? daysLate(d) + "d overdue"
      : d.paid
        ? "Partial"
        : "Open";
}
const bookBadge = (d) =>
  `<span class="badge ${d.kind === "Order" ? "s1" : !dueNow(d) ? "s7" : overdue(d) ? "s2" : "s1"}">${docStatus(d)}</span>`;
function financeReset(i = 0) {
  bookTab = i;
  bookQuery = "";
  bookParty = 0;
  bookStart = "";
  bookEnd = "";
  bookReport = "Profitability";
}
function financeOpen(i) {
  financeReset(i);
  modal.close();
  if (page === 6) render();
  else go(6);
}
function creditList(payable) {
  return books()
    .docs.filter(
      (d) => (payable ? d.kind === "Bill" : trade(d)) && dueNow(d) > 0,
    )
    .sort((a, b) => a.due.localeCompare(b.due));
}
function unbilled(kind) {
  const docs = books().docs;
  return kind === "Sale"
    ? inventory().shipments.filter(
        (s) => !s.legacy_load && !docs.some((d) => d.shipment === s.id),
      )
    : loads.filter(
        (l) => l.stage === 6 && !docs.some((d) => d.load_id === l.id),
      );
}
function financeHome() {
  const a = books(),
    enabled = !!a.profile;
  const actions = [
    ["New invoice", "startInvoice()"],
    ["New invoice", "startInvoice()"],
    ["Purchase order", "composeDoc('Order')"],
    ["Record receipt", "settlePicker(false)"],
    ["Vendor payment", "settlePicker(true)"],
    null,
    null,
    ["Add party", "partyForm()"],
  ][bookTab];
  const button =
    actions && (enabled || bookTab === 7)
      ? actionButton(icon("plus") + actions[0], actions[1], "primary")
      : "";
  return `<div class="heading"><div><h1>Financial management</h1><p>${esc(session.active.name)} · ${enabled ? esc(a.profile.name) + " · " + esc(a.profile.cui) : "Branch accounts"} · ${session.currency}</p></div>
 <div class="controls">${a.manager ? actionButton(icon("settings-2") + " TVA profile", "partyForm(0,true)", "border") : ""}${button}</div></div>
 <div class="fleetnav">${bookTabs.map((name, i) => actionButton(name, "financeOpen(" + i + ")", bookTab === i ? "on" : "")).join("")}</div>
 ${enabled ? closeNav() : ""}
 ${!enabled ? `<section class="finintro"><div><h2>Set up branch billing</h2><p>${a.manager ? "Save the legal name, address and CUI, then add a customer or vendor in Parties." : "Ask the branch manager to save the tax profile. You can add trading parties now."}</p></div>${a.manager ? actionButton("Set up company", "partyForm(0,true)", "primary") : ""}</section>` : ""}
 ${bookTab >= 8 && enabled ? closePage() : bookTab === 0 ? accountOverview() : bookTab === 6 ? reportHome() : registerHome()}`;
}
const inPeriod = (s) =>
  s && (!bookStart || s >= bookStart) && (!bookEnd || s <= bookEnd);
function profits() {
  const docs = allPostings().filter((d) => inPeriod(d.issued));
  const amount = (kind) =>
    sum(
      docs.filter((d) => d.kind === kind),
      (d) => d.base,
    );
  const rev = amount("Sale") + amount("Collection");
  const fuel = sum(
    transport().fuel.filter((f) => inPeriod(f.day)),
    (f) => toBani(f.cost),
  );
  const service = sum(
    transport().service.filter(
      (w) => w.status === "Completed" && inPeriod(w.finished),
    ),
    (w) => toBani(w.cost),
  );
  const payroll = sum(
    books().journal.filter(
      (j) =>
        j.account === "Payroll expense" &&
        j.ref.startsWith("Payroll ") &&
        inPeriod(j.day),
    ),
    (j) => j.amount,
  );
  const costs = amount("Bill") + fuel + service + payroll;
  return {
    rev,
    costs,
    payroll,
    margin: rev - costs,
    fuel,
    service,
    docs,
    amount,
  };
}
function accountOverview() {
  const p = profits(),
    ar = creditList(false),
    ap = creditList(true);
  const sales = unbilled("Sale"),
    collections = unbilled("Collection");
  const bars = [
    ["Material sales", p.amount("Sale")],
    ["Collection services", p.amount("Collection")],
    ["Vendor bills", p.amount("Bill")],
    ...(p.payroll ? [["Payroll", p.payroll]] : []),
    ["Fuel & maintenance", p.fuel + p.service],
  ];
  return `${stats([
    ["Receivable", formatRon(sum(ar, dueNow)), "arrow-down-right"],
    ["Payable", formatRon(sum(ap, dueNow)), "arrow-up-right"],
    ["Invoiced revenue", formatRon(p.rev), "receipt-text"],
    ["Operating result", formatRon(p.margin), "chart-no-axes-combined"],
  ])}
 <div class="finpanels"><section><h2>Revenue and costs ${actionButton("Reports " + icon("arrow-right"), "financeOpen(6)")}</h2><p>All dates · Excludes invoice tax</p>${bars.map(([label, n], i) => `<div class="finbar"><span>${label}</span><b>${formatRon(n)}</b><div><i style="width:${(n * 100) / Math.max(p.rev, p.costs, 1)}%;background:${i < 2 ? "#14785c" : "#dc9144"}"></i></div></div>`).join("")}</section>
 <section><h2>Action queue</h2><p>Unbilled operations and overdue accounts</p>
 ${[
   ["Unbilled collections", collections.length, "startInvoice('Collection')"],
   ["Unbilled dispatches", sales.length, "startInvoice('Sale')"],
   [
     "Overdue receivables",
     formatRon(sum(ar.filter(overdue), dueNow)),
     "financeOpen(3)",
   ],
   [
     "Overdue payables",
     formatRon(sum(ap.filter(overdue), dueNow)),
     "financeOpen(4)",
   ],
 ]
   .map(
     ([k, v, fn]) =>
       `<button class="finqueue" onclick="${fn}">${k}<b>${v}</b>${icon("chevron-right")}</button>`,
   )
   .join("")}</section></div>
 <section class="list"><h2>Recent documents ${actionButton("View sales " + icon("arrow-right"), "financeOpen(1)")}</h2>${docTable(books().docs.slice(0, 7))}</section>`;
}
function finTable(head, rows, empty = "No records yet") {
  return `<div class="scroll"><table class="fintable"><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((v) => `<td>${v}</td>`).join("")}</tr>`).join("")}</tbody></table></div>${rows.length ? "" : `<p class="empty">${empty}</p>`}`;
}
function docTable(list, csv = false) {
  const head = [
    "Document",
    "Type",
    "Party",
    "Issued",
    "Due",
    "Total",
    "Balance",
    "Status",
  ];
  const rows = list.map((d) => [
    csv ? d.number : openDoc(d),
    d.kind,
    csv ? d.contact.name : esc(d.contact.name),
    d.issued,
    d.due,
    csv ? d.total / 100 : formatRon(d.total),
    !billed(d) ? "—" : csv ? dueNow(d) / 100 : formatRon(dueNow(d)),
    csv ? docStatus(d) : bookBadge(d),
  ]);
  return csv ? [head, ...rows] : finTable(head, rows);
}
function ageCards(list) {
  return stats(
    [
      ["Current", 0, 0],
      ["1–30 days", 1, 30],
      ["31–60 days", 31, 60],
      ["61+ days", 61, Infinity],
    ].map(([name, min, max]) => [
      name,
      formatRon(
        sum(
          list.filter((d) => daysLate(d) >= min && daysLate(d) <= max),
          dueNow,
        ),
      ),
      "calendar-days",
    ]),
  );
}
function registerHome() {
  const a = books();
  const aged = [3, 4].includes(bookTab);
  return `${aged ? ageCards(creditList(bookTab === 4)) : ""}
 ${bookTab === 1 ? `<div class="controls finquick">${actionButton("Material sales · " + unbilled("Sale").length + " unbilled", "startInvoice('Sale')", "border")}${actionButton("Collection fees · " + unbilled("Collection").length + " unbilled", "startInvoice('Collection')", "border")}${actionButton("Legacy collections", "legacyCollections()", "border")}</div>` : ""}
 ${bookTab === 2 ? '<p class="finhint">Order → Manager approval → Goods or service receipt → Vendor bill → Payment</p>' : ""}
 ${bookTab === 5 ? `<div class="controls finquick">${actionButton("Record receipt", "settlePicker(false)", "border")}${actionButton("Vendor payment", "settlePicker(true)", "border")}</div>` : ""}
 <section class="list"><div class="tools"><input aria-label="Search finance" placeholder="Search ${bookTabs[bookTab].toLowerCase()}…" value="${esc(bookQuery)}" oninput="bookQuery=this.value;$('finrows').innerHTML=registerRows()">
 ${bookTab !== 7 ? `<select aria-label="Filter by party" onchange="bookParty=+this.value;$('finrows').innerHTML=registerRows()">${opt(0, "All parties") + a.parties.map((t) => opt(t.id, t.name, bookParty === t.id)).join("")}</select>` : ""}
 ${actionButton(icon("download") + " CSV", "saveCSV(registerRows(true),bookTabs[bookTab])")}</div><div id="finrows">${registerRows()}</div></section>`;
}
function registerRows(csv = false) {
  const a = books(),
    match = (...cols) =>
      cols.join(" ").toLowerCase().includes(bookQuery.trim().toLowerCase()),
    partyMatch = (d) => !bookParty || d.party === bookParty;
  if (bookTab === 7) {
    const head = [
      "Name",
      "Relationship",
      "County",
      "CUI",
      "Receivable",
      "Payable",
      ...(csv ? [] : ["Ledger"]),
    ];
    const balance = (t, v) => {
      const n = sum(
        creditList(v).filter((d) => d.party === t.id),
        dueNow,
      );
      return csv ? n / 100 : formatRon(n);
    };
    const rows = a.parties
      .filter((t) => match(t.name, t.type, t.cui, t.state))
      .map((t) => [
        csv ? t.name : actionButton(esc(t.name), "partyForm(" + t.id + ")"),
        t.type,
        csv ? t.state : esc(t.state),
        esc(t.cui) || "Unregistered",
        balance(t, false),
        balance(t, true),
        ...(csv ? [] : [actionButton("Statement", "statement(" + t.id + ")")]),
      ]);
    return csv
      ? [head, ...rows]
      : finTable(head, rows, "Add a customer or vendor to begin.");
  }
  if (bookTab === 5) {
    const head = [
      "Reference",
      "Date",
      "Party",
      "Document",
      "Mode",
      "Type",
      "Amount",
      "Recorded by",
    ];
    const rows = a.payments
      .filter((p) => {
        const d = docBy(p.document);
        return (
          partyMatch(d) &&
          match(p.reference, p.method, d.contact.name, d.number)
        );
      })
      .map((p) => {
        const d = docBy(p.document);
        return [
          csv
            ? p.reference
            : actionButton(esc(p.reference), "paymentDetail(" + p.id + ")"),
          p.paid,
          csv ? d.contact.name : esc(d.contact.name),
          csv ? d.number : openDoc(d),
          p.method,
          p.reversal ? "Reversal" : trade(d) ? "Receipt" : "Payment",
          csv ? p.amount / 100 : formatRon(p.amount),
          csv ? p.author : esc(p.author),
        ];
      });
    return csv ? [head, ...rows] : finTable(head, rows);
  }
  const docs =
    bookTab === 3 || bookTab === 4
      ? creditList(bookTab === 4)
      : a.docs.filter((d) => (bookTab === 1 ? trade(d) : !trade(d)));
  return docTable(
    docs.filter(
      (d) =>
        partyMatch(d) &&
        match(
          d.number,
          d.contact.name,
          d.kind,
          docStatus(d),
          d.po ? "PO-" + d.po : "",
          sourceText(d),
        ),
    ),
    csv,
  );
}
function legacyCollections() {
  const prior = loads.filter(
    (l) => l.stage === 7 && !books().docs.some((d) => d.load_id === l.id),
  );
  show(
    "Legacy collections",
    "<p>Previously settled loads without a posted invoice. Excluded from financial reports.</p>" +
      finTable(
        ["Load", "Customer", "Fee"],
        prior.map((l) => [
          actionButton("GP-" + l.id, "detail(" + l.id + ")"),
          esc(l.customer),
          money(fee(l)),
        ]),
      ),
  );
}
function partyForm(id = 0, firm = false) {
  const t =
    (firm ? books().profile : books().parties.find((c) => c.id === id)) || {};
  return companyForm(t, id, firm);
}
function startInvoice(kind) {
  if (!kind)
    return show(
      "New invoice",
      `<p>Choose a source to bill once.</p><div class="finchoices">${actionButton("Material sale · " + unbilled("Sale").length + " dispatches", "startInvoice('Sale')", "border")}${actionButton("Collection fee · " + unbilled("Collection").length + " loads", "startInvoice('Collection')", "border")}</div>`,
    );
  if (!unbilled(kind).length)
    return show(
      "No unbilled " + (kind === "Sale" ? "dispatches" : "collections"),
      `<p>${kind === "Sale" ? "Dispatch stock from Inventory to invoice the buyer. Imported shipments are excluded." : "Fully dispatch a load to invoice its collection fee."}</p>`,
    );
  composeDoc(kind);
}
function composeDoc(kind, sourceId) {
  const a = books(),
    order = kind === "Order",
    sale = kind === "Sale",
    parties = a.parties.filter(
      (p) => p.type === "Both" || p.type === (order ? "Vendor" : "Customer"),
    );
  if (!a.profile)
    return a.manager
      ? partyForm(0, true)
      : show(
          "Company profile required",
          "<p>A manager must configure the branch profile first.</p>",
        );
  if (!parties.length)
    return show(
      "Add a " + (order ? "vendor" : "customer"),
      "<p>Save the trading party before posting a document.</p>" +
        actionButton("Add party", "partyForm()", "border"),
    );
  const sources = order ? [] : unbilled(kind);
  show(
    order
      ? "New purchase order"
      : sale
        ? "Material sale"
        : "Collection invoice",
    `<div id="bookform">
 ${order ? choose("head", "Expense category", ["Material purchases", "Operating supplies", "Contract services", "Overheads"].map((k) => opt(k, k)).join("")) : choose("source", sale ? "Dispatch" : "Completed load", sources.map((s) => opt(s.id, sale ? "DS-" + s.id + " · " + s.buyer + " · " + kg(sum(s.items, (i) => i.kg)) : "GP-" + s.id + " · " + s.customer + " · " + kg(net(s)), s.id === sourceId)).join(""))}
 ${choose("party", order ? "Vendor" : "Bill to", parties.map((p) => opt(p.id, p.name + " · " + (p.cui || p.state))).join(""))}
 <div class="outgrid">${field("issued", "Document date", "date", dateKey())}${field("due", order ? "Expected delivery" : "Payment due", "date", ago(-30))}</div>
 ${field("delivery", "Delivery address") + field("place", "Place of supply")}
 <div id="booklines"></div>
 ${order ? actionButton("+ Add item", "addBookLine()", "border") : ""}
 <div id="booktotal"></div><p>Prices exclude tax. Check the party, location, item code and tax treatment. Posting is final.</p>
 <label class="checkstock"><input type="checkbox" required> I verified the details and tax treatment</label></div>`,
    order ? "Place order" : "Post invoice",
    (v) => ({
      action: "fin_document",
      kind,
      party: +v.party,
      source: +v.source || null,
      issued: v.issued,
      due: v.due,
      place: v.place,
      delivery: v.delivery,
      head: v.head,
      lines: readBookLines(),
    }),
  );
  const form = modal.querySelector("form"),
    el = form.elements;
  const partyUpdate = () => {
    const p = parties.find((t) => t.id === +el.party.value);
    el.place.value = order ? a.profile.state : p.state;
    el.delivery.value = order
      ? a.profile.address
      : sale
        ? sources.find((s) => s.id === +el.source.value).destination
        : p.address;
    previewDoc();
  };
  const loadSource = () => {
    $("booklines").innerHTML = "";
    if (order) addBookLine();
    else {
      const s = sources.find((s) => s.id === +el.source.value);
      const linked =
        !sale && session.crm?.requests.find((r) => r.load_id === s.id);
      const p = linked
        ? parties.find((t) => t.id === linked.party)
        : parties.find(
            (t) =>
              t.name.toLowerCase() ===
              (sale ? s.buyer : s.customer).toLowerCase(),
          );
      if (p) el.party.value = p.id;
      if (sale)
        for (const i of s.items) {
          const u = lot(i.unit);
          addBookLine({
            stock: u.id,
            description:
              materials[u.material] + " / " + u.grade + " · " + unitCode(u),
            quantity: i.kg,
            unit: "KG",
          });
        }
      else
        addBookLine({
          description: "Collection GP-" + s.id,
          quantity: net(s) / 1000,
          unit: "TNE",
          price: s.rate,
        });
    }
    partyUpdate();
  };
  $("bookform").dataset.kind = kind;
  if (!order) el.source.onchange = loadSource;
  el.party.onchange = partyUpdate;
  loadSource();
  form.oninput = previewDoc;
}
function addBookLine(r) {
  const row = document.createElement("div");
  row.className = "bookline";
  if (r) row.dataset.stock = r.stock || "";
  row.innerHTML = `${r ? `<b>${esc(r.description)}</b>` : `<div class="stockactions">${field("description", "Item or service")}${actionButton("Remove", "this.closest('.bookline').remove();previewDoc()")}</div>`}
 <div class="bookgrid"><label>Item code<input required name="code" maxlength="32"></label>
 <label>Quantity<input required name="quantity" type="number" step=".001" min=".001" value="${r ? r.quantity : 1}" ${r ? "readonly" : ""}></label>
 <label>Unit<input required name="unit" maxlength="8" value="${r ? r.unit : "NOS"}" ${r ? "readonly" : ""}></label>
 <label>Unit ${session.currency}<input required name="price" type="number" step=".01" min=".01" value="${r?.price || ""}" ${r?.price ? "readonly" : ""}></label>
 <label>${vatName()} %<input required name="rate" type="number" step=".01" min="0" max="100"></label></div><label class="checkstock"><input type="checkbox" name="reverse"> Taxare inversă · enter 0% charged TVA</label>`;
  $("booklines").append(row);
}
function readBookLines() {
  return [...$("booklines").children].map((row) => {
    const val = (k) => row.querySelector("[name=" + k + "]")?.value;
    return {
      stock: +row.dataset.stock || null,
      description: val("description"),
      code: val("code"),
      quantity: Math.round(+val("quantity") * 1000),
      unit: val("unit"),
      price: toBani(val("price")),
      rate: toBani(val("rate")),
      reverse: row.querySelector("[name=reverse]")?.checked,
    };
  });
}
function previewDoc() {
  let base = 0,
    tax = 0;
  for (const l of readBookLines()) {
    if (![l.price, l.quantity, l.rate].every(Number.isSafeInteger)) continue;
    const exact = (BigInt(l.quantity) * BigInt(l.price) + 500n) / 1000n;
    const taxed = exact * BigInt(l.rate);
    base += Number(exact);
    tax += Number(
      (taxed + 5000n) / 10000n,
    );
  }
  $("booktotal").innerHTML =
    `<div class="finpreview"><div>Taxable<b>${formatRon(base)}</b></div><div>TVA<b>${formatRon(tax)}</b></div><div>Total<b>${formatRon(base + tax)}</b></div></div>`;
}
function sourceText(d) {
  return d.shipment
    ? "DS-" + d.shipment
    : d.load_id
      ? "GP-" + d.load_id
      : d.po
        ? "PO-" + d.po
        : d.cost_head;
}
function viewDocument(id) {
  const a = books(),
    d = docBy(id),
    order = d.kind === "Order",
    bill = d.kind === "Bill",
    state = docStatus(d),
    steps = purchaseSteps(d);
  const supplier = trade(d) ? d.firm : d.contact,
    recipient = trade(d) ? d.contact : d.firm;
  const name = order
    ? "Purchase order"
    : bill
      ? "Vendor bill record"
      : "Tax invoice";
  const who = (s, title) =>
    `<div><small>${title}</small><h3>${esc(s.name)}</h3><p>${esc(s.address)}<br>${esc(s.city || "")} ${esc(s.state)}<br>CUI · ${s.vat ? "RO" : ""} ${esc(s.cui || "Unregistered")}</p></div>`;
  const head = [
    "Description",
    "Item code",
    "Qty",
    "Unit " + session.currency,
    "Taxable",
    "TVA",
    "Total",
  ];
  const rows = d.lines.map((l) => [
    esc(l.description),
    l.code,
    l.quantity / 1000 + " " + esc(l.unit),
    formatRon(l.price),
    formatRon(l.base),
    l.reverse ? "Taxare inversă" : formatRon(l.integrated) + "<br><small>" + l.rate / 100 + "%</small>",
    formatRon(l.total),
  ]);
  rows.push([
    "Total",
    "",
    "",
    "",
    formatRon(d.base),
    formatRon(d.integrated),
    formatRon(d.total),
  ]);
  const btn = (text, fn) => actionButton(text, fn, "border");
  let actions = "";
  if (order) {
    for (const step of ["Approved", "Received", "Bill", "Cancelled"]) {
      if (
        (step === "Approved" && state === "Ordered" && a.manager) ||
        (step === "Received" && state === "Approved") ||
        (step === "Bill" && state === "Received") ||
        (step === "Cancelled" &&
          a.manager &&
          ["Ordered", "Approved"].includes(state))
      )
        actions += btn(
          {
            Approved: "Approve order",
            Received: "Record receipt",
            Bill: "Match vendor bill",
            Cancelled: "Cancel order",
          }[step],
          `orderStep(${id},'${step}')`,
        );
    }
    if (orderBill(id))
      actions += btn(
        "Open vendor bill",
        "viewDocument(" + orderBill(id).id + ")",
      );
  } else if (dueNow(d) > 0)
    actions += btn(
      bill ? "Record vendor payment" : "Record receipt",
      "settlementForm(" + id + ")",
    );
  const payments = a.payments.filter((p) => p.document === id);
  show(
    esc(d.number) + " · " + state,
    `<article class="invoice">
 <div class="invtitle"><div><h2>${name}</h2><b>${esc(d.number)}</b></div><div>${d.issued}<p>${order ? "Expected" : "Due"} · ${d.due}</p></div></div>
 <div class="invparties">${who(supplier, "Supplier")}${who(recipient, "Recipient")}</div>
 <p>Place of supply · ${esc(d.place)} · Romania<br>Delivery · ${esc(d.delivery)}<br>Source · ${esc(sourceText(d))}</p>
 ${finTable(head, rows)}
 <div class="invtitle"><div>${session.currency} · ${esc(d.author)}</div><div>Document total <strong>${formatRon(d.total)}</strong></div></div>
 ${!bill ? `<div class="signline">Authorised signatory · ${esc(d.firm.signatory)}</div>` : ""}
 </article>
 ${order ? steps.map((s) => `<p>${s.step} · ${esc(s.note)} · ${esc(s.author)} · ${formatTime(s.at)}</p>`).join("") : `<p>Adjustments ${formatRon(dueNow(d) + d.paid - d.total)} · Settled ${formatRon(d.paid)} · Outstanding ${formatRon(dueNow(d))}</p>${payments.map((p) => actionButton(esc(p.reference) + " · " + formatRon(p.amount), "paymentDetail(" + p.id + ")")).join("")}`}
 <div class="finquick controls">${btn("Print / PDF", "window.print()")}${actions}${!order ? btn("Adjust invoice", "noteForm(" + id + ")") : ""}</div>`,
  );
}
function orderStep(id, step) {
  const d = docBy(id);
  const body =
    step === "Bill"
      ? field("reference", "Vendor invoice number") +
        field("issued", "Bill date", "date", dateKey()) +
        field("due", "Payment due", "date", ago(-30)) +
        cash(
          "amount",
          "Vendor invoice total including tax (" + session.currency + ")",
        )
      : field(
          "note",
          step === "Received"
            ? "Goods receipt number / service acceptance"
            : step === "Cancelled"
              ? "Cancellation reason"
              : "Approval note",
        );
  show(
    d.number + " · " + step,
    `<p>${esc(d.contact.name)} · ${formatRon(d.total)}</p>` +
      body +
      (step === "Bill"
        ? "<p>Confirm full receipt and match the vendor lines and tax to this order. Enter the exact billed total.</p>"
        : ""),
    {
      Approved: "Approve order",
      Received: "Confirm full receipt",
      Cancelled: "Cancel order",
      Bill: "Post vendor bill",
    }[step],
    (v) => ({ ...v, action: "fin_step", amount: toBani(v.amount), id, step }),
  );
}
function settlePicker(payable) {
  const list = creditList(payable);
  show(
    payable ? "Vendor payment" : "Customer receipt",
    list.length
      ? `<div class="finchoices">${list.map((d) => actionButton(esc(d.contact.name) + " · " + esc(d.number) + " · " + formatRon(dueNow(d)), "settlementForm(" + d.id + ")", "border")).join("")}</div>`
      : "<p>No open balances.</p>",
  );
}
function settlementForm(id) {
  const d = docBy(id),
    pay = d.kind === "Bill";
  show(
    pay ? "Record vendor payment" : "Record customer receipt",
    `<p>${esc(d.number)} · ${esc(d.contact.name)} · Balance ${formatRon(dueNow(d))}</p>` +
      field("issued", "Settlement date", "date", dateKey()) +
      cash("amount", "Amount (" + session.currency + ")") +
      choose(
        "method",
        "Payment method",
        ["Bank", "Cheque", "Cash"]
          .map((m) => opt(m, m))
          .join(""),
      ) +
      field("reference", "Unique transaction reference") +
      "<p>Records an external transaction. No funds will be transferred.</p>",
    "Record transaction",
    (v) => ({ ...v, amount: toBani(v.amount), action: "fin_payment", id }),
  );
  modal.querySelector("[name=amount]").value = (dueNow(d) / 100).toFixed(2);
}
function paymentDetail(id) {
  const a = books(),
    p = a.payments.find((p) => p.id === id),
    d = docBy(p.document),
    undone = a.payments.find((q) => q.reversal === id);
  const reverse = a.manager && !p.reversal && !undone;
  show(
    "Transaction · " + esc(p.reference),
    pairs([
      ["Document", d.number],
      ["Party", d.contact.name],
      ["Date", p.paid],
      ["Method", p.method],
      ["Amount", formatRon(p.amount)],
      ["Recorded by", p.author],
      [
        "Status",
        p.reversal
          ? "Reversal of #" + p.reversal
          : undone
            ? "Reversed"
            : "Recorded",
      ],
    ]) +
      openDoc(d) +
      (reverse
        ? field("issued", "Reversal date", "date", dateKey()) +
          field("reference", "Unique reversal reference and reason") +
          "<p>Reverses the full accounting entry. No funds are moved.</p>"
        : ""),
    reverse ? "Record reversal" : null,
    (v) => ({ ...v, action: "fin_reverse", id: d.id, payment: p.id }),
  );
}
function reportHome(exporting = false) {
  const a = books(),
    p = profits(),
    docs = p.docs.filter(billed),
    journal = a.journal.filter((j) => inPeriod(j.day));
  let head,
    rows,
    summary = "",
    note = "";
  const amt = (n) => (exporting ? n / 100 : formatRon(n)),
    txt = (s) => (exporting ? s : esc(s));
  const total = (arr, key) => sum(arr, (x) => x[key]);
  switch (bookReport) {
    case "Profitability": {
      head = ["Category", "Basis", "Amount (" + session.currency + ")"];
      const ratio = p.rev ? ((p.margin * 100) / p.rev).toFixed(1) + "%" : "—";
      summary = stats([
        ["Invoiced revenue", formatRon(p.rev), "receipt-text"],
        ["Recorded costs", formatRon(p.costs), "wallet"],
        ["Operating result", formatRon(p.margin), "chart-no-axes-combined"],
        ["Margin", ratio, "arrow-up-right"],
      ]);
      rows = [
        ["Material sales", "Dispatch invoices", amt(p.amount("Sale"))],
        [
          "Collection services",
          "Collection invoices",
          amt(p.amount("Collection")),
        ],
        ...[
          "Material purchases",
          "Operating supplies",
          "Contract services",
          "Overheads",
        ].map((k) => [
          k,
          "Vendor bills",
          amt(
            -sum(
              docs.filter((d) => d.cost_head === k),
              (d) => d.base,
            ),
          ),
        ]),
        ["Payroll", "Posted gross and employer contributions", amt(-p.payroll)],
        ["Fuel", "Fleet entries", amt(-p.fuel)],
        ["Maintenance", "Completed work orders", amt(-p.service)],
        ["Operating result", "Revenue less costs", amt(p.margin)],
      ];
      note =
        "Invoice-date estimate. Excludes document tax, uninvoiced loads and legacy payments. Purchases are expensed at billing. Fleet costs use recorded totals. Enter each cost once. Excludes inventory valuation, depreciation and unrecorded costs.";
      break;
    }
    case "TVA register": {
      const out = docs.filter(trade),
        inc = docs.filter((d) => d.kind === "Bill"),
        tax = (arr) => sum(arr, (d) => d.total - d.base);
      summary = stats([
        [
          "Output TVA",
          formatRon(tax(out)),
          "receipt-text",
        ],
        [
          "Purchase TVA",
          formatRon(tax(inc)),
          "wallet",
        ],
        ["Taxable sales", formatRon(total(out, "base")), "boxes"],
        ["Taxable purchases", formatRon(total(inc, "base")), "clipboard-list"],
      ]);
      head = [
        "Date",
        "Number",
        "Type",
        "CUI",
        "Party",
        "Place of supply",
        "Item code",
        "TVA %",
        "Taxable",
        "TVA",
        "Gross",
      ];
      rows = docs.flatMap((d) =>
        d.lines.map((l) => [
          d.issued,
          txt(d.number),
          d.kind,
          d.contact.cui || "Unregistered",
          txt(d.contact.name),
          txt(d.place),
          l.code,
          l.rate / 100,
          amt(l.base),
          amt(l.integrated),
          amt(l.total),
        ]),
      );
      note =
        "Line-level register. Purchase tax is recorded separately. Eligibility for input credit and return filing require review.";
      break;
    }
    case "Cash flow": {
      const pm = a.payments.filter((t) => inPeriod(t.paid));
      const incoming = sum(
          pm.filter((t) => trade(docBy(t.document))),
          (t) => t.amount,
        ),
        outgoing = total(pm, "amount") - incoming;
      head = [
        "Method",
        "Customer receipts",
        "Vendor payments",
        "Net cash flow",
      ];
      rows = (
        ["Cash", "Bank", "Cheque"]
      ).map((m) => {
        const list = pm.filter((p) => p.method === m),
          inflow = sum(
            list.filter((t) => trade(docBy(t.document))),
            (t) => t.amount,
          ),
          outflow = total(list, "amount") - inflow;
        return [m, amt(inflow), amt(outflow), amt(inflow - outflow)];
      });
      rows.push([
        "Total",
        amt(incoming),
        amt(outgoing),
        amt(incoming - outgoing),
      ]);
      note =
        "Recorded settlements less reversals. These figures exclude opening balances, legacy fees and independent bank activity.";
      break;
    }
    case "Material sales": {
      head = [
        "Material",
        "Sold kg",
        "Average " + session.currency + " / kg",
        "Taxable sales",
        "TVA",
        "Total",
      ];
      rows = materials.map((name, m) => {
        const lines = docs
          .filter((d) => d.kind === "Sale")
          .flatMap((d) =>
            d.lines.filter((l) => l.description.startsWith(name + " / ")),
          );
        const quantity = total(lines, "quantity") / 1000,
          base = total(lines, "base");
        return [
          name,
          quantity,
          quantity ? amt(Math.round(base / quantity)) : "—",
          amt(base),
          amt(total(lines, "total") - base),
          amt(total(lines, "total")),
        ];
      });
      note =
        "Sales by dispatch material, grouped by invoice date. Average prices exclude tax.";
      break;
    }
    case "Journal":
      head = ["Date", "Reference", "Party", "Account", "Debit", "Credit"];
      rows = journal.map((j) => [
        j.day,
        txt(j.ref),
        txt(docBy(j.document)?.contact.name || "Year close"),
        j.account,
        amt(Math.max(j.amount, 0)),
        amt(Math.max(-j.amount, 0)),
      ]);
      note =
        "Double-entry postings for invoices, matched vendor bills, settlements and reversals. Fleet costs are shown separately in profitability.";
      break;
    case "Trial balance": {
      head = ["Account", "Debits", "Credits", "Net debit", "Net credit"];
      const accounts = [...new Set(journal.map((j) => j.account))].sort();
      const balance = (k, list) => {
        const debit = sum(list, (j) => Math.max(j.amount, 0)),
          credit = sum(list, (j) => Math.max(-j.amount, 0));
        return [
          k,
          amt(debit),
          amt(credit),
          amt(Math.max(debit - credit, 0)),
          amt(Math.max(credit - debit, 0)),
        ];
      };
      rows = accounts.map((k) =>
        balance(
          k,
          journal.filter((j) => j.account === k),
        ),
      );
      const last = balance("Total", journal),
        side = sum(accounts, (k) =>
          Math.max(
            0,
            total(
              journal.filter((j) => j.account === k),
              "amount",
            ),
          ),
        );
      last[3] = amt(side);
      last[4] = amt(
        sum(accounts, (k) =>
          Math.max(
            0,
            -total(
              journal.filter((j) => j.account === k),
              "amount",
            ),
          ),
        ),
      );
      rows.push(last);
      note =
        "Movements during the selected period. Opening balances and costs outside the finance journal are excluded.";
      break;
    }
  }
  if (exporting) return saveCSV([head, ...rows], bookReport);
  return `<div class="periodrow"><label>Report<select aria-label="Report" onchange="bookReport=this.value;render()">${["Profitability", vatName() + " register", "Cash flow", "Material sales", "Journal", "Trial balance"].map((r) => opt(r, r, bookReport === r)).join("")}</select></label>
 <label>From<input type="date" value="${bookStart}" onchange="bookStart=this.value;render()"></label><label>Through<input type="date" value="${bookEnd}" onchange="bookEnd=this.value;render()"></label>
 ${actionButton(icon("download") + " CSV", "reportHome(true)", "border")}</div>
 ${bookStart && bookEnd && bookStart > bookEnd ? '<p class="warn">Choose an end date on or after the start date.</p>' : summary + '<section class="list">' + finTable(head, rows) + "</section><p>" + note + "</p>"}`;
}
function collectionAction(id) {
  const d = books().docs.find((t) => t.load_id === id);
  return d
    ? openDoc(d)
    : actionButton(
        "Create collection invoice",
        "composeDoc('Collection'," + id + ")",
      );
}
function statement(id, csv = false) {
  const a = books(),
    party = a.parties.find((p) => p.id === id),
    docs = a.docs.filter((d) => d.party === id && billed(d));
  const entries = allPostings()
    .filter((d) => d.party === id && billed(d))
    .map((d) => ({
      ref: d.number,
      date: d.issued,
      kind: d.note ? noteType(d.note) + " note" : d.kind,
      doc: docBy(d.id),
      amount: trade(d) ? d.total : -d.total,
    }));
  for (const p of a.payments) {
    const d = docBy(p.document);
    if (d.party === id)
      entries.push({
        ref: p.reference,
        date: p.paid,
        kind: p.reversal ? "Reversal" : trade(d) ? "Receipt" : "Payment",
        doc: d,
        amount: trade(d) ? -p.amount : p.amount,
      });
  }
  entries.sort((a, b) => a.date.localeCompare(b.date));
  const head = [
    "Date",
    "Type",
    "Reference",
    "Document",
    "Debit",
    "Credit",
    "Balance",
  ];
  let balance = 0;
  const amt = (n) => (csv ? n / 100 : formatRon(n));
  const rows = entries.map((e) => {
    balance += e.amount;
    return [
      e.date,
      e.kind,
      csv ? e.ref : esc(e.ref),
      csv ? e.doc.number : esc(e.doc.number),
      amt(Math.max(e.amount, 0)),
      amt(Math.max(-e.amount, 0)),
      amt(balance),
    ];
  });
  if (csv) return saveCSV([head, ...rows], "Statement-" + id);
  show(
    "Party statement",
    `<article class="invoice"><div class="invtitle"><div><h2>${esc(party.name)}</h2>${esc(party.address)} · ${esc(party.state)}</div><div>${esc(a.profile?.name || session.active.name)}<p>Through ${dateKey()}</p></div></div>
 ${finTable(head, rows)}<p>Positive balance is due from the party. Negative balance is due to the party.</p>
 <div class="invtitle"><b>Receivable · ${formatRon(sum(docs.filter(trade), dueNow))}</b><b>Payable · ${formatRon(
   sum(
     docs.filter((d) => !trade(d)),
     dueNow,
   ),
 )}</b></div></article>
 <div class="controls finquick">${actionButton("Print / PDF", "window.print()", "border")}${actionButton("Export CSV", "statement(" + id + ",true)", "border")}</div>`,
  );
}
