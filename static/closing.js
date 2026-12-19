const vatName = () => "TVA";
const closeTabs = [
  "Bank reconciliation",
  "Credit & debit notes",
  "RO e-Factura",
  "TVA · D300",
  "Stock valuation",
  "Year close",
];
const closeNav = () =>
  `<div class="fleetnav fiscal">${closeTabs.map((s, i) => actionButton(s, "financeOpen(" + (i + 8) + ")", bookTab === i + 8 ? "on" : "")).join("")}</div>`;
function companyForm(t, id, firm) {
  const f = (k, label) => field(k, label, "text", esc(t[k] || ""));
  show(
    firm ? "Romania · TVA profile" : id ? "Edit party" : "Add Romanian party",
    f("name", "Legal name") +
      (firm
        ? ""
        : choose(
            "type",
            "Relationship",
            ["Both", "Customer", "Vendor"]
              .map((k) => opt(k, k, t.type === k))
              .join(""),
          )) +
      f("cui", "CUI · digits only, without RO") +
      (firm
        ? f("signatory", "Authorised signatory")
        : choose(
            "vat",
            "Registered for TVA",
            opt("yes", "Yes", t.vat) + opt("no", "No", !t.vat),
          )) +
      f("address", "Street and number") +
      f("city", "Locality · SECTOR1 to SECTOR6 for București") +
      f("state", "County code · RO-CJ, RO-B etc.") +
      "<p>Domestic B2B · RON · calendar year. Confirm TVA registration before posting.</p>",
    firm ? "Save TVA profile" : "Save party",
    (v) => ({
      ...v,
      vat: firm || v.vat === "yes",
      state: v.state.toUpperCase(),
      country: "RO",
      id: id || null,
      action: firm ? "fin_profile" : "fin_party",
    }),
  );
}
function correction(n) {
  const d = docBy(n.document),
    l = d.lines[n.line - 1];
  return {
    ...d,
    issued: n.issued,
    number: n.number,
    base: n.base,
    integrated: n.integrated,
    total: n.total,
    note: n,
    lines: [
      {
        ...l,
        quantity: 0,
        price: 0,
        base: n.base,
        integrated: n.integrated,
        total: n.total,
      },
    ],
  };
}
const allPostings = () => [...books().docs, ...books().notes.map(correction)];
const fiscalButton = (label, fn) => actionButton(label, fn, "border");
const fiscalCard = (title, help, actions, content) =>
  `<section class="list fiscalcard"><h2>${title}<span class="controls">${actions}</span></h2><p>${help}</p>${content}</section>`;
const noteType = (n) => (n.base < 0 ? "Credit" : "Debit");
function noteForm(id) {
  const d = docBy(id);
  show(
    "Adjust " + esc(d.number),
    choose(
      "line",
      "Original line",
      d.lines
        .map((l, i) => opt(i + 1, l.description + " · " + formatRon(l.base)))
        .join(""),
    ) +
      choose(
        "kind",
        "Adjustment",
        opt("Credit", "Credit · reduce") + opt("Debit", "Debit · increase"),
      ) +
      field("issued", "Date", "date", dateKey()) +
      field("reference", "Unique correction number") +
      cash("amount", "Net correction (RON)") +
      field("reason", "Reason") +
      "<p>Original TVA treatment applies. This adjusts value only. Stock quantities are unchanged.</p>",
    "Post correction",
    (v) => ({
      ...v,
      id,
      line: +v.line,
      amount: toBani(v.amount),
      action: "fin_note",
    }),
  );
}
function newNote() {
  show(
    "Choose an invoice or bill",
    finTable(
      ["Reference", "Party", "Balance", ""],
      books()
        .docs.filter(billed)
        .map((d) => [
          openDoc(d),
          esc(d.contact.name),
          formatRon(dueNow(d)),
          actionButton("Adjust", "noteForm(" + d.id + ")"),
        ]),
    ),
  );
}
function printNote(id) {
  const n = books().notes.find((x) => x.id === id),
    d = docBy(n.document),
    party = (p) =>
      `<div><b>${esc(p.name)}</b><p>CUI ${p.vat ? "RO" : ""}${esc(p.cui)}<br>${esc(p.address)} · ${esc(p.city)}</p></div>`;
  show(
    noteType(n) + " note",
    `<article class="invoice"><h2>${noteType(n)} note · ${esc(n.number)}</h2><p>${n.issued} · Original ${esc(d.number)} · ${d.issued}</p><div class="invparties">${party(trade(d) ? d.firm : d.contact)}${party(trade(d) ? d.contact : d.firm)}</div><p>${esc(n.reason)}</p>${finTable(["Item", "Net", "TVA", "Total"], [[esc(d.lines[n.line - 1].description), formatRon(n.base), formatRon(n.integrated), formatRon(n.total)]])}</article>` +
      fiscalButton("Print / PDF", "window.print()"),
  );
}
function notesPage() {
  return fiscalCard(
    "Invoice corrections",
    "Credits decrease the balance. Debits increase it. Select a reference to print.",
    fiscalButton("New correction", "newNote()"),
    finTable(
      ["Date", "Number", "Type", "Original", "Reason", "Net", "TVA", "Total"],
      books().notes.map((n) => [
        n.issued,
        actionButton(esc(n.number), "printNote(" + n.id + ")"),
        noteType(n),
        openDoc(docBy(n.document)),
        esc(n.reason),
        formatRon(n.base),
        formatRon(n.integrated),
        formatRon(n.total),
      ]),
    ),
  );
}
function parseStatement(s) {
  const lines = s
    .trim()
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/);
  const sep = lines[0].includes(";") ? ";" : ",";
  if (lines.shift().toLowerCase() !== ["date", "reference", "amount"].join(sep))
    throw Error("Use the exact header date,reference,amount");
  if (!lines.length || lines.length > 500) throw Error("Select 1–500 rows");
  return lines.map((l, i) => {
    const cells = l.split(sep).map((x) => x.trim().replace(/^"(.*)"$/, "$1"));
    const [issued, reference, a] = cells,
      amount = sep === ";" ? a?.replace(",", ".") : a;
    if (
      cells.length !== 3 ||
      !/^\d{4}-\d\d-\d\d$/.test(issued) ||
      !reference ||
      !/^[-+]?\d+(\.\d{1,2})?$/.test(amount) ||
      !toBani(amount)
    )
      throw Error("Invalid statement row " + (i + 2));
    return { issued, reference, amount: toBani(amount) };
  });
}
function importBank() {
  let rows;
  show(
    "Import RON statement",
    field("account", "Account / IBAN") +
      `<label>CSV file<input id="bankFile" type="file" accept=".csv,text/csv" required></label><p>Use date,reference,amount with one unique bank ID per transaction. Positive for incoming, negative for outgoing. Semicolon and decimal comma also supported.</p><pre>date,reference,amount
2026-01-15,TX100,-120.50</pre><div id="bankPreview"></div>`,
    "Import statement",
    (v) => {
      if (!rows) throw Error("Check your CSV");
      return { action: "fin_import", account: v.account, rows };
    },
  );
  $("bankFile").onchange = async (e) => {
    rows = null;
    const file = e.target.files[0],
      preview = $("bankPreview");
    try {
      if (!file || file.size > 200000) throw Error("Choose a CSV under 200 KB");
      rows = parseStatement(await file.text());
      preview.textContent =
        rows.length +
        " entries · net " +
        formatRon(sum(rows, (r) => r.amount)) +
        " · duplicate IDs skipped";
    } catch (err) {
      preview.textContent = err.message;
    }
  };
}
const bankCandidates = () => [...books().payments, ...books().payrollPayments];
const bankOpen = () =>
  bankCandidates().filter(
    (p) => p.method !== "Cash" && !books().bank.some((l) => l.payment === p.id),
  );
const signedPayment = (p) =>
  p.run ? p.amount : trade(docBy(p.document)) ? p.amount : -p.amount;
function matchBank(id) {
  const l = books().bank.find((x) => x.id === id);
  if (l.payment)
    return show(
      "Remove match",
      `<p>${esc(l.reference)} · ${formatRon(l.amount)}</p>`,
      "Remove match",
      () => ({ action: "fin_unmatch", id }),
    );
  const matches = bankOpen()
    .filter((p) => signedPayment(p) === l.amount)
    .sort(
      (a, b) =>
        Number(b.reference === l.reference) -
        Number(a.reference === l.reference),
    );
  if (!matches.length)
    return show(
      "No matching payment",
      "<p>Record the corresponding receipt or vendor payment first. Only unmatched noncash entries with the same signed amount are eligible.</p>",
    );
  show(
    "Reconcile " + esc(l.reference),
    `<p>${l.day} · ${formatRon(l.amount)}</p>` +
      choose(
        "payment",
        "Payment",
        matches
          .map((p) =>
            opt(
              p.id,
              p.paid +
                " · " +
                p.reference +
                " · " +
                (p.run
                  ? "Payroll · " + p.kind
                  : docBy(p.document).contact.name),
            ),
          )
          .join(""),
      ),
    "Confirm match",
    (v) => ({
      action: "fin_match",
      id,
      payment: v.payment.startsWith("HR-") ? v.payment : +v.payment,
    }),
  );
}
function bankPage() {
  const a = books(),
    left = a.bank.filter((l) => !l.payment),
    open = bankOpen();
  return (
    stats([
      ["Imported", a.bank.length, "wallet"],
      ["Unmatched lines", left.length, "receipt-text"],
      ["Unmatched payments", open.length, "clipboard-list"],
      ["Statement movement", formatRon(sum(a.bank, (l) => l.amount)), "wallet"],
    ]) +
    fiscalCard(
      "Bank statements",
      "Match each transaction to a posted receipt, payment or reversal. Importing never posts money.",
      fiscalButton("Import CSV", "importBank()"),
      finTable(
        ["Date", "Account", "Bank ID", "Amount", "Payment", ""],
        a.bank.map((l) => [
          l.day,
          esc(l.account),
          esc(l.reference),
          formatRon(l.amount),
          esc(
            bankCandidates().find((p) => p.id === l.payment)?.reference || "—",
          ),
          l.payment && !a.manager
            ? "Matched"
            : actionButton(
                l.payment ? "Unmatch" : "Match",
                "matchBank(" + l.id + ")",
              ),
        ]),
      ),
    ) +
    fiscalCard(
      "Outstanding book entries",
      "Cash payments are excluded.",
      "",
      finTable(
        ["Date", "Reference", "Document", "Amount"],
        open.map((p) => [
          p.paid,
          esc(p.reference),
          p.run ? "Payroll · " + p.kind : openDoc(docBy(p.document)),
          formatRon(signedPayment(p)),
        ]),
      ),
    )
  );
}
let valuationDate = "",
  closingYear = 0,
  vatMonth = "",
  vatMonths = 1;
function valueLots(day) {
  const a = books(),
    q = new Map();
  for (const m of a.moves)
    if (m.day <= day) q.set(m.source, (q.get(m.source) || 0) + m.kg);
  return [...q]
    .filter(([, kg]) => kg > 0)
    .map(([source, kg]) => {
      const r = a.rates.find((r) => r.source === source && r.effective <= day);
      return {
        source,
        kg,
        ...r,
        value: r ? kg * Math.min(r.cost, r.nrv) : null,
      };
    });
}
function rateForm(source) {
  show(
    "Value lot " + source,
    field("issued", "Effective date", "date", valuationDate || dateKey()) +
      cash("cost", "Allocated cost per kg (RON)", 0) +
      cash("nrv", "Net realisable value per kg (RON)", 0) +
      field("basis", "Cost basis / supporting reference"),
    "Save valuation",
    (v) => ({
      ...v,
      action: "fin_rate",
      source,
      cost: toBani(v.cost),
      nrv: toBani(v.nrv),
    }),
  );
}
function valuationPage() {
  const day = valuationDate || dateKey(),
    rows = valueLots(day);
  return fiscalCard(
    "Stock valuation",
    "Original lots include held and baled material, less dispatches. Each kg uses the lower of cost and net realisable value (NRV).",
    `<input aria-label="Valuation date" type="date" max="${dateKey()}" value="${day}" onchange="valuationDate=this.value;render()">`,
    stats([
      ["Lots", rows.length, "boxes"],
      ["On hand", kg(sum(rows, (r) => r.kg)), "scale"],
      [
        "Unpriced",
        rows.filter((r) => r.value === null).length,
        "clipboard-list",
      ],
      ["Priced stock", formatRon(sum(rows, (r) => r.value || 0)), "wallet"],
    ]) +
      finTable(
        [
          "Lot",
          "Material",
          "Weight",
          "Cost / kg",
          "NRV / kg",
          "Value",
          "Basis",
          "",
        ],
        rows.map((r) => [
          r.source,
          materials[lot(r.source).material],
          kg(r.kg),
          ...[r.cost, r.nrv, r.value].map((n) => (n == null ? "—" : formatRon(n))),
          esc(r.basis || "—"),
          actionButton("Value", "rateForm(" + r.source + ")"),
        ]),
      ),
  );
}
function closingInfo() {
  const a = books(),
    prev = a.closes[0],
    year = closingYear || (prev ? prev.year + 1 : new Date().getFullYear() - 1),
    end = year + "-12-31",
    rows = valueLots(end),
    inventory = sum(rows, (r) => r.value || 0),
    delta = inventory - (prev?.inventory || 0);
  const profit =
    delta -
    sum(
      a.journal.filter(
        (j) =>
          j.account === "Payroll expense" &&
          j.ref.startsWith("Payroll ") &&
          j.day.startsWith(year + "-"),
      ),
      (j) => j.amount,
    ) +
    sum(
      allPostings().filter((d) => billed(d) && d.issued.startsWith(year + "-")),
      (d) => (trade(d) ? d.base : -d.base),
    );
  return {
    year,
    end,
    inventory,
    profit,
    delta,
    missing: rows.filter((r) => r.value === null).length,
  };
}
function confirmClose() {
  const c = closingInfo();
  show(
    "Close " + c.year,
    `<p>Lock postings through ${c.end} and transfer ${formatRon(c.profit)} to retained earnings. This cannot be undone.</p>` +
      field("confirm", "Type the closing year", "number"),
    "Lock year",
    (v) => ({ ...v, ...c, action: "fin_close" }),
  );
}
function closeYearPage() {
  const a = books(),
    c = closingInfo();
  return fiscalCard(
    "Calendar year close",
    "Reconcile bank entries and value all lots first. Ledger profit includes billed costs and inventory movement. Fleet estimates outside the journal are excluded.",
    `<input aria-label="Year" type="number" min="2017" max="${new Date().getFullYear() - 1}" value="${c.year}" onchange="closingYear=+this.value;render()">` +
      (a.manager ? fiscalButton("Review & close", "confirmClose()") : ""),
    stats([
      ["Unpriced lots", c.missing, "boxes"],
      ["Ending stock", formatRon(c.inventory), "scale"],
      ["Stock change", formatRon(c.delta), "clipboard-list"],
      ["Ledger profit", formatRon(c.profit), "wallet"],
    ]) +
      finTable(
        ["Closed year", "Stock", "Ledger profit", "Closed on", ""],
        a.closes.map((r) => [
          r.year,
          formatRon(r.inventory),
          formatRon(r.profit),
          formatTime(r.created),
          actionButton("Balances", "closingBalances(" + r.year + ")"),
        ]),
      ),
  );
}
function closingBalances(year) {
  const totals = new Map();
  for (const j of books().journal)
    if (j.day <= year + "-12-31")
      totals.set(j.account, (totals.get(j.account) || 0) + j.amount);
  show(
    "Opening balances · " + (year + 1),
    finTable(
      ["Account", "Debit", "Credit"],
      [...totals]
        .filter(([, n]) => n)
        .map(([key, n]) => [
          esc(key),
          formatRon(Math.max(0, n)),
          formatRon(Math.max(0, -n)),
        ]),
    ),
  );
}
const closePage = () =>
  [bankPage, notesPage, invoicePage, vatPage, valuationPage, closeYearPage][
    bookTab - 8
  ]();
const xmlEscape = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
function downloadXML(name, xml) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([xml], { type: "application/xml" }));
  a.download = name.replace(/[^A-Za-z0-9_.-]/g, "-") + ".xml";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const xmlHeader = '<?xml version="1.0" encoding="UTF-8"?>\n';
function invoiceXML(d) {
  const n = d.note,
    credit = n?.base < 0,
    doc = credit ? "CreditNote" : "Invoice",
    original = docBy(d.id);
  const basic = (k, x, attrs = "") =>
    `<cbc:${k}${attrs}>${xmlEscape(x)}</cbc:${k}>`;
  const group = (k, x) => `<cac:${k}>${x}</cac:${k}>`;
  const moneyTag = (k, v) =>
    basic(k, (Math.abs(v) / 100).toFixed(2), ' currencyID="RON"');
  const scheme = group("TaxScheme", basic("ID", "VAT"));
  function party(p) {
    const address =
      basic("StreetName", p.address) +
      basic("CityName", p.city) +
      basic("CountrySubentity", p.state) +
      group("Country", basic("IdentificationCode", "RO"));
    return group(
      "Party",
      group("PostalAddress", address) +
        (p.vat
          ? group("PartyTaxScheme", basic("CompanyID", "RO" + p.cui) + scheme)
          : "") +
        group(
          "PartyLegalEntity",
          basic("RegistrationName", p.name) + basic("CompanyID", p.cui),
        ),
    );
  }
  const categories = new Map();
  function category(l, subtotal = false) {
    const code = l.reverse ? "AE" : l.rate ? "S" : "Z";
    return (
      basic("ID", code) +
      basic("Percent", l.rate / 100) +
      (subtotal && l.reverse
        ? basic("TaxExemptionReason", "Taxare inversă")
        : "") +
      scheme
    );
  }
  const lines = d.lines
    .map((l, i) => {
      const key = category(l),
        g = categories.get(key) || { base: 0, tax: 0, l };
      g.base += l.base;
      g.tax += l.integrated;
      categories.set(key, g);
      const unit = n ? "C62" : l.unit === "KG" ? "KGM" : "TNE";
      return group(
        doc + "Line",
        basic("ID", i + 1) +
          basic(
            credit ? "CreditedQuantity" : "InvoicedQuantity",
            n ? 1 : l.quantity / 1000,
            ` unitCode="${unit}"`,
          ) +
          moneyTag("LineExtensionAmount", l.base) +
          group(
            "Item",
            basic("Name", l.description) + group("ClassifiedTaxCategory", key),
          ) +
          group("Price", moneyTag("PriceAmount", n ? l.base : l.price)),
      );
    })
    .join("");
  const taxes = [...categories.values()]
    .map((g) =>
      group(
        "TaxSubtotal",
        moneyTag("TaxableAmount", g.base) +
          moneyTag("TaxAmount", g.tax) +
          group("TaxCategory", category(g.l, true)),
      ),
    )
    .join("");
  const totals = group(
    "LegalMonetaryTotal",
    moneyTag("LineExtensionAmount", d.base) +
      moneyTag("TaxExclusiveAmount", d.base) +
      moneyTag("TaxInclusiveAmount", d.total) +
      moneyTag("PayableAmount", d.total),
  );
  const ns = "urn:oasis:names:specification:ubl:schema:xsd:";
  return (
    xmlHeader +
    `<${doc} xmlns="${ns}${doc}-2" xmlns:cbc="${ns}CommonBasicComponents-2" xmlns:cac="${ns}CommonAggregateComponents-2">` +
    basic(
      "CustomizationID",
      "urn:cen.eu:en16931:2017#compliant#urn:efactura.mfinante.ro:CIUS-RO:1.0.1",
    ) +
    basic("ID", d.number) +
    basic("IssueDate", d.issued) +
    (credit ? "" : basic("DueDate", n ? d.issued : d.due)) +
    basic(doc + "TypeCode", credit ? 381 : n ? 384 : 380) +
    (n ? basic("Note", n.reason) : "") +
    basic("DocumentCurrencyCode", "RON") +
    (n
      ? group(
          "BillingReference",
          group(
            "InvoiceDocumentReference",
            basic("ID", original.number) + basic("IssueDate", original.issued),
          ),
        )
      : "") +
    group("AccountingSupplierParty", party(d.firm)) +
    group("AccountingCustomerParty", party(d.contact)) +
    (credit
      ? group(
          "PaymentTerms",
          basic("Note", "Compensare cu factura " + original.number),
        )
      : "") +
    group("TaxTotal", moneyTag("TaxAmount", d.integrated) + taxes) +
    totals +
    lines +
    `</${doc}>`
  );
}
const outbound = () =>
  allPostings()
    .filter(trade)
    .sort((a, b) => b.issued.localeCompare(a.issued));
const filingKey = (d) => (d.note ? "N" + d.note.id : "D" + d.id);
function exportUBL(key) {
  const d = outbound().find((x) => filingKey(x) === key);
  downloadXML(d.number, invoiceXML(d));
}
function recordReceipt(target) {
  const p = vatPeriod(),
    data = target
      ? { kind: "UBL", target }
      : { kind: "D300", start: p.start, months: vatMonths };
  show(
    "Record external receipt",
    `<p>${target ? esc(outbound().find((x) => filingKey(x) === target).number) : p.start + " – " + p.end + " · Locks invoice and correction dates in this period."}</p>` +
      field("reference", "ANAF receipt / response ID") +
      `<label class="checkstock"><input type="checkbox" required> I verified acceptance in the official portal. This entry is permanent.</label>`,
    "Record receipt",
    (v) => ({ ...data, ...v, action: "fin_record" }),
  );
}
function invoicePage() {
  return fiscalCard(
    "RO e-Factura",
    "Download the UBL draft, validate and upload through SPV. References are entered manually and are not verified by Greenpack.",
    '<a href="https://www.anaf.ro/" target="_blank" rel="noopener">ANAF ↗</a>',
    finTable(
      ["Date", "Invoice", "Buyer", "Total", "Draft", "Receipt"],
      outbound().map((d) => [
        d.issued,
        esc(d.number),
        esc(d.contact.name),
        formatRon(d.total),
        actionButton("UBL XML", "exportUBL('" + filingKey(d) + "')"),
        esc(
          books().records.find(
            (r) => r.kind === "UBL" && r.target === filingKey(d),
          )?.reference || "",
        ) ||
          (books().manager
            ? actionButton("Record", "recordReceipt('" + filingKey(d) + "')")
            : "Pending"),
      ]),
    ),
  );
}
function vatPeriod() {
  const [y, m] = (vatMonth || dateKey().slice(0, 7)).split("-").map(Number),
    first = Math.floor((m - 1) / vatMonths) * vatMonths;
  const start = dateKey(new Date(y, first, 1)),
    end = dateKey(new Date(y, first + vatMonths, 0));
  const docs = allPostings().filter(
    (d) => billed(d) && d.issued >= start && d.issued <= end,
  );
  const buckets = new Map();
  for (const d of docs)
    for (const l of d.lines) {
      const key =
        (trade(d) ? "Sales" : "Purchases") +
        " · " +
        (l.reverse ? "Reverse charge" : l.rate / 100 + "%");
      const g = buckets.get(key) || {
        name: key,
        out: trade(d),
        reverse: l.reverse,
        rate: l.rate,
        base: 0,
        tax: 0,
      };
      g.base += l.base;
      g.tax += l.integrated;
      buckets.set(key, g);
    }
  return { start, end, docs, groups: [...buckets.values()] };
}
function vatPage() {
  const p = vatPeriod(),
    recorded = books().records.filter((r) => r.kind === "D300");
  const tools = `<input type="month" aria-label="Tax month" min="2026-01" value="${vatMonth || dateKey().slice(0, 7)}" onchange="vatMonth=this.value;render()"><select aria-label="Period" onchange="vatMonths=+this.value;render()">${opt(1, "Monthly", vatMonths === 1) + opt(3, "Quarterly", vatMonths === 3)}</select>`;
  return (
    fiscalCard(
      "D300 · " + p.start + " – " + p.end,
      "Branch worksheet only. Consolidate all locations under the same CUI before filing. Review eligibility, adjustments and previous balances with your accountant.",
      tools,
      finTable(
        ["Treatment", "Net", "Invoiced TVA"],
        p.groups.map((g) => [g.name, formatRon(g.base), formatRon(g.tax)]),
      ) +
        `<div class="controls finquick">${fiscalButton("Line register CSV", "vatCSV()")}${fiscalButton("Prepare XML", "prepareVAT()")}${books().manager ? fiscalButton("Record receipt", "recordReceipt()") : ""}</div><p>Validate the draft with <a target="_blank" rel="noopener" href="https://static.anaf.ro/static/10/Anaf/Declaratii_R/300.html">ANAF Soft J ↗</a>, review, sign and submit externally.</p>`,
    ) +
    fiscalCard(
      "Recorded receipts",
      "Manager-confirmed references. Greenpack does not contact ANAF.",
      "",
      finTable(
        ["From", "Through", "Reference", "Recorded"],
        recorded.map((r) => [
          r.start_day,
          r.end_day,
          esc(r.reference),
          formatTime(r.created),
        ]),
      ),
    )
  );
}
function vatCSV() {
  saveCSV(
    [
      [
        "Date",
        "Reference",
        "Party",
        "CUI",
        "Flow",
        "Item",
        "Net RON",
        "TVA %",
        "Reverse charge",
        "Tax RON",
      ],
      ...vatPeriod().docs.flatMap((d) =>
        d.lines.map((l) => [
          d.issued,
          d.number,
          d.contact.name,
          d.contact.cui,
          trade(d) ? "Out" : "In",
          l.description,
          l.base / 100,
          l.rate / 100,
          l.reverse ? "Yes" : "No",
          l.integrated / 100,
        ]),
      ),
    ],
    "TVA",
  );
}
function prepareVAT() {
  const p = vatPeriod();
  if (books().sharedCui)
    return show(
      "Consolidation required",
      "<p>Another branch uses this CUI. Export the branch registers and consolidate externally before submitting a single D300.</p>",
    );
  if (
    p.start < "2026-01-01" ||
    p.groups.some((g) => !g.reverse && ![1100, 2100].includes(g.rate))
  )
    return show(
      "Manual review required",
      "<p>Use the register and ANAF utility for other rates, exemptions or earlier periods.</p>",
    );
  show(
    "D300 v12 · domestic draft",
    `<p>${p.start} – ${p.end} · Standard domestic 21% and 11% only. Assumes full deduction, no other activity, no refund request and no special regimes. Confirm reverse-charge purchase treatment separately.</p>` +
      field("name", "Declarant surname") +
      field("first", "Given name") +
      field("role", "Position") +
      field("caen", "CAEN code") +
      field("bank", "Bank") +
      field("iban", "IBAN") +
      field("due", "Payment deadline", "date") +
      (p.groups.some((g) => g.reverse && !g.out)
        ? choose(
            "rc",
            "Self-assessment rate · all reverse-charge purchases",
            opt(21, "21%") + opt(11, "11%"),
          )
        : "") +
      field(
        "prior",
        "Prior balance · whole RON payable (+) or credit (−)",
        "number",
        0,
        -1000000,
      ) +
      `<label class="checkstock"><input type="checkbox" required> I confirmed the assumptions and included all activity for this CUI.</label>`,
    "Download draft",
  );
  const form = modal.querySelector("form");
  form.onsubmit = (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(form));
    if (v.due <= p.end) {
      $("err").textContent = "Check the deadline";
      return;
    }
    downloadXML("D300-" + p.end, d300XML(p, v));
    modal.close();
  };
}
function d300XML(p, v) {
  const f = books().profile,
    mm = p.end.slice(5, 7),
    yy = p.end.slice(2, 4);
  const nr =
    "10" +
    (vatMonths === 1 ? "301" : "302") +
    "01" +
    mm +
    yy +
    v.due.slice(8) +
    v.due.slice(5, 7) +
    v.due.slice(2, 4) +
    "0000";
  const data = {
    luna: +mm,
    an: p.end.slice(0, 4),
    depusReprezentant: 0,
    bifa_interne: 0,
    temei: 0,
    nume_declar: v.name,
    prenume_declar: v.first,
    functie_declar: v.role,
    cui: f.cui,
    den: f.name,
    adresa: [f.address, f.city, f.state].join(", "),
    banca: v.bank,
    cont: v.iban,
    caen: v.caen,
    tip_decont: vatMonths === 1 ? "L" : "T",
    pro_rata: 100,
    bifa_cereale: "N",
    bifa_mob: "N",
    bifa_disp: "N",
    bifa_cons: "N",
    solicit_ramb: "N",
    nr_evid: nr + String(sum([...nr], Number) % 100).padStart(2, "0"),
  };
  const r = {};
  const round = (n) => Math.sign(n) * Math.round(Math.abs(n) / 100);
  for (const g of p.groups) {
    const base = round(g.base),
      vat = round(g.tax);
    if (g.reverse && g.out) {
      r.R13_1 = base;
      continue;
    }
    if (g.reverse) {
      const assessed = round((g.base * Number(v.rc)) / 100);
      for (const k of ["R12", "R25"]) {
        const sub = k + (+v.rc === 21 ? "_1" : "_2");
        r[k + "_1"] = r[sub + "_1"] = base;
        r[k + "_2"] = r[sub + "_2"] = assessed;
      }
      continue;
    }
    const k = "R" + ((g.out ? 9 : 22) + (g.rate === 1100 ? 1 : 0));
    r[k + "_1"] = base;
    r[k + "_2"] = vat;
  }
  for (const i of [1, 2]) {
    r["R17_" + i] = sum([9, 10, 12, 13], (j) => r["R" + j + "_" + i] || 0);
    r["R27_" + i] = sum([22, 23, 25], (j) => r["R" + j + "_" + i] || 0);
  }
  r.R28_2 = r.R32_2 = r.R27_2;
  r.R33_2 = Math.max(0, r.R32_2 - r.R17_2);
  r.R34_2 = Math.max(0, r.R17_2 - r.R32_2);
  r.R35_2 = Math.max(0, +v.prior);
  r.R38_2 = Math.max(0, -v.prior);
  r.R37_2 = r.R34_2 + r.R35_2;
  r.R40_2 = r.R33_2 + r.R38_2;
  r.R41_2 = Math.max(0, r.R37_2 - r.R40_2);
  r.R42_2 = Math.max(0, r.R40_2 - r.R37_2);
  data.totalPlata_A = sum(Object.values(r), Number);
  return (
    xmlHeader +
    '<declaratie300 xmlns="mfp:anaf:dgti:d300:declaratie:v12" ' +
    Object.entries({ ...data, ...r })
      .map(([k, x]) => k + '="' + xmlEscape(x) + '"')
      .join(" ") +
    "/>"
  );
}
