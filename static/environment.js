const env = () => session.environment;
let envTab, envMonth, envYear;
function resetEnvironment() {
  envTab = 0;
  envMonth = "";
  envYear = 0;
}
function envOpen(i) {
  envTab = i;
  modal.close();
  if (page === 10) render();
  else go(10);
}
const envTabs = [
  "Overview",
  "Waste codes",
  "Transport",
  "Waste register",
  "AFM",
  "Recycling",
  "Permits",
  "Obligations",
];
const envBtn = (text, fn) => actionButton(text, fn, "border");
const envCard = (title, body, button = "") =>
  `<section class="list envcard"><h2>${title}<span class="controls">${button}</span></h2>${body}</section>`;
const eStatus = (s, warn = false) =>
  `<span class="badge ${warn ? "s2" : "s7"}">${esc(s)}</span>`;
const eCode = (s) => s.slice(0, 2) + " " + s.slice(2, 4) + " " + s.slice(4);
const eCodes = (s) => [
  ...new Set(
    s
      .toUpperCase()
      .split(/[,;\n]+/)
      .map((x) => x.replaceAll(/\s/g, ""))
      .filter(Boolean),
  ),
];
const eDiff = (a, b = env().today) =>
  Math.round((Date.parse(a) - Date.parse(b)) / 86400000);
const eDate = (d, n) =>
  new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);
const eDay = (t) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Bucharest" }).format(
    new Date(t),
  );
const envDocs = () => env().docs.filter((d) => !d.cancelled);
const eDoc = (id) => env().docs.find((d) => d.id === id);
const ePermit = (id) => env().permits.find((p) => p.id === id);
const eRef = (d) =>
  actionButton(esc(d.reference), "transportView(" + d.id + ")");
const eLabel = (d) =>
  d.load_id
    ? "GP-" + d.load_id
    : esc(d.manifest) + " / " + unitCode(lot(d.unit));
const eActive = (r, date) =>
  (!r.since || r.since <= date) && (!r.until || r.until >= date);
const eTone = (n) => (n / 1000).toFixed(3);
const envLink = (id) => {
  const d = envDocs().find((d) => d.load_id === id);
  return d
    ? eRef(d)
    : env().edit
      ? actionButton("Prepare waste document", "transportForm(" + id + ")")
      : "";
};
const envPeriod = () =>
  `<input type="month" aria-label="Report month" value="${envMonth}" onchange="if(this.value){envMonth=this.value;render()}">`;
function envHome() {
  const a = env();
  envMonth ||= a.today.slice(0, 7);
  envYear ||= +a.today.slice(0, 4);
  if (!a.money && envTab === 4) envTab = 0;
  return `<div class="heading"><div><h1>Environmental compliance</h1><p>${esc(session.active.name)} · Romania · ${a.today}</p></div><div class="controls">${a.manage ? envBtn(icon("settings-2") + " Transport controls", "envSettings()") : ""}${a.edit ? actionButton(icon("plus") + " New document", "transportForm()", "primary") : ""}</div></div>
 <div class="fleetnav envnav">${envTabs.map((t, i) => (i === 4 && !a.money ? "" : actionButton(t, "envOpen(" + i + ")", envTab === i ? "on" : ""))).join("")}</div>
 ${[envOverview, codePage, transportPage, registerPage, afmPage, recyclePage, permitPage, taskPage][envTab]()}`;
}
function envSettings() {
  show(
    "Transport controls",
    `<p>Mandatory checks require today's permit-backed document at pickup and one per stock item on dispatch. Vehicle, buyer, address, manifest and weight must match. Use the full Inventory dispatch form. Prepare all documents first.</p>` +
      choose(
        "strict",
        "Branch policy",
        opt("no", "Monitor missing documents", !env().strict) +
          opt("yes", "Require documents before movement", env().strict),
      ),
    "Save policy",
    (v) => ({ action: "env_strict", strict: v.strict === "yes" }),
  );
}
function permitState(p) {
  if (p.suspended) return "Suspended";
  if (p.issued > env().today) return "Upcoming";
  if (p.expires && eDiff(p.expires) < 0) return "Expired";
  if (eDiff(p.review) < 0) return "Review overdue";
  if (p.expires && eDiff(p.expires) <= 90) return "Expiring";
  if (eDiff(p.review) < 60) return "Check endorsement";
  if (eDiff(p.review) <= 90) return "Application window";
  return "Active";
}
function transportMismatch(d) {
  if (!d.shipment) return false;
  const s = inventory().shipments.find((s) => s.id === d.shipment);
  return (
    d.kg !== d.actual ||
    d.party !== s.buyer ||
    d.vehicle !== s.vehicle ||
    d.address !== s.destination ||
    d.day !== eDay(s.shipped)
  );
}
function envGaps() {
  const docs = envDocs();
  return [
    ...loads
      .filter((l) => !docs.some((d) => d.load_id === l.id))
      .map((l) => ({
        name: "GP-" + l.id,
        party: l.customer,
        amount: net(l),
        when: l.received || l.time,
        fn: "transportForm(" + l.id + ")",
      })),
    ...inventory()
      .shipments.filter((s) => !s.legacy_load)
      .flatMap((s) =>
        s.items
          .filter(
            (i) =>
              !docs.some(
                (d) =>
                  d.shipment === s.id &&
                  d.unit === i.unit &&
                  d.kg === i.kg &&
                  d.party === s.buyer &&
                  d.vehicle === s.vehicle &&
                  d.address === s.destination &&
                  d.day === eDay(s.shipped),
              ),
          )
          .map((i) => ({
            name: "DS-" + s.id + " / " + unitCode(lot(i.unit)),
            party: s.buyer,
            amount: i.kg,
            when: eDay(s.shipped),
            fn: "transportForm(0," + i.unit + "," + s.id + ")",
          })),
      ),
  ];
}
function envOverview() {
  const a = env(),
    pending = a.tasks.filter((t) => !t.completed),
    risks = a.permits.filter((p) => permitState(p) !== "Active"),
    gaps = envGaps(),
    docs = envDocs(),
    unsigned = docs.filter((d) => !d.proof);
  return (
    stats([
      ["Missing documents", gaps.length, "clipboard-list"],
      ["Pending signatures", unsigned.length, "receipt-text"],
      ["Permit alerts", risks.length, "factory"],
      [
        "Overdue actions",
        pending.filter((t) => t.due < a.today).length,
        "calendar-days",
      ],
    ]) +
    `<section class="finintro"><div><h2>${!a.permits.length ? "Register your site permit" : a.strict ? "Transport checks required" : "Transport monitoring"}</h2><p>${!a.permits.length ? "Add the authorised codes, site and review date before preparing documents." : a.strict ? "Pickup and dispatch require matching documents." : "Missing documents are flagged. A manager can enable mandatory checks."}</p></div>${a.edit && !a.permits.length ? envBtn("Add permit", "permitForm()") : envBtn("Review permits", "envOpen(6)")}</section>` +
    envCard(
      "Upcoming and overdue",
      finTable(
        ["Due", "Action", "Owner", "Status"],
        [
          ...pending.map((t) => [
            t.due,
            actionButton(esc(t.title), "envOpen(7)"),
            esc(t.owner_name),
          ]),
          ...a.permits
            .filter((p) => !p.suspended)
            .map((p) => [
              [p.review, p.expires].filter(Boolean).sort()[0],
              actionButton("Permit · " + esc(p.reference), "envOpen(6)"),
              esc(p.owner_name),
            ]),
        ]
          .sort((x, y) => x[0].localeCompare(y[0]))
          .slice(0, 8)
          .map((r) => [
            ...r,
            eStatus(
              eDiff(r[0]) < 0 ? "Overdue" : eDiff(r[0]) + " days",
              eDiff(r[0]) <= 30,
            ),
          ]),
        "No scheduled reviews",
      ),
      envBtn("All obligations", "envOpen(7)"),
    ) +
    envCard(
      "Missing transport records",
      finTable(
        ["Movement", "Party", "Date", "Quantity", ""],
        gaps.map((g) => [
          g.name,
          esc(g.party),
          g.when.slice(0, 10),
          g.amount > 0 ? kg(g.amount) : "Pending",
          a.edit ? actionButton("Prepare", g.fn) : "Missing",
        ]),
        "No missing records for current operations",
      ),
      envBtn("All documents", "envOpen(2)"),
    )
  );
}
function codePage() {
  return envCard(
    "European List of Waste",
    `<p>Search Romanian descriptions or codes. A star identifies hazardous entries. Confirm the origin, process and relevant hazardous properties before classification.</p><div class="controls"><input id="eq" placeholder="e.g. 15 01 or plastic" aria-label="Waste search" oninput="filterCodes()"><input id="ed" type="date" aria-label="Applicable date" value="${env().today}" onchange="filterCodes()"><select id="eh" aria-label="Hazard" onchange="filterCodes()">${opt("", "All codes") + opt("h", "Hazardous") + opt("n", "Non-hazardous")}</select></div><div id="codeRows">${codeRows("", env().today, "")}</div>`,
  );
}
function filterCodes() {
  $("codeRows").innerHTML = codeRows(
    $("eq").value,
    $("ed").value,
    $("eh").value,
  );
}
function codeRows(q, day, h) {
  const norm = (x) =>
    x
      .normalize("NFD")
      .replace(/[\u0300-\u036f\s]/g, "")
      .toLowerCase();
  const list = wasteList.filter(
    (r) =>
      eActive(r, day) &&
      norm(r.code + " " + r.name).includes(norm(q)) &&
      (!h || r.code.endsWith("*") === (h === "h")),
  );
  return (
    `<p>${list.length} codes · Decisions 2014/955/EU and (EU) 2025/934</p>` +
    finTable(
      ["Code", "Romanian description", "Classification"],
      list.map((r) => [
        eCode(r.code),
        esc(r.name),
        r.code.endsWith("*") ? eStatus("Hazardous", true) : "Non-hazardous",
      ]),
    )
  );
}
function permitForm() {
  show(
    "Environmental permit",
    field("reference", "Permit number / revision") +
      field("authority", "Issuing authority") +
      field("site", "Authorised facility and address") +
      field("owner", "Responsible person") +
      choose(
        "scope",
        "Movement scope",
        ["Both", "Inbound", "Outbound"].map((k) => opt(k, k)).join(""),
      ) +
      `<div class="outgrid">${field("issued", "Date issued", "date")}<label>Expiry, if applicable<input type="date" name="expires"></label></div>` +
      field("review", "Next endorsement anniversary", "date") +
      `<label>Authorised codes, comma separated<textarea required name="codes" placeholder="15 01 01, 15 01 02, 15 01 10*"></textarea></label><p>Use the permit schedule and verify activity restrictions separately.</p>`,
    "Register permit",
    (v) => ({ ...v, codes: eCodes(v.codes), action: "env_permit" }),
  );
}
function permitPage() {
  return envCard(
    "Environmental permits",
    `<p>Endorsement reminders show 90 to 60 days before the entered anniversary. Verify revised authorisations and exceptions individually.</p>` +
      finTable(
        [
          "Permit",
          "Site",
          "Scope",
          "Application window",
          "Expiry",
          "Owner",
          "Status",
        ],
        env().permits.map((p) => [
          actionButton(esc(p.reference), "permitView(" + p.id + ")"),
          esc(p.site),
          p.scope + " · " + p.codes.length + " codes",
          eDate(p.review, -90) + " – " + eDate(p.review, -60),
          p.expires || "—",
          esc(p.owner_name),
          eStatus(permitState(p), permitState(p) !== "Active"),
        ]),
      ),
    env().edit ? envBtn("Add permit", "permitForm()") : "",
  );
}
function permitView(id) {
  const p = ePermit(id);
  show(
    esc(p.reference),
    pairs([
      ["Site", p.site],
      ["Authority", p.authority],
      ["Owner", p.owner_name],
      ["Issued", p.issued],
      ["Review", p.review],
      ["Expires", p.expires || "—"],
      ["Codes", p.codes.map(eCode).join(", ")],
      ["Status", p.suspended || permitState(p)],
    ]) +
      (!p.suspended && env().edit
        ? envBtn("Record endorsement", "reviewPermit(" + id + ")") +
          (env().manage ? envBtn("Suspend", "suspendPermit(" + id + ")") : "")
        : ""),
  );
}
function reviewPermit(id) {
  show(
    "Record endorsement",
    field("review", "New review date", "date") +
      field("proof", "Authority decision reference"),
    "Save endorsement",
    (v) => ({ ...v, id, action: "env_review" }),
  );
}
function suspendPermit(id) {
  show(
    "Suspend permit",
    field("reason", "Reason / authority notice") +
      "<p>Blocks new documents. Register a new revision for reinstatement.</p>",
    "Suspend",
    (v) => ({ ...v, id, action: "env_suspend" }),
  );
}
function taskPage() {
  const tasks = env().tasks;
  return envCard(
    "Regulatory obligations",
    `<p>Record permit conditions, inspections, reporting dates and corrective actions. Recurring tasks advance from the scheduled date when evidence is recorded.</p>` +
      finTable(
        [
          "Due",
          "Requirement",
          "Authority",
          "Owner",
          "Permit",
          "Cycle",
          "Evidence",
        ],
        tasks.map((t) => [
          eStatus(t.due, !t.completed && eDiff(t.due) <= 14),
          esc(t.title),
          esc(t.regulator),
          esc(t.owner_name),
          esc(ePermit(t.permit)?.reference || "—"),
          t.months ? t.months + " mo" : "Once",
          t.completed
            ? esc(t.proof) + " · " + t.completed
            : env().edit
              ? actionButton("Complete", "completeTask(" + t.id + ")")
              : "Open",
        ]),
      ),
    env().edit ? envBtn("New obligation", "taskForm()") : "",
  );
}
function taskForm(annual = false) {
  show(
    "Regulatory obligation",
    field(
      "title",
      "Obligation or corrective action",
      "text",
      annual ? "Annual waste register " + envMonth.slice(0, 4) : "",
    ) +
      field(
        "regulator",
        "Authority / legal basis",
        "text",
        annual ? "ANMAP · OUG 92/2021 art. 48" : "",
      ) +
      field("owner", "Responsible person") +
      field(
        "due",
        "Due date",
        "date",
        annual ? +envMonth.slice(0, 4) + 1 + "-03-15" : "",
      ) +
      choose(
        "months",
        "Repeat",
        opt(0, "Once") +
          [1, 3, 6, 12].map((n) => opt(n, "Every " + n + " months")).join(""),
      ) +
      choose(
        "permit",
        "Permit",
        opt("", "Independent") +
          env()
            .permits.map((p) => opt(p.id, p.reference))
            .join(""),
      ),
    "Schedule",
    (v) => ({
      ...v,
      action: "env_task",
      permit: +v.permit || null,
      months: +v.months,
    }),
  );
}
function completeTask(id) {
  show(
    "Complete obligation",
    field("proof", "Evidence or receipt reference"),
    "Record completion",
    (v) => ({ ...v, id, action: "env_complete" }),
  );
}
function transportPage() {
  const a = env();
  return (
    envCard(
      "Transport documents",
      `<p>Prepare inbound documents against bookings and outbound documents by manifest and stock item. Record signed copies after delivery.</p>` +
        finTable(
          [
            "Document",
            "Date",
            "Movement",
            "Waste",
            "Quantity",
            "Party",
            "Status",
          ],
          a.docs.map((d) => [
            eRef(d),
            d.day,
            eLabel(d),
            eCode(d.code),
            kg(d.actual || d.kg),
            esc(d.party),
            d.cancelled
              ? "Void"
              : d.proof
                ? eStatus("Confirmed")
                : transportMismatch(d)
                  ? eStatus("Mismatch", true)
                  : !d.actual
                    ? "Planned"
                    : eStatus("Proof due", true),
          ]),
        ),
      a.edit ? envBtn("Plan outbound", "transportForm(0,-1)") : "",
    ) +
    envCard(
      "Missing documents",
      finTable(
        ["Movement", "Party", "Date", ""],
        envGaps().map((g) => [
          g.name,
          esc(g.party),
          g.when.slice(0, 10),
          a.edit ? actionButton("Prepare", g.fn) : "Missing",
        ]),
      ),
    )
  );
}
function transportForm(load = 0, unit = 0, shipment = 0) {
  const a = env(),
    s = inventory().shipments.find((x) => x.id === shipment);
  const inbound = loads.filter(
    (l) => !envDocs().some((d) => d.load_id === l.id),
  );
  const available = inventory().units.filter((u) => u.remaining > 0 && !u.hold);
  const direction = unit ? "Outbound" : "Inbound",
    permits = a.permits.filter(
      (p) => !p.suspended && [direction, "Both"].includes(p.scope),
    );
  if (!load && !unit)
    return show(
      "Prepare document",
      envBtn("Plan outbound", "transportForm(0,-1)") +
        finTable(
          ["Booking", "Origin", ""],
          inbound.map((l) => [
            "GP-" + l.id,
            esc(l.customer),
            actionButton("Inbound", "transportForm(" + l.id + ")"),
          ]),
        ) +
        envBtn("Missing dispatch documents", "envOpen(2)"),
    );
  if (!permits.length)
    return show(
      "Permit required",
      "<p>Register a permit for this direction and site first.</p>" +
        envBtn("Open permits", "envOpen(6)"),
    );
  if (unit === -1 && !available.length)
    return show(
      "No available stock",
      "<p>Choose an existing shipment from the missing documents list, or sort the incoming stock first.</p>",
    );
  const l = loads.find((t) => t.id === load),
    day = s ? eDay(s.shipped) : l?.received?.slice(0, 10) || a.today;
  const profile = books()?.profile;
  show(
    direction +
      " · " +
      (l ? "GP-" + load : s ? "DS-" + shipment : "new manifest"),
    `<div class="envform">` +
      (l
        ? `<p>${esc(l.customer)} · ${esc(l.site)} · ${esc(l.plate)}</p>`
        : s
          ? `<p>${esc(s.manifest)} · ${esc(s.buyer)} · ${unitCode(lot(unit))}</p>`
          : choose(
              "unit",
              "Outbound stock",
              available
                .map((u) =>
                  opt(
                    u.id,
                    unitCode(u) +
                      " · " +
                      materials[u.material] +
                      " · " +
                      kg(u.remaining),
                  ),
                )
                .join(""),
            ) +
            field("manifest", "Manifest / delivery note") +
            field("vehicle", "Vehicle registration") +
            field("party", "Recipient / buyer") +
            field("address", "Delivery address")) +
      field("reference", "Series and number") +
      field("day", "Loading date", "date", day) +
      (s || l?.stage >= 4
        ? ""
        : field("kg", load ? "Estimated kg" : "Dispatch kg", "number")) +
      field(
        "organisation",
        "Our legal name and CUI",
        "text",
        esc(
          profile?.country === "RO" ? profile.name + " · " + profile.cui : "",
        ),
      ) +
      choose(
        "permit",
        "Site permit",
        permits.map((p) => opt(p.id, p.reference + " · " + p.site)).join(""),
      ) +
      `<div id="permitCodes"></div><div id="hazardDetails"></div>` +
      field("basis", "Origin, composition and classification basis") +
      field("frequency", "Collection frequency", "text", "Individual trip") +
      choose(
        "purpose",
        "Purpose",
        [
          "Colectare",
          "Stocare temporară",
          "Tratare",
          "Valorificare",
          "Eliminare",
        ]
          .map((k) => opt(k, k))
          .join(""),
      ) +
      field("operation", "Operation / treatment (R or D code if applicable)") +
      field("otherPermit", "Counterparty ID and permit / exception basis") +
      `<label>Counterparty permit expiry, if applicable<input type="date" name="otherEnd"></label>` +
      field("carrier", "Carrier name, address and CUI") +
      field(
        "delegate",
        "Delegate / driver identification",
        "text",
        esc(l?.driver_name || ""),
      ) +
      field("licence", "Freight licence number") +
      field("licenceEnd", "Licence expiry", "date") +
      field("route", "Route and remarks") +
      `</div>`,
    "Save document",
    (v) => ({
      ...v,
      action: "env_doc",
      permit: +v.permit,
      load: load || null,
      unit: unit === -1 ? +v.unit : unit || null,
      manifest: s?.manifest || v.manifest,
    }),
  );
  const form = modal.querySelector("form").elements;
  function refreshCodes() {
    const p = ePermit(+form.permit.value);
    const rows = wasteList.filter(
      (r) => eActive(r, form.day.value) && p.codes.includes(r.code),
    );
    $("permitCodes").innerHTML = choose(
      "code",
      "Permitted waste",
      opt("", "Select a code") +
        rows.map((r) => opt(r.code, eCode(r.code) + " · " + r.name)).join(""),
    );
    form.code.required = true;
    $("hazardDetails").innerHTML = "";
    form.code.onchange = () => {
      $("hazardDetails").innerHTML = form.code.value.endsWith("*")
        ? `<p class="warn">Hazardous waste · Record applicable external approvals, transport forms and safety reviews. This record cannot authorise transport.</p>` +
          field("hp", "Hazard properties / HP codes") +
          field("approval", "Approval reference or documented exception") +
          field("hazardForm", "External hazardous transport form ID") +
          field("emergency", "Emergency contact / safety file")
        : "";
    };
  }
  form.permit.onchange = form.day.onchange = refreshCodes;
  refreshCodes();
}
function transportView(id) {
  const d = eDoc(id),
    p = d.data,
    h = d.code.endsWith("*");
  const own =
      p.organisation +
      " · " +
      p.site +
      " · " +
      p.permit +
      " · " +
      (p.expires || "viză " + p.review),
    other =
      d.party +
      " · " +
      d.address +
      " · " +
      p.otherPermit +
      " · " +
      (p.otherEnd || "—");
  const lines = [
    ["Serie / număr", d.reference],
    ["Transportator", p.carrier],
    ["Delegat / vehicul", p.delegate + " · " + d.vehicle],
    ["Licență / expirare", p.licence + " · " + p.licenceEnd],
    ["Încărcare", d.day],
    ["Descărcare", d.confirmed || "_______________"],
    ["Expeditor / punct / autorizație", d.load_id ? other : own],
    ["Destinatar / punct / autorizație", d.load_id ? own : other],
    ["Cod deșeu", eCode(d.code) + " · " + d.description],
    ["Natură și origine", p.basis],
    ["Destinație", p.purpose + " · " + p.operation],
    [
      "Cantitate",
      eTone(d.actual || d.kg) + " t" + (d.actual ? "" : " · estimare"),
    ],
    ["Rută / observații", p.route],
    ["Document", d.manifest || "GP-" + d.load_id],
    ...(h
      ? [
          ["HP", p.hp],
          ["Aprobare", p.approval],
          ["Formular", p.hazardForm],
          ["Urgențe", p.emergency],
        ]
      : []),
    ["Dovadă", d.proof || "—"],
  ];
  const title = h
    ? "Fișă internă · deșeuri periculoase"
    : "Încărcare / descărcare · deșeuri nepericuloase";
  show(
    esc(d.reference),
    `<article class="invoice"><h2>${title}</h2><p>${d.cancelled ? "ANULAT · " + esc(d.cancelled) : h ? "Evidență internă · utilizați formularele oficiale aplicabile" : "Proiect · HG 1061/2008 · Anexa 3 · verificați înainte de utilizare"}</p>${finTable(
      ["Câmp", "Date"],
      lines.map(([k, v]) => [k, esc(v)]),
    )}<p>Semnături și ștampile, după caz</p><p>Expeditor ____________ Transportator ____________ Destinatar ____________</p></article>` +
      envBtn("Print / PDF", "window.print()") +
      (!d.cancelled && transportMismatch(d)
        ? "<p>Dispatch details differ from this document. Void and replace the planned record before reporting.</p>"
        : "") +
      (!d.cancelled && !d.proof && env().edit
        ? (d.actual && !transportMismatch(d)
            ? envBtn("Record signed copy", "proofForm(" + id + ")")
            : "") + envBtn("Void", "voidForm(" + id + ")")
        : ""),
  );
}
function proofForm(id) {
  show(
    "Record signed copy",
    field("day", "Unloading date", "date", env().today) +
      field("proof", "Signed record / archive reference"),
    "Confirm",
    (v) => ({ ...v, id, action: "env_confirm" }),
  );
}
function voidForm(id) {
  show(
    "Void document",
    field("reason", "Reason") +
      "<p>The original remains in the register. Prepare a corrected document with a new number.</p>",
    "Void record",
    (v) => ({ ...v, id, action: "env_cancel" }),
  );
}
function wasteRegister(csv = false, period = envMonth) {
  const header = [
    "Date",
    "Direction",
    "Waste code",
    "Description",
    "Tonnes",
    "Nature / origin",
    "Party",
    "Site",
    "Transporter",
    "Vehicle",
    "Purpose",
    "Operation",
    "Reference",
    "Signed record",
    "Movement",
    "Permit",
    "SIATD / evidence",
    "Site operator",
    "Site address",
    "Frequency",
    "Mode",
    "Sent for disposal (t)",
    "Loading date",
    "Unloading date",
    "Status",
  ];
  const rows = envDocs()
    .filter(
      (d) => d.actual && !transportMismatch(d) && d.moved?.startsWith(period),
    )
    .map((d) => [
      d.moved,
      d.load_id ? "Inbound" : "Outbound",
      eCode(d.code),
      d.description,
      eTone(d.actual),
      d.data.basis,
      d.party,
      d.address,
      d.data.carrier,
      d.vehicle,
      d.data.purpose,
      d.data.operation,
      d.reference,
      d.proof || "Pending",
      d.manifest || "GP-" + d.load_id,
      d.data.permit,
      env()
        .credits.filter((c) => c.doc === d.id)
        .map((c) => c.evidence)
        .join(", "),
      d.data.organisation,
      d.data.site,
      d.data.frequency || "",
      d.data.mode || "Rutier",
      !d.load_id && d.data.purpose === "Eliminare" ? eTone(d.actual) : "0.000",
      d.day,
      d.confirmed || "",
      d.proof ? "Signed" : "Review",
    ])
    .sort((a, b) => a[0].localeCompare(b[0]));
  if (csv) return saveCSV([header, ...rows], "Waste-" + period);
  const cols = [0, 1, 2, 4, 6, 10, 11, 12, 13];
  return finTable(
    cols.map((i) => header[i]),
    rows.map((r) => cols.map((i) => esc(r[i]))),
  );
}
function processingRows(period) {
  return [
    ["Load", "Input kg", ...materials, "Loss kg", "Sorted", "Inbound code"],
    ...inventory()
      .batches.filter(
        (b) => b.sorted_at && eDay(b.sorted_at).startsWith(period),
      )
      .map((b) => {
        const l = loadFor(b.load_id),
          doc = envDocs().find((d) => d.load_id === l.id);
        return [
          "GP-" + l.id,
          net(l),
          ...l.weights.map((w, i) => (i === 4 ? w - b.loss : w)),
          b.loss,
          eDay(b.sorted_at),
          doc ? eCode(doc.code) : "Missing",
        ];
      }),
  ];
}
function registerPage() {
  const gaps = envGaps().filter((g) => g.amount > 0),
    year = envMonth.slice(0, 4),
    processing = processingRows(envMonth);
  const byCode = new Map();
  for (const d of envDocs().filter(
    (d) => d.actual && !transportMismatch(d) && d.moved.startsWith(year),
  )) {
    const r = byCode.get(d.code) || [0, 0, 0, 0, 0];
    r[d.load_id ? 0 : 1] += d.actual;
    if (d.unit && d.data.purpose === "Eliminare") r[2] += d.actual;
    if (!d.proof) r[3]++;
    r[4]++;
    byCode.set(d.code, r);
  }
  const summary = [
    [
      "Waste code",
      "Inbound t",
      "Outbound t",
      "For disposal t",
      "Unsigned",
      "Trips / items",
    ],
    ...[...byCode]
      .sort()
      .map(([code, r]) => [
        eCode(code),
        ...r.slice(0, 3).map(eTone),
        r[3],
        r[4],
      ]),
  ];
  return (
    envCard(
      "Monthly waste register",
      `<p>Actual receipts and dispatches with documents. ${gaps.filter((g) => g.when.startsWith(envMonth)).length} movements need review. Undated legacy dispatches are excluded. Reconcile missing records and signed evidence before reporting.</p>` +
        wasteRegister(),
      envPeriod() + envBtn("CSV", "wasteRegister(true)"),
    ) +
    envCard(
      "Processing output",
      finTable(processing[0], processing.slice(1)),
      envBtn("CSV", "saveCSV(processingRows(envMonth),'Output-'+envMonth)"),
    ) +
    envCard(
      "Annual review · " + year,
      `<p>ANMAP · Article 48 review by 15 March ${+year + 1} where applicable. ${gaps.filter((g) => g.when.startsWith(year)).length} movements need review. Export the chronology and processing records for external reconciliation.</p>` +
        finTable(summary[0], summary.slice(1)),
      envBtn("Annual register", "wasteRegister(true,envMonth.slice(0,4))") +
        envBtn(
          "Annual output",
          "saveCSV(processingRows(envMonth.slice(0,4)),'Output-'+envMonth.slice(0,4))",
        ) +
        (env().edit ? envBtn("Schedule review", "taskForm(true)") : ""),
    )
  );
}
const afmRON = (n) =>
  (n / 100).toLocaleString("ro-RO", { style: "currency", currency: "RON" });
const afmRows = () => env().afm.filter((a) => a.period.startsWith(envMonth));
function afmPage() {
  const rows = afmRows(),
    total = sum(rows, (r) => r.amount),
    receipt = env().returns.find((r) => r.period.startsWith(envMonth));
  return (
    envCard(
      "Environmental Fund · " + afmRON(total),
      `<p>Branch worksheet in RON. Include only reviewed obligations. Confirm applicability, exemptions, reporting period and consolidated amounts before filing externally.</p><div class="controls finquick">${receipt ? eStatus("Receipt · " + receipt.receipt) : envBtn("Add entry", "afmForm()") + (env().manage ? envBtn("Record receipt", "afmReceipt()") : "")}<a target="_blank" rel="noopener" href="https://online.afm.ro/">AFM eTAX ↗</a><a target="_blank" rel="noopener" href="https://siatd.afm.ro/">SIATD ↗</a></div>` +
        finTable(
          [
            "Category",
            "Reference",
            "Basis",
            "Rate",
            "Contribution",
            "Evidence",
          ],
          rows.map((r) => [
            r.category,
            esc(r.reference),
            r.category === "Per kg" ? kg(r.basis) : afmRON(r.basis),
            r.category === "Waste purchase"
              ? "2%"
              : r.category === "Per kg"
                ? afmRON(r.rate) + "/kg"
                : "—",
            afmRON(r.amount),
            esc(r.memo),
          ]),
        ),
      envPeriod() + envBtn("CSV", "exportAFM()"),
    ) +
    envCard(
      "Recorded returns",
      finTable(
        ["Period", "Amount", "Receipt", "Recorded"],
        env().returns.map((r) => [
          r.period.slice(0, 7),
          afmRON(r.total),
          esc(r.receipt),
          formatTime(r.submitted),
        ]),
      ),
    )
  );
}
function exportAFM() {
  saveCSV(
    [
      [
        "Period",
        "Branch",
        "Category",
        "Ref",
        "Bill ID",
        "Basis RON or kg",
        "Rate percent or RON/kg",
        "Amount RON",
        "Evidence",
      ],
      ...afmRows().map((r) => [
        envMonth,
        session.active.name,
        r.category,
        r.reference,
        r.bill || "",
        r.category === "Per kg" ? r.basis : r.basis / 100,
        r.category === "Adjustment" ? "" : r.rate / 100,
        r.amount / 100,
        r.memo,
      ]),
    ],
    "AFM-" + envMonth,
  );
}
function afmForm() {
  show(
    "AFM entry · " + envMonth,
    choose(
      "category",
      "Contribution",
      opt("Waste purchase", "Eligible waste purchase · 2%") +
        opt("Per kg", "Quantity × reviewed rate") +
        opt("Adjustment", "Manual amount / correction"),
    ) +
      `<div id="afmData"></div>` +
      field("reference", "Unique source reference") +
      field("memo", "Legal basis and supporting evidence") +
      `<label class="checkstock"><input required type="checkbox"> I verified applicability and amount</label>`,
    "Post to worksheet",
    (v) => ({
      ...v,
      action: "env_afm",
      period: envMonth + "-01",
      bill: +v.bill || null,
      basis: v.category === "Per kg" ? v.basis : toBani(v.basis),
      rate:
        v.category === "Per kg"
          ? toBani(v.rate)
          : v.category === "Adjustment"
            ? 1
            : 200,
      negative: v.sign === "minus",
    }),
  );
  const f = modal.querySelector("form").elements;
  const refresh = () => {
    const bills =
      books()?.docs.filter(
        (d) =>
          d.kind === "Bill" &&
          d.firm.country === "RO" &&
          !env().afm.some((x) => x.bill === d.id),
      ) || [];
    $("afmData").innerHTML =
      f.category.value === "Per kg"
        ? field("basis", "Eligible kg", "number") +
          cash("rate", "Rate (RON / kg)")
        : f.category.value === "Adjustment"
          ? choose(
              "sign",
              "Direction",
              opt("plus", "Add") + opt("minus", "Deduct"),
            ) + cash("basis", "Amount (RON)")
          : choose(
              "bill",
              "Supporting bill",
              opt("", "External evidence") +
                bills
                  .map((d) => opt(d.id, d.number + " · " + d.contact.name))
                  .join(""),
            ) + cash("basis", "Eligible net basis (RON)");
    if (f.bill)
      f.bill.onchange = () => {
        const d = bills.find((d) => d.id === +f.bill.value);
        f.basis.value = d
          ? (
              (d.base +
                sum(
                  books().notes.filter((n) => n.document === d.id),
                  (n) => n.base,
                )) /
              100
            ).toFixed(2)
          : "";
      };
  };
  f.category.onchange = refresh;
  refresh();
}
function afmReceipt() {
  const total = sum(afmRows(), (r) => r.amount);
  show(
    "Record external AFM return",
    `<p>${envMonth} · ${afmRON(total)}. This permanently locks the branch worksheet. File and verify the receipt externally first.</p>` +
      field("reference", "AFM receipt number") +
      `<label class="checkstock"><input type="checkbox" required> I checked the official receipt and reconciled the branch total.</label>`,
    "Record receipt",
    (v) => ({ ...v, action: "env_file", total, period: envMonth + "-01" }),
  );
}
function targetForm() {
  show(
    "Recycling target",
    field("year", "Year", "number", envYear) +
      field("stream", "Material / scheme") +
      field("codes", "Eligible waste codes, comma separated") +
      field("placed", "Obligation basis in kg", "number") +
      cash("rate", "Required recycling (%)") +
      field("basis", "Applicable legal or contractual basis"),
    "Set target",
    (v) => ({
      ...v,
      action: "env_target",
      codes: eCodes(v.codes),
      rate: toBani(v.rate),
    }),
  );
}
function eligibleKg(d) {
  return (
    d.actual -
    sum(
      env().credits.filter((c) => c.doc === d.id),
      (c) => c.kg,
    )
  );
}
function creditForm(id) {
  const t = env().targets.find((t) => t.id === id),
    list = envDocs().filter(
      (d) =>
        d.proof &&
        d.receipt &&
        d.data.purpose === "Valorificare" &&
        t.codes.includes(d.code) &&
        eligibleKg(d) > 0,
    );
  if (!list.length)
    return show(
      "No eligible dispatches",
      "<p>Record both a signed recovery document and the inventory delivery receipt. Check the target codes and unclaimed kg.</p>",
    );
  show(
    "Verified recycling",
    choose(
      "doc",
      "Confirmed recovery",
      list
        .map((d) =>
          opt(
            d.id,
            d.reference + " · " + eCode(d.code) + " · " + kg(eligibleKg(d)),
          ),
        )
        .join(""),
    ) +
      field("day", "Recycling date", "date", env().today) +
      choose(
        "operation",
        "Certified operation",
        ["R3", "R4", "R5"].map((s) => opt(s, s)).join(""),
      ) +
      field("kg", "Verified recycled kg", "number") +
      field("evidence", "Unique certificate line / SIATD reference") +
      `<label class="checkstock"><input type="checkbox" required> Verified final recycling and allocation</label>`,
    "Add evidence",
    (v) => ({ ...v, action: "env_credit", target: id, doc: +v.doc }),
  );
}
function exportRecycling() {
  const head = [
    "Year",
    "Stream",
    "Basis",
    "Eligible kg",
    "Target %",
    "Required kg",
    "Verified kg",
    "Shortfall kg",
    "Progress %",
  ];
  const rows = env()
    .targets.filter((t) => t.year === envYear)
    .map((t) => {
      const actual = sum(
          env().credits.filter((c) => c.target === t.id),
          (c) => c.kg,
        ),
        goal = Math.ceil((t.placed * t.rate) / 10000);
      return [
        t.year,
        t.stream,
        t.basis,
        t.placed,
        t.rate / 100,
        goal,
        actual,
        Math.max(0, goal - actual),
        Number(((100 * actual) / goal).toFixed(2)),
      ];
    });
  saveCSV([head, ...rows], "Recycling-" + envYear);
}
function exportEvidence() {
  const rows = env()
    .credits.filter((c) => c.day.startsWith(envYear + "-"))
    .map((c) => {
      const d = eDoc(c.doc);
      return [
        c.day,
        env().targets.find((t) => t.id === c.target).stream,
        d.reference,
        d.manifest,
        eCode(d.code),
        d.actual,
        d.party,
        d.receipt,
        d.proof,
        c.operation,
        c.kg,
        c.evidence,
      ];
    });
  saveCSV(
    [
      [
        "Date",
        "Stream",
        "Transport",
        "Manifest",
        "Waste code",
        "Dispatched kg",
        "Recipient",
        "POD",
        "Signed copy",
        "Operation",
        "Recycled kg",
        "Evidence",
      ],
      ...rows,
    ],
    "Recycling-evidence-" + envYear,
  );
}
function recyclePage() {
  const targets = env().targets.filter((t) => t.year === envYear);
  return (
    envCard(
      "Recycling targets",
      `<p>Set the applicable annual target for each stream. Only evidenced recycling counts. Each dispatched kg can be allocated once across all streams.</p>` +
        finTable(
          [
            "Stream",
            "Basis",
            "Target",
            "Required",
            "Verified",
            "Shortfall",
            "Progress",
            "",
          ],
          targets.map((t) => {
            const actual = sum(
                env().credits.filter((c) => c.target === t.id),
                (c) => c.kg,
              ),
              goal = Math.ceil((t.placed * t.rate) / 10000);
            return [
              actionButton(esc(t.stream), "targetView(" + t.id + ")"),
              kg(t.placed),
              t.rate / 100 + "%",
              kg(goal),
              kg(actual),
              kg(Math.max(0, goal - actual)),
              `<progress max="${goal}" value="${Math.min(actual, goal)}"></progress> ${pct(actual, goal)}`,
              env().edit
                ? actionButton("Add evidence", "creditForm(" + t.id + ")")
                : "",
            ];
          }),
        ),
      `<input aria-label="Target year" type="number" min="2000" max="2200" value="${envYear}" onchange="envYear=+this.value;render()">` +
        envBtn("CSV", "exportRecycling()") +
        (env().edit ? envBtn("Set target", "targetForm()") : ""),
    ) +
    envCard(
      "Recycling evidence",
      finTable(
        ["Date", "Stream", "Transport", "Operation", "Quantity", "Certificate"],
        env()
          .credits.filter((c) => targets.some((t) => t.id === c.target))
          .map((c) => [
            c.day,
            esc(targets.find((t) => t.id === c.target).stream),
            eRef(eDoc(c.doc)),
            c.operation,
            kg(c.kg),
            esc(c.evidence),
          ]),
      ),
      envBtn("CSV", "exportEvidence()"),
    )
  );
}
function targetView(id) {
  const t = env().targets.find((t) => t.id === id);
  show(
    esc(t.stream),
    pairs([
      ["Basis", t.basis],
      ["Eligible codes", t.codes.map(eCode).join(", ")],
      ["Year", t.year],
    ]),
  );
}
