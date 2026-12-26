const $ = (id) => document.getElementById(id),
  modal = $("modal");
const icon = (n) =>
  `<svg class="icon" aria-hidden="true"><use href="/icons.svg#${n}"/></svg>`;
const esc = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const pages = [
  "Overview",
  "Bookings",
  "Fleet",
  "Weighbridge",
  "Sorting",
  "Inventory",
  "Finance",
  "Activity log",
  "Branches",
  "Users",
  "Compliance",
  "HR",
  "Reports",
  "CRM",
  "System",
  "Automation",
  "Smart waste",
  "Costing & pricing",
  "Connections",
  "Order references",
  "Plant production",
  "Supplies warehouse",
  "Dynamics reconciliation",
  "Operating P&L",
  "Plant maintenance",
];
const icons = [
  "layout-dashboard",
  "calendar-days",
  "truck",
  "scale",
  "recycle",
  "warehouse",
  "receipt-text",
  "history",
  "factory",
  "users",
  "clipboard-list",
  "users",
  "chart-no-axes-combined",
  "users",
  "settings-2",
  "route",
  "container",
  "receipt-text",
  "route",
  "clipboard-list",
  "factory",
  "warehouse",
  "receipt-text",
  "chart-no-axes-combined",
  "settings-2",
];
const materials = [
    "Paper & cardboard",
    "Plastic",
    "Organic",
    "Metal",
    "Residue",
  ],
  colors = ["#12795c", "#89d9ac", "#d5ed72", "#ffbe70", "#a9b7c6"];
const actions = [
  "Start pickup",
  "Record arrival",
  "Save gross weight",
  "Save tare weight",
  "Complete sorting",
  "Dispatch load",
  "Record payment",
];
let loads = [],
  fleet = [],
  events = [],
  steps = [],
  session,
  branch,
  page = 0,
  days = 7,
  query = "",
  filter = -1,
  timer;
const dateKey = (d = new Date()) =>
  [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
function ago(n) {
  let d = new Date();
  d.setDate(d.getDate() - n);
  return dateKey(d);
}
const fmt = (s, opt = { day: "numeric", month: "short" }) =>
  new Date(s).toLocaleDateString("en-GB", opt);
const stamp = (s) => fmt(s) + " · " + s.slice(11, 16);
const sum = (arr, f) => arr.reduce((a, b) => a + f(b), 0),
  net = (l) => (l.tare ? l.gross - l.tare : 0),
  recovered = (l) => (l.stage >= 5 ? net(l) - l.weights[4] : 0);
const tonnes = (n) =>
  (n / 1000).toLocaleString("ro-RO", {
    maximumFractionDigits: 2,
  });
const fee = (l) => Math.round((net(l) * l.rate) / 10) / 100,
  money = (v) =>
    session.currency +
    " " +
    v.toLocaleString("ro-RO", {
      maximumFractionDigits: 2,
    });
const assigned = (t) => loads.find((l) => l.plate === t.plate && l.stage < 4);
const badge = (l) => `<span class="badge s${l.stage}">${steps[l.stage]}</span>`;
function notice(msg) {
  $("toast").textContent = msg;
  clearTimeout(timer);
  timer = setTimeout(() => ($("toast").textContent = ""), 3000);
}
async function sync(input) {
  const r = await fetch(
    "/api" + (branch ? "?branch=" + branch : ""),
    input
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        }
      : {},
  );
  if (r.status === 401) {
    loginScreen(await r.text());
    if (input) throw Error("Session expired. Sign in again.");
    return;
  }
  if (!r.ok) throw Error(await r.text());
  const state = await r.json();
  steps = state.steps;
  indexStock(state.data);
  if (session?.active.id !== state.active.id) {
    resetEnvironment();
    resetHR();
    reporting.reset();
    crm.reset();
  }
  session = state;
  branch = state.active.id;
  document.body.classList.remove("locked");
  if (input?.action === "branch") return sync();
  ({ loads, fleet, events } = state.data);
  loads.reverse();
  events.reverse();
  render();
  openBaleLink();
  offlineFlush();
}
let baleLinkHandled = false;
function openBaleLink() {
  if (baleLinkHandled) return;
  const params=new URLSearchParams(location.search);
  if (!params.has("bale")) return;
  baleLinkHandled=true;
  const code=params.get("bale"), target=+params.get("branch");
  if (target!==branch) {
    notice("Select the branch shown on the bale label, then scan again.");
    return;
  }
  if (!/^BL-\d+$/i.test(code)) { notice("Invalid bale label."); return; }
  history.replaceState(null,"",location.pathname+"#inventory");
  page=5;
  stockReset();
  render();
  openScannedBale(code);
}
function go(i) {
  location.hash = pages[i].toLowerCase().replace(" ", "-");
  document.body.classList.remove("open");
  modal.close();
}
function route() {
  const leavingSensors = page === 16;
  if (location.hash === "#billing") location.hash = "finance";
  if (page === 5) stockReset();
  page = Math.max(
    0,
    pages.findIndex(
      (p) => p.toLowerCase().replace(" ", "-") === location.hash.slice(1),
    ),
  );
  query = "";
  filter = -1;
  if (leavingSensors && session && page !== 16)
    sync().catch((e) => notice(e.message));
  else render();
  window.scrollTo(0, 0);
}
const sidebarGroups = [
  ["Workspace", [0]],
  ["Operations", [20, 1, 15, 2, 3, 4, 5, 21, 24, 16]],
  ["Finance & commercial", [6, 17, 23, 13, 19, 22]],
  ["People & reporting", [11, 12, 7, 10]],
  ["Administration", [8, 9, 18, 14]],
];
function sidebarAllowed(i) {
  const role = session.active.role;
  if (i === 24) return ["Administrator", "Manager", "Maintenance"].includes(role);
  if (i === 23 || i === 17) return !!session.costings;
  if (i === 22 || i === 19) return !!session.order_refs;
  if (i === 21) return ["Administrator", "Manager"].includes(role);
  if (i === 20) return true;
  if (i === 16) return iot.allowed();
  if (i === 15) return !!session.canBook;
  if (i === 13) return !!session.crm;
  if (i === 12) return reporting.allowed();
  if (i === 11) return !!session.hr;
  if (i === 10) return !!session.environment;
  if (i === 6) return !!session.finance;
  return i < 8 || !!session.admin;
}
function render() {
  if (!session) return;
  if (!sidebarAllowed(page)) page = 0;
  $("side").innerHTML =
    `<div class="brand"><svg viewBox="0 0 36 36" width="34"><path fill="#bcf078" d="M2 3h13a13 13 0 0 1 13 13H15A13 13 0 0 1 2 3Z"/><path fill="#76d69a" d="M34 18H21A13 13 0 0 0 8 31h13a13 13 0 0 0 13-13Z"/><path fill="#eefedb" d="M2 15q12 0 12 5L2 32Z"/></svg>Greenpack</div>
 <nav>${sidebarGroups.map(([label, items]) => {
    const visible = items.filter(sidebarAllowed);
    if (!visible.length) return "";
    return `<small>${label}</small>` + visible.map(i =>
      `<button onclick="go(${i})" class="${page === i ? "active" : ""}">${icon(icons[i])}${i === 11 ? "HR & payroll" : pages[i]}${i === 16 ? '<span id="iotCount" hidden></span>' : ""}</button>`
    ).join("");
  }).join("")}</nav>
 <button class="account" onclick="account()"><b>${esc(session.name.slice(0, 2).toUpperCase())}</b><div>${esc(session.name)}<small>${session.active.role}</small></div>${icon("settings-2")}</button>`;
  $("top").innerHTML =
    `<button class="mobile" aria-label="Menu" onclick="document.body.classList.toggle('open')">${icon("menu")}</button><label class="switch">${icon("factory")}<select aria-label="Branch" onchange="changeBranch(+this.value)">${session.branches.map((b) => `<option value="${b.id}" ${branch === b.id ? "selected" : ""}>${esc(b.name)}${b.demo && !/demo/i.test(b.name) ? " · Demo" : ""}</option>`).join("")}</select></label><span class="sep">/</span>${pages[page]}<div class="grow"></div>${page===0 ? '<span class="command-clock" title="Bucharest time"><i></i><span id="commandClock">—</span></span>' : ""}<button class="search" onclick="searchAll()">${icon("search")}<span>Search loads…</span><kbd>⌘ K</kbd></button><button aria-label="Activity log" onclick="go(7)">${icon("history")}</button>`;
  if (page === 24) return maintenanceView();
  if (page === 23) return operatingView();
  if (page === 22) return reconciliationView();
  if (page === 21) return suppliesView();
  if (page === 20) return productionView();
  if (page === 19) return orderRefsView();
  if (page === 18) return connectionsView();
  if (page === 17) return costingView();
  if (page === 16) return iot.open();
  iot.count();
  if (page === 15) return automation.open();
  if (page === 14) return systemView();
  if (page === 13) return crm.render();
  if (page === 12) return reporting.open();
  if (page === 11) {
    $("main").innerHTML = hrHome();
    return;
  }
  if (page === 10) {
    $("main").innerHTML = envHome();
    return;
  }
  if (page === 6 && session.books) {
    $("main").innerHTML = financeHome();
    return;
  }
  if (page === 4 || page === 5) {
    $("main").innerHTML = page === 4 ? sortQueue() : inventoryHome();
    return;
  }
  if (page === 2) {
    $("main").innerHTML = fleetHome();
    if (fleetTab === 2) gpsDraw();
    return;
  }
  if (page >= 8) {
    $("main").innerHTML = adminPage();
    return;
  }
  if (page === 0) {
    $("main").innerHTML=dashboard();
    commandStart();
    return;
  }
  const title = [
    "Operations overview",
    "Bookings",
    "Fleet management",
    "Weighbridge",
    "Sorting",
    "Inventory & dispatch",
    "Billing",
    "Activity log",
  ][page];
  $("main").innerHTML =
    `<div class="heading"><div><h1>${title}</h1><p>${["Monitor waste movement, recovery and fleet activity.", "Schedule pickups and track loads through every stage.", "Register vehicles and check current assignments.", "Record gross and tare readings in kilograms.", "Allocate each net load by material and residue.", "Review on-hand stock and record outbound loads.", "Track collection fees for dispatched loads.", "Review recorded changes across operations."][page]}</p></div><div class="controls">${!page ? `<label class="period">${icon("calendar-days")}<select aria-label="Reporting period" onchange="days=+this.value;render()">${[7, 14, 30].map((n) => `<option value="${n}" ${days === n ? "selected" : ""}>Last ${n} days</option>`).join("")}</select>${icon("chevron-down")}</label>` : ""}${page < 3 && !session.canBook ? "" : page < 3 ? `<button class="primary" onclick="${page === 2 ? "vehicle()" : "book()"}">${icon("plus")}${page === 2 ? "Add vehicle" : "New booking"}</button>` : `<button class="border" onclick="download()">${icon("download")} Export CSV</button>`}</div></div>
 ${page === 0 ? '<div id="attendanceLive"></div><div id="productionSummary"></div>' + stockLimitPanel() + dashboard() : page === 7 ? activity() : work()}`;
  if (page === 0) { startAttendance(); productionSummary(); }
}
let attendanceTimer;
function orderRefsView() {
  const rows=session.order_refs || [];
  const manager=["Administrator","Manager"].includes(session.active.role);
  $("main").innerHTML=`<div class="heading"><div><h1>Order references</h1><p>Link Dynamics orders to Greenpack loads and dispatches. References are entered manually.</p></div>
    ${manager ? '<button class="primary" onclick="addOrderRef()">Link order</button>' : ""}</div>
    <section class="list"><div class="scroll"><table><thead><tr><th>Dynamics order</th><th>Line</th><th>Greenpack record</th><th>Local kg</th><th>External kg</th><th>Difference kg</th><th>Trace</th></tr></thead><tbody>
    ${rows.map(r=>`<tr><td>${esc(r.order_no)}</td><td>${esc(r.order_line)}</td><td>${r.load_id ? "GP-"+r.load_id : "DS-"+r.shipment}</td><td>${r.local_kg ?? "—"}</td><td>${r.external_kg ?? "—"}</td><td>${r.external_kg != null && r.local_kg != null ? r.local_kg-r.external_kg : "—"}</td>
    <td>${r.load_id ? actionButton("Load","detail("+r.load_id+")") : actionButton("Dispatch","shipmentDetail("+r.shipment+")")}</td></tr>`).join("") || '<tr><td colspan="7">No order references linked.</td></tr>'}</tbody></table></div></section>
    <p>Differences show local weight minus the supplied external weight. Alert thresholds and authoritative sources require agreement with the business.</p>`;
}
function orderRecordOptions(direction) {
  const records=direction==="Inbound" ? loads : (session.data.processing?.shipments || []);
  return '<option value="">Select record</option>'+records.map(r=>opt(r.id,
    direction==="Inbound" ? "GP-"+r.id+" · "+r.customer : "DS-"+r.id+" · "+r.buyer)).join("");
}
function addOrderRef() {
  show("Link Dynamics order",
    field("order_no","Dynamics order number") + '<label>Order line (optional)<input name="order_line" maxlength="120"></label>' +
    '<label>Direction<select name="direction" onchange="this.form.elements.record.innerHTML=orderRecordOptions(this.value)"><option>Inbound</option><option>Outbound</option></select></label>' +
    '<label>Greenpack record<select name="record" required>'+orderRecordOptions("Inbound")+'</select></label>' +
    '<label>External weight in kg (optional)<input type="number" name="external_kg" min="1" step="1"></label>',
    "Link order", v=>({...v,action:"order_ref",record:+v.record,external_kg:v.external_kg || null}));
}
let connectionsTimer;
function paintConnections(c) {
  const root = $("connectionStatus");
  if (!root || !c) return;
  const stamp = t => t ? new Date(t).toLocaleString("ro-RO",{timeZone:"Europe/Bucharest"}) : "No data received";
  const fresh = t => t && Date.now()-new Date(t).getTime()<120000;
  const deviceState = kind => {
    const devices=(c.devices || []).filter(d=>d.kind===kind && d.enabled);
    if (!devices.length) return "No enabled gateway";
    if (devices.some(d=>fresh(d.last_reading))) return "Recent readings";
    return devices.some(d=>d.last_reading) ? "No recent reading" : "Awaiting first reading";
  };
  const rows=[
    ["Microsoft Dynamics 365 Business Central","Daily","Not connected","External connector not configured"],
    ["Weighbridge software","Daily · gateway event feed",deviceState("Weighbridge"),stamp(c.local.weighbridge)],
    ["Access-control system","Daily","Not connected","External connector not configured"],
    ["Maintenance software","Daily","External connector not configured", "Local maintenance completion · "+(c.local.maintenance || "No record")],
    ["GPS tracking","Near real-time · 10 s display refresh",deviceState("GPS"),stamp(c.local.gps)]
  ];
  root.innerHTML=`<div class="biGrid">${rows.map(([name,freq,status,last])=>`<section class="biCard"><h2>${esc(name)}</h2><strong>${esc(status)}</strong><p>${esc(freq)}</p><small>${esc(last)}</small></section>`).join("")}</div>
  <section class="list"><h2>Device gateways</h2><div class="scroll"><table><thead><tr><th>Gateway</th><th>Type</th><th>Vehicle</th><th>State</th><th>Last reading</th></tr></thead>
  <tbody>${(c.devices || []).map(d=>`<tr><td>${esc(d.name)}</td><td>${esc(d.kind)}</td><td>${esc(d.plate || "Branch scale")}</td><td>${d.enabled ? "Enabled" : "Disabled"}</td><td>${esc(stamp(d.last_reading))}</td></tr>`).join("") || '<tr><td colspan="5">No gateways paired. Open Fleet → Devices to configure a gateway.</td></tr>'}</tbody></table></div></section>
  <p>Local attendance last check-in · ${esc(stamp(c.local.attendance))}. External access-control synchronization is unavailable.</p>
  <small>Checked ${esc(stamp(c.checked))} · A recent reading indicates data received within 2 minutes.</small>`;
}
function connectionsView() {
  $("main").innerHTML=`<div class="heading"><div><h1>Source connections</h1><p>Branch integration status and data freshness</p></div>
  <button class="border" onclick="refreshConnections()">Refresh</button></div><div id="connectionStatus"></div>`;
  paintConnections(session.connections);
  clearInterval(connectionsTimer);
  connectionsTimer=setInterval(()=>{
    if (page!==18 || !$("connectionStatus")) {clearInterval(connectionsTimer);return;}
    refreshConnections();
  },10000);
}
async function refreshConnections() {
  const scope=branch;
  try {
    const r=await fetch("/api?branch="+scope,{cache:"no-store"});
    if (!r.ok) throw Error();
    const s=await r.json();
    if (page===18 && branch===scope) paintConnections(s.connections);
  } catch {
    if (page===18 && $("connectionStatus")) $("connectionStatus").innerHTML='<p role="status">Connection check failed. Retry with Refresh.</p>';
  }
}
function paintAttendance(a) {
  const panel=$("attendanceLive");
  if(!panel || !a) return;
  const people=a.people||[], count=s=>people.filter(p=>p.status===s).length;
  const exceptions=people.filter(p=>["Late / not arrived","Absent / no check-in"].includes(p.status));
  panel.innerHTML=`<div class="command-card-head"><div><span class="command-label">WORKFORCE</span><h2>Attendance</h2></div>
    <button class="command-link" onclick="commandRoster()">Roster ${icon("chevron-right")}</button></div>
    <div class="command-attendance-stats">${[["Present",count("Present")],["Late",count("Late / not arrived")],["Absent",count("Absent / no check-in")]].map(([k,n])=>`<div><strong>${n}</strong><small>${k}</small></div>`).join("")}</div>
    <p class="command-note">${exceptions.length ? exceptions.length+" staff need attention" : "No late or absent staff recorded"}</p>`;
  if(commandState) {commandState.attendance=a;commandAlerts();}
}
function commandRoster() {
  const a=commandState?.attendance||session.attendance;
  if(!a) return;
  show("Live attendance roster",`<div class="scroll"><table><thead><tr><th>Employee</th><th>Status</th>${a.edit?"<th>Action</th>":""}</tr></thead>
    <tbody>${(a.people||[]).map(p=>`<tr><td>${esc(p.name)}</td><td>${esc(p.status)}</td>${a.edit ? `<td><button type="button" class="border" onclick="modal.close();clockAttendance(${p.id},'${p.present?"out":"in"}')">${p.present?"Check out":"Check in"}</button></td>` : ""}</tr>`).join("")}</tbody></table></div>`);
}
async function clockAttendance(employee, direction) {
  try { await sync({action:"hr_clock", employee, direction}); }
  catch (e) { notice(e.message); }
}
function startAttendance() {
  clearInterval(attendanceTimer);
  paintAttendance(session.attendance);
  attendanceTimer = setInterval(async () => {
    if (page !== 0 || !$("attendanceLive")) { clearInterval(attendanceTimer); return; }
    const scope = branch;
    try {
      const response = await fetch("/api?branch=" + scope, {cache:"no-store"});
      if (!response.ok) throw Error();
      const state = await response.json();
      if (page === 0 && branch === scope) paintAttendance(state.attendance);
    } catch {
      if (page === 0 && $("attendanceLive")) $("attendanceLive").insertAdjacentHTML("afterbegin", '<p role="status">Attendance connection unavailable. Retrying…</p>');
    }
  }, 10000);
}
let commandTimer, commandClockTimer, commandState, commandPlantData;
function commandDay(value) {
  if(!value) return "";
  if(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(value)) return value.slice(0,10);
  const d=new Date(value);
  if(Number.isNaN(d.getTime())) return "";
  const p=Object.fromEntries(new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Bucharest",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(d).map(x=>[x.type,x.value]));
  return p.year+"-"+p.month+"-"+p.day;
}
function commandTime() {
  const el=$("commandClock");
  if(el) el.textContent=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Bucharest",hour:"2-digit",minute:"2-digit",second:"2-digit"}).format(new Date());
}
function commandKg(n) {
  return (Number(n||0)/1000).toLocaleString("ro-RO",{minimumFractionDigits:1,maximumFractionDigits:1});
}
function dashboard() {
  return `<div class="command">
    <div class="command-head"><div><div class="command-eyebrow"><span class="command-dot"></span> SITE OPERATIONS</div>
      <h1>Plant overview</h1><p>Live operational picture · ${esc(session.active.name)}</p></div>
      <div class="command-head-actions"><span id="commandConnection" class="command-connection"><i></i> Connecting</span>
      <label class="period">${icon("calendar-days")}<select aria-label="Chart period" onchange="days=+this.value;commandRender(commandState||session)">
      ${[7,14,30].map(n=>`<option value="${n}" ${days===n?"selected":""}>Last ${n} days</option>`).join("")}</select>${icon("chevron-down")}</label></div></div>
    <div id="commandMetrics" class="command-metrics"></div>
    <div class="command-primary">
      <section class="command-card command-flow"><div class="command-card-head"><div><span class="command-label">MATERIAL FLOW</span><h2>Throughput overview</h2></div><span class="command-unit">Tonnes</span></div>
      <div id="commandChart"></div></section>
      <section class="command-card"><div class="command-card-head"><div><span class="command-label">EQUIPMENT</span><h2>Plant status</h2></div>
      <button class="command-link" onclick="go(20)">Details ${icon("chevron-right")}</button></div><div id="commandPlants"></div></section>
    </div>
    <div class="command-secondary">
      <section id="attendanceLive" class="command-card"></section>
      <section class="command-card"><div class="command-card-head"><div><span class="command-label">ATTENTION</span><h2>Operational alerts</h2></div></div><div id="commandAlerts"></div></section>
      <section class="command-card" id="commandFinance" hidden></section>
      <section class="command-card command-activity"><div class="command-card-head"><div><span class="command-label">LIVE FEED</span><h2>Recent activity</h2></div>
      <button class="command-link" onclick="go(7)">Activity log ${icon("chevron-right")}</button></div><div id="commandEvents"></div></section>
    </div></div>`;
}
function commandRender(state) {
  if(page!==0 || !$("commandMetrics") || !state?.data) return;
  commandState=state;
  const today=commandDay(new Date().toISOString()), data=state.data;
  const records=data.loads||[], received=records.filter(l=>commandDay(l.received)===today);
  const inbound=sum(received,net), processed=sum(received.filter(l=>l.stage>=5),net);
  const recoveredKg=sum(received.filter(l=>l.stage>=5),recovered);
  const stock=sum(data.processing?.units||[],u=>u.remaining||0);
  const present=(state.attendance?.people||[]).filter(p=>p.status==="Present").length;
  const metrics=[
    ["Waste received",commandKg(inbound),"t","scale","Today's weighbridge intake"],
    ["Processed",commandKg(processed),"t","recycle","Recorded sorted loads"],
    ["Recovery",processed ? (100*recoveredKg/processed).toFixed(1) : "—",processed?"%":"","leaf","Recovered / sorted input"],
    ["On-site stock",commandKg(stock),"t","warehouse","Current material balance"],
    ["Staff present",String(present),"","users","Current check-ins"]
  ];
  $("commandMetrics").innerHTML=metrics.map(([label,value,unit,ic,sub])=>`<section class="command-metric"><div class="command-metric-top"><span>${label}</span><i>${icon(ic)}</i></div>
    <strong>${value}<small>${unit}</small></strong><p>${sub}</p></section>`).join("");
  const dates=Array.from({length:days},(_,i)=>{
    const d=new Date(today+"T12:00:00Z");d.setUTCDate(d.getUTCDate()-(days-1-i));
    const key=d.toISOString().slice(0,10), rows=records.filter(l=>commandDay(l.received)===key);
    const shipped=(data.processing?.shipments||[]).filter(s=>commandDay(s.shipped)===key);
    return {key,received:sum(rows,net),processed:sum(rows.filter(l=>l.stage>=5),net),
      dispatched:sum(shipped,s=>sum(s.items||[],i=>i.kg))};
  });
  const max=Math.max(1000,...dates.flatMap(d=>[d.received,d.processed,d.dispatched]));
  const ticks=[1,.75,.5,.25,0].map(n=>`<span>${commandKg(max*n)}</span>`).join("");
  const bars=dates.map((d,i)=>`<div class="command-bar-group" title="${esc(d.key)} · Received ${commandKg(d.received)} t · Processed ${commandKg(d.processed)} t · Dispatched ${commandKg(d.dispatched)} t">
    <div class="command-bars"><i style="height:${100*d.received/max}%"></i><i style="height:${100*d.processed/max}%"></i><i style="height:${100*d.dispatched/max}%"></i></div>
    <small>${i%Math.ceil(days/7)===0 ? esc(d.key.slice(8)) : ""}</small></div>`).join("");
  $("commandChart").innerHTML=`<div class="command-legend"><span>Received</span><span>Processed</span><span>Dispatched</span></div>
    <div class="command-plot"><div class="command-axis">${ticks}</div><div class="command-plot-inner"><div class="command-gridlines"><i></i><i></i><i></i><i></i><i></i></div>
    <div class="command-bar-list">${bars}</div></div></div>`;
  $("commandEvents").innerHTML=[...(data.events||[])].sort((a,b)=>b.id-a.id).slice(0,5).map(e=>`<div class="command-event"><i></i><div><strong>${esc(e.description)}</strong>
    <small>${esc(e.actor||"System")} · ${esc(stamp(e.time))}</small></div></div>`).join("")||'<p class="command-empty">No recent activity.</p>';
  commandAlerts();
}
function commandAlerts() {
  if(!$("commandAlerts") || !commandState) return;
  const warnings=[];
  for(const l of commandState.data.processing?.limits||[]) {
    if(l.on_hand*100>=l.limit_kg*l.warning_percent) warnings.push(["Stock limit",materials[l.material]+" · "+commandKg(l.on_hand)+" / "+commandKg(l.limit_kg)+" t"]);
  }
  for(const p of commandState.attendance?.people||[]) if(["Late / not arrived","Absent / no check-in"].includes(p.status))
    warnings.push(["Attendance",p.name+" · "+p.status]);
  for(const p of commandPlantData?.telemetry||[]) if(p.enabled && (!p.fresh || p.status==="Stopped"))
    warnings.push(["Plant status",p.plant+" · "+(!p.fresh?"No recent reading":p.cause||"Stopped")]);
  $("commandAlerts").innerHTML=warnings.slice(0,4).map(([label,detail])=>`<div class="command-alert"><i></i><div><strong>${esc(label)}</strong><small>${esc(detail)}</small></div></div>`).join("")||
    '<p class="command-empty">No recorded alerts at this time.</p>';
}
function commandProduction(data) {
  if(page!==0 || !$("commandPlants")) return;
  commandPlantData=data;
  const devices=data.telemetry||[];
  $("commandPlants").innerHTML=productionPlants.map(p=>{
    const d=devices.find(x=>x.plant===p), status=!d?"Not connected":!d.enabled?"Disabled":!d.fresh?"Stale":d.status;
    const tone=status==="Running"?"good":status==="Stopped"?"bad":"muted";
    return `<div class="command-plant"><span class="command-plant-icon">${icon("factory")}</span><div><strong>${esc(p)}</strong>
      <small>${esc(d?.cause||"Plant telemetry")}</small></div><span class="command-pill ${tone}"><i></i>${esc(status)}</span></div>`;
  }).join("");
  commandAlerts();
}
async function commandRefresh() {
  if(page!==0 || !$("commandMetrics")) return;
  const scope=branch;
  try {
    const r=await fetch("/api?branch="+scope,{cache:"no-store"});
    if(!r.ok) throw Error();
    const state=await r.json();
    if(page!==0 || branch!==scope) return;
    commandRender(state);paintAttendance(state.attendance);
    $("commandConnection").innerHTML="<i></i> System online";
    $("commandConnection").classList.remove("offline");
    productionSummary();commandFinance();
  } catch {
    if(page===0 && $("commandConnection")) {
      $("commandConnection").innerHTML="<i></i> Connection lost";
      $("commandConnection").classList.add("offline");
    }
  }
}
async function commandFinance() {
  const el=$("commandFinance"), scope=branch;
  if(!el || !session.costings) return;
  el.hidden=false;
  try {
    const r=await fetch("/api?branch="+scope+"&operating=true",{cache:"no-store"});
    if(!r.ok) throw Error();
    const d=await r.json();
    if(page!==0 || branch!==scope || !$("commandFinance")) return;
    const today=commandDay(new Date().toISOString()), entries=d.entries.filter(e=>e.day===today);
    const revenue=sum(entries.filter(e=>e.kind==="Revenue"),e=>e.cents);
    const expense=sum(entries.filter(e=>e.kind==="Expense"),e=>e.cents)+sum(d.supplies.filter(e=>e.day===today),e=>e.cents);
    const money=n=>(n/100).toLocaleString("ro-RO",{minimumFractionDigits:2,maximumFractionDigits:2})+" RON";
    $("commandFinance").innerHTML=`<div class="command-card-head"><div><span class="command-label">FINANCE</span><h2>Today's operating result</h2></div>
      <button class="command-link" onclick="go(23)">P&L ${icon("chevron-right")}</button></div>
      ${[["Revenue",money(revenue)],["Expenses",money(expense)],["Recorded result",money(revenue-expense)]].map(([k,v])=>`<div class="command-finance-line"><span>${k}</span><strong>${v}</strong></div>`).join("")}
      <p class="command-note">Recorded RON entries and supplies</p>`;
  } catch {if(page===0 && $("commandFinance")) $("commandFinance").innerHTML='<p class="command-empty">Finance data unavailable.</p>';}
}
function commandStart() {
  clearInterval(commandTimer);clearInterval(commandClockTimer);
  commandState=session;commandPlantData=null;
  commandRender(session);paintAttendance(session.attendance);commandTime();
  commandRefresh();
  commandTimer=setInterval(()=>{if(page!==0 || !$("commandMetrics")) {clearInterval(commandTimer);return;} commandRefresh();},15000);
  commandClockTimer=setInterval(()=>{if(page!==0 || !$("commandClock")) {clearInterval(commandClockTimer);return;}commandTime();},1000);
}
const stages = () =>
  [[], [0, 1, 2, 3, 4, 5, 6, 7], [], [2, 3], [4], [5, 6, 7], [6, 7], []][page];
const selected = () =>
  loads.filter(
    (l) =>
      stages().includes(l.stage) &&
      (filter < 0 || filter === l.stage) &&
      matches(l, query),
  );
const matches = (l, q) =>
  `GP-${l.id} ${l.plate} ${l.customer} ${l.site}`
    .toLowerCase()
    .includes(q.toLowerCase().trim());
function table(rows) {
  return `<div class="scroll"><table><thead><tr>${["Load ID", "Customer", "Vehicle", "Pickup", "Net weight", page === 6 ? "Fee" : "Status", ""].map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map((l) => `<tr onclick="detail(${l.id})"><td><button>GP-${l.id}</button></td><td>${esc(l.customer)}</td><td>${l.plate}</td><td>${stamp(l.time)}</td><td>${net(l) ? net(l).toLocaleString("ro-RO") + " kg" : "—"}</td><td>${page === 6 ? money(fee(l)) + " " : ""}${badge(l)}</td><td>${icon("chevron-right")}</td></tr>`).join("")}</tbody></table>${rows.length ? "" : '<p class="empty">No matching loads</p>'}</div>`;
}
function work() {
  let summary =
    page === 6
      ? ["Unsettled loads", "Paid loads"].map((m, i) => [
          m,
          money(
            sum(
              loads.filter((l) => l.stage === 6 + i),
              fee,
            ),
          ),
        ])
      : [];
  return `${summary.length ? `<section class="summary">${summary.map(([k, v]) => `<div>${k}<strong>${v}</strong></div>`).join("")}</section>` : ""}<section class="list"><div class="tools"><input placeholder="Find load, customer or vehicle" aria-label="Search" value="${esc(query)}" oninput="query=this.value;refresh()"><select aria-label="Status" onchange="filter=+this.value;refresh()"><option value="-1">All statuses</option>${stages()
    .map(
      (i) =>
        `<option value="${i}" ${filter === i ? "selected" : ""}>${steps[i]}</option>`,
    )
    .join(
      "",
    )}</select><button onclick="download()">${icon("download")} CSV</button></div><div id="rows">${table(selected())}</div></section>`;
}
function refresh() {
  $("rows").innerHTML = table(selected());
}
function activity() {
  return `<section class="list">${events.map((e) => `<div class="event">${icon("history")} ${esc(e.description)} <small>${esc(e.actor)} · ${stamp(e.time)}</small></div>`).join("") || '<p class="empty">No activity yet</p>'}</section>`;
}
function show(title, body, submit, handler) {
  modal.innerHTML = `<form><h2>${title}<button type="button" aria-label="Close" onclick="modal.close()">${icon("x")}</button></h2>${body}<p id="err"></p>${submit ? `<button class="primary">${submit} ${icon("arrow-right")}</button>` : ""}</form>`;
  modal.querySelector("form").onsubmit = async (e) => {
    e.preventDefault();
    if (!handler || !e.target.querySelector(".primary")) return;
    const form = e.target,
      body = Object.fromEntries(new FormData(form));
    for (const input of form.querySelectorAll("input[type=number]"))
      body[input.name] = input.valueAsNumber;
    const btn = form.querySelector(".primary");
    btn.disabled = true;
    try {
      await sync(handler(body));
      modal.close();
      notice("Saved successfully");
    } catch (err) {
      $("err").textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  };
  if (!modal.open) modal.showModal();
}
const field = (key, label, type = "text", value = "", min = 1) =>
  `<label>${label}<input required name="${key}" type="${type}" value="${value}" ${type === "number" ? `min="${min}" max="1000000" step="1"` : 'maxlength="120"'}></label>`;
function vehicle() {
  const existing = transport().drivers.filter(
    (d) => d.active && !fleet.some((t) => t.driver_id === d.id),
  );
  show(
    "Add vehicle",
    field("plate", "Registration number") +
      choose(
        "driver_id",
        "Driver",
        opt("", "Register a new driver") +
          existing
            .map((d) => opt(d.id, d.name + " · " + (d.licence || "Incomplete")))
            .join(""),
      ) +
      '<div id="newDriver"></div>' +
      field("capacity", "Payload capacity (kg)", "number"),
    "Add vehicle",
    (v) => ({ ...v, driver_id: +v.driver_id || null, action: "vehicle" }),
  );
  const select = modal.querySelector("[name=driver_id]");
  select.onchange = () =>
    ($("newDriver").innerHTML = select.value
      ? ""
      : field("driver", "Driver name") +
        "<p>Complete the phone and licence in Drivers after registration.</p>");
  select.onchange();
}
function book() {
  const free = fleet.filter((t) => !assigned(t) && !unavailable(t));
  if (!free.length)
    return show(
      "New booking",
      '<p>No vehicles available. Add a vehicle or finish weighing an assigned load.</p><button type="button" class="primary" onclick="vehicle()">Add vehicle</button>',
    );
  const d = new Date();
  show(
    "New booking",
    field("customer", "Customer") +
      field("site", "Pickup address") +
      field(
        "time",
        "Pickup date and time",
        "datetime-local",
        dateKey() + "T" + d.toTimeString().slice(0, 5),
      ) +
      `<label>Vehicle & driver<select name="plate">${free.map((t) => `<option value="${t.plate}">${t.plate} · ${esc(t.driver)} · ${tonnes(t.capacity)} t</option>`).join("")}</select></label>` +
      field(
        "rate",
        "Collection fee (" + session.currency + " per tonne)",
        "number",
        1250,
      ),
    "Create booking",
    (b) => ({ ...b, action: "book" }),
  );
}
function detail(id) {
  const l = loads.find((x) => x.id === id),
    s = l.stage,
    t = fleet.find((t) => t.plate === l.plate);
  if (s === 4 && session.advance[s]) return sortForm(l);
  const rows = [
    ["Customer", l.customer],
    ["Pickup", l.site],
    ["Scheduled", l.time.replace("T", " ")],
    ["Vehicle", l.plate],
    ["Driver", l.driver_name || t.driver],
    ...(session.finance ? [["Rate", money(l.rate) + "/t"]] : []),
  ];
  if (s >= 3)
    rows.push(
      ["Gross", l.gross + " kg"],
      ["Gross source", l.gross_source || "Legacy entry"],
    );
  if (s >= 4)
    rows.push(
      ["Weighed", l.received.replace("T", " ")],
      ["Tare", l.tare + " kg"],
      ["Tare source", l.tare_source || "Legacy entry"],
      ["Net", net(l) + " kg"],
      ...(session.finance ? [["Collection fee", money(fee(l))]] : []),
    );
  if (s >= 5) {
    const loss = batch(id).loss;
    materials.forEach((m, i) =>
      rows.push([m, kg(l.weights[i] - (i === 4 ? loss : 0))]),
    );
    rows.push(["Process loss", kg(loss)]);
  }
  if (s >= 6) rows.push(["Destination", l.destination]);
  if (s === 7 && session.books) rows.push(["Payment reference", l.reference]);
  show(
    `GP-${id} ${badge(l)}`,
    (session.environment ? envLink(id) : "") +
      `<dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join("")}</dl>${net(l) > t.capacity ? '<p class="warn">Net weight exceeds vehicle capacity</p>' : ""}` +
      (!session.advance[s] && s !== 7
        ? "<p>Your role has read-only access at this stage.</p>"
        : [
            "<p>Release the assigned vehicle for pickup.</p>",
            "<p>Confirm the vehicle has arrived at the weighbridge.</p>",
            scaleInput("gross", "Loaded vehicle weight (kg)"),
            scaleInput("tare", "Empty vehicle weight (kg)"),
            "",
            actionButton("Open inventory", "openInventory()"),
            session.books ? collectionAction(id) : "",
            "<p>Payment recorded. This load is complete.</p>",
          ][s]),
    session.advance[s] && s !== 5 && s !== 6 ? actions[s] : null,
    (b) => ({
      ...b,
      id,
      stage: s,
      action: "advance",
      reading: +b.reading || null,
    }),
  );
  if (s === 7 && session.books?.docs.some((d) => d.load_id === id))
    modal
      .querySelector("dl")
      .insertAdjacentHTML("afterend", collectionAction(id));
  if (s >= 5)
    modal
      .querySelector("dl")
      .insertAdjacentHTML(
        "afterend",
        actionButton("Trace batch BT-" + id, "batchDetail(" + id + ")"),
      );
  if (s === 2 || s === 3) refreshScale();
  if (s >= 4) {
    const print = document.createElement("button");
    print.type = "button";
    print.className = "ticket";
    print.innerHTML = icon("printer") + " Print weighbridge ticket";
    print.onclick = () => window.print();
    modal.querySelector("dl").after(print);
  }
}
function searchAll() {
  show(
    "Search loads",
    '<input id="q" placeholder="Load ID, vehicle, customer or site"><div id="results"></div>',
  );
  $("q").oninput = () =>
    ($("results").innerHTML =
      loads
        .filter((l) => matches(l, $("q").value))
        .slice(0, 10)
        .map(
          (l) =>
            `<button type="button" onclick="detail(${l.id})">GP-${l.id} · ${esc(l.customer)} ${badge(l)}</button>`,
        )
        .join("") || "<p>No results</p>");
  $("q").oninput();
  $("q").focus();
}
function download() {
  const rows =
    page === 7
      ? [
          ["Time", "Actor", "Activity"],
          ...events.map((e) => [e.time, e.actor, e.description]),
        ]
      : [
          [
            "ID",
            "Customer",
            "Site",
            "Vehicle",
            "Pickup",
            "Stage",
            "Gross kg",
            "Tare kg",
            "Net kg",
            ...materials,
            "Process loss (kg)",
            "Destination",
            "Fee " + session.currency,
            "Payment reference",
          ],
          ...selected().map((l) => [
            "GP-" + l.id,
            l.customer,
            l.site,
            l.plate,
            l.time,
            steps[l.stage],
            l.gross,
            l.tare,
            net(l),
            ...l.weights.map(
              (w, i) => w - (i === 4 ? batch(l.id)?.loss || 0 : 0),
            ),
            batch(l.id)?.loss || 0,
            l.destination,
            session.finance ? fee(l) : "",
            session.books ? l.reference : "",
          ]),
        ];
  saveCSV(rows, pages[page]);
}
function saveCSV(rows, title) {
  const csv = rows
    .map((row) =>
      row
        .map(
          (v) =>
            '"' +
            (typeof v === "string" && /^[\s]*[=+@\-]/.test(v) ? "'" : "") +
            String(v).replaceAll('"', '""') +
            '"',
        )
        .join(","),
    )
    .join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob(["\ufeff" + csv], { type: "text/csv" }),
  );
  a.download = "Greenpack-" + title + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
window.onhashchange = route;
window.onkeydown = (e) => {
  if (session && (e.metaKey || e.ctrlKey) && e.key === "k" && !modal.open) {
    e.preventDefault();
    searchAll();
  }
};
sync()
  .then(route)
  .catch((e) => ($("main").textContent = e.message));

document.addEventListener("click", (e) => {
  if (!e.target.closest("aside,.mobile"))
    document.body.classList.remove("open");
});
async function auth(body) {
  const r = await fetch("/auth", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw Error(await r.text());
}
function loginScreen(mode) {
  financeReset();
  stockReset();
  const protectedSetup = mode === "secure-setup";
  const setup = protectedSetup || mode === "setup";
  street = false;
  fleetTab = 0;
  focusPlate = "";
  reporting.reset();
  session = null;
  branch = null;
  loads = [];
  fleet = [];
  events = [];
  modal.close();
  modal.innerHTML = "";
  document.body.className = "locked";
  $("side").innerHTML = $("top").innerHTML = "";
  $("main").innerHTML =
    `<article class="auth"><div class="welcome"><div class="brand">${icon("recycle")} Greenpack</div><div><small>WASTE MANAGEMENT ERP</small><h1>From pickup<br>to recovery.</h1><p>Manage your fleet, weighbridge and material flow across every facility.</p></div><div class="path">${["truck", "scale", "recycle", "warehouse"].map((n) => `<i>${icon(n)}</i>`).join("<hr>")}</div></div><form id="signin"><h1>${setup ? "Create administrator" : "Welcome back"}</h1><p>${setup ? "Set up the first account on this Mac. You’ll manage all branches and user access." : "Sign in to your Greenpack workspace."}</p>${protectedSetup ? '<label>One-time setup code<input type="password" name="code" required autocomplete="off" maxlength="64"></label><p>Open ~/.greenpack/secrets/setup-code on this Mac.</p>' : ""}${setup ? field("name", "Full name") : ""}${field("email", "Email address", "email")}<label>Password<input type="password" name="password" required minlength="12" maxlength="120" autocomplete="${setup ? "new-password" : "current-password"}" placeholder="${setup ? "At least 12 characters" : "Enter password"}"></label>${setup ? field("confirm", "Confirm password", "password") : ""}<p id="err"></p><button class="primary">${setup ? "Create administrator" : "Sign in"} ${icon("arrow-right")}</button></form></article>`;
  $("signin").onsubmit = async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector("button");
    btn.disabled = true;
    try {
      const body = Object.fromEntries(new FormData(e.target));
      if (setup && body.password !== body.confirm)
        throw Error("Passwords do not match");
      delete body.confirm;
      await auth({ ...body, action: setup ? "setup" : mode });
      tabs.postMessage("login");
      await sync();
      route();
    } catch (err) {
      $("err").textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  };
}
async function changeBranch(id) {
  financeReset();
  stockReset();
  focusPlate = "";
  street = false;
  gpsDevice = 0;
  modal.close();
  query = "";
  filter = -1;
  $("main").textContent = "Loading branch…";
  $("top").innerHTML = "";
  $("side").innerHTML = "";
  const previous = branch;
  branch = id;
  try {
    await sync();
  } catch (e) {
    branch = previous;
    render();
    notice(e.message);
  }
}
function account() {
  show(
    "My account",
    `<p>${esc(session.name)} · ${session.active.role}</p><p>${esc(session.active.name)} · ${esc(session.active.location)}</p><div class="tools"><button type="button" onclick="password()">Change password</button><button type="button" onclick="signOut()">Sign out</button></div>`,
  );
}
async function signOut() {
  try {
    await auth({ action: "logout" });
    tabs.postMessage("logout");
    location.replace("/");
  } catch (e) {
    notice(e.message);
  }
}
function password() {
  show(
    "Change password",
    field("current", "Current password", "password") +
      field("password", "New password · 12 characters minimum", "password") +
      field("confirm", "Confirm password", "password"),
    "Change password",
    (b) => {
      if (b.password !== b.confirm) throw Error("Passwords do not match");
      return { action: "password", current: b.current, password: b.password };
    },
  );
}
function adminPage() {
  const branches = page === 8;
  const body = branches
    ? `<div class="fleet">${session.branches.map((b) => `<section><h2>${icon("factory")} ${esc(b.name)} ${b.demo ? '<span class="badge">Demo</span>' : ""}</h2><p>${esc(b.location)} · ${session.users.filter((u) => u.enabled && u.assignments[b.id]).length} active staff</p><div class="branch-actions"><button onclick="editBranch(${b.id})">Edit branch</button><button onclick="changeBranch(${b.id}).then(()=>go(0))">Open ${icon("arrow-right")}</button></div></section>`).join("")}</div>`
    : `<section class="list"><div class="scroll"><table><thead><tr><th>Team member</th><th>Email</th><th>Branch access</th><th>Status</th><th></th></tr></thead><tbody>${session.users
        .map(
          (u) =>
            `<tr onclick="editUser(${u.id})"><td>${esc(u.name)}</td><td>${esc(u.email)}</td><td>${session.branches
              .filter((b) => u.assignments[b.id])
              .map((b) => esc(b.name) + " · " + esc(u.assignments[b.id]))
              .join(
                "<br>",
              )}</td><td><span class="badge ${u.enabled ? "s7" : "s0"}">${u.enabled ? "Active" : "Disabled"}</span></td><td><button>Edit</button></td></tr>`,
        )
        .join(
          "",
        )}</tbody></table></div>${session.users.length ? "" : '<p class="empty">No staff accounts yet. Add a user to assign branch access.</p>'}</section><section class="permissions"><h2>Branch permissions</h2><p>All staff can view operational records in their assigned branches.</p>${session.roles.map((r, i) => `<div><b>${r}</b>${["Waste records, permits, evidence and AFM worksheets", "All branch operations and billing", "Fleet, bookings, pickup, arrival and fee visibility", "Record gross and tare weights", "Sort materials and dispatch inventory", "Review charges and record payments", "View operations only", "Employees, attendance, leave and payroll drafts", "Review payroll, post approved totals and record payments"][i]}</div>`).join("")}</section>`;
  return `<div class="heading"><div><h1>${pages[page]}</h1><p>${branches ? "Manage facilities across your organization." : "Manage staff accounts and assign a role at each branch."}</p></div><button class="primary" onclick="${branches ? "editBranch()" : "editUser()"}">${icon("plus")} Add ${branches ? "branch" : "user"}</button></div>${body}`;
}
function editBranch(id) {
  const b = session.branches.find((b) => b.id === id);
  show(
    id ? "Edit branch" : "Add branch",
    field("name", "Branch name", "text", esc(b?.name || "")) +
      field("location", "Location", "text", esc(b?.location || "")),
    "Save branch",
    (v) => ({ ...v, id, action: "branch" }),
  );
}
function editUser(id) {
  const u = session.users.find((u) => u.id === id);
  show(
    id ? "Edit user" : "Add user",
    field("name", "Full name", "text", esc(u?.name || "")) +
      field("email", "Email address", "email", esc(u?.email || "")) +
      `<label>${id ? "Reset password (leave blank to keep)" : "Password · 12 characters minimum"}<input type="password" autocomplete="new-password" name="password" minlength="12" maxlength="120" ${id ? "" : "required"}></label><label>Account status<select name="enabled"><option value="yes">Active</option><option value="no" ${u && !u.enabled ? "selected" : ""}>Disabled</option></select></label><h3>Branch access</h3>${session.branches.map((b) => `<label>${esc(b.name)}<select name="role${b.id}"><option value="">No access</option>${session.roles.map((r) => `<option ${u?.assignments[b.id] === r ? "selected" : ""}>${r}</option>`).join("")}</select></label>`).join("")}`,
    "Save user",
    (v) => ({
      action: "user",
      id,
      name: v.name,
      email: v.email,
      password: v.password,
      enabled: v.enabled === "yes",
      memberships: session.branches
        .filter((b) => v["role" + b.id])
        .map((b) => ({ branch: b.id, role: v["role" + b.id] })),
    }),
  );
}

const tabs = new BroadcastChannel("greenpack");
tabs.onmessage = () => location.reload();

let recoveryPoll;
async function recoveryJob(job) {
  const selected = $("restorePoint")?.value;
  const [source, id] =
    job === "backup" ? ["local", "latest"] : selected.split("/");
  const scope = branch;
  for (const el of document.querySelectorAll(".drActions button"))
    el.disabled = true;
  try {
    const res = await fetch("/api?branch=" + branch, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "recovery_job", job, source, id }),
    });
    if (res.status === 401) return loginScreen(await res.text());
    if (!res.ok) throw Error(await res.text());
    notice(
      job === "recover" ? "Check this Mac for confirmation" : "Request queued",
    );
    if (session && page === 14 && branch === scope) await sync();
  } catch (e) {
    notice(e.message);
    for (const el of document.querySelectorAll(".drActions button"))
      el.disabled = false;
  }
}
let systemLiveTimer;
async function updateSystemLive() {
  const panel = document.getElementById("systemLive");
  if (!panel || page !== 14) {
    clearInterval(systemLiveTimer);
    return;
  }
  const status = panel.querySelector("[role=status]");
  try {
    const response = await fetch("/readyz", {
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw Error("Database readiness check failed");
    const data = await response.json();
    if (data.status !== "ready") throw Error("Service unavailable");
    status.textContent = "Online · Database ready";
    status.style.color = "#14785c";
  } catch {
    status.textContent = "Offline or unavailable";
    status.style.color = "#b54735";
  }
  panel.querySelector("small").textContent = "Last checked " + new Date().toLocaleTimeString();
}
function systemView() {
  const o = session.operations,
    m = o.monitor;
  const stamp = (n) => (n ? new Date(n * 1000).toLocaleString() : "No record");
  const dr = o.recovery,
    alerts = dr?.security?.alerts || [];
  const busy = dr?.pending || dr?.job?.state === "running";
  clearTimeout(recoveryPoll);
  if (busy)
    recoveryPoll = setTimeout(() => {
      if (session?.admin && page === 14 && !modal.open)
        sync().catch(() =>
          notice("Service restarting. Refresh after recovery."),
        );
    }, 5000);
  const optionsFor = (list, key) =>
    (list || [])
      .map((item) =>
        opt(
          key + "/" + item.id,
          (key === "local" ? "Local" : "Secondary") +
            " · " +
            stamp(item.time) +
            " · " +
            item.id.slice(0, 10),
        ),
      )
      .join("");
  const points =
    optionsFor(dr?.snapshots, "local") +
    optionsFor(dr?.offsite?.items, "offsite");
  const btn = (job, label, cls = "border") =>
    '<button class="' +
    cls +
    '" ' +
    (busy ? "disabled" : "") +
    " onclick=\"recoveryJob('" +
    job +
    "')\">" +
    label +
    "</button>";
  const tests = [dr?.localTest, dr?.secondaryTest].filter(Boolean);
  const activity = (dr?.events || []).map((r) => [
    stamp(r.at),
    esc(r.type),
    esc(r.message),
  ]);
  const age = m ? Date.now() / 1000 - m.checked : Infinity;
  const card = (label, value) =>
    `<section class="biCard"><p>${label}</p><strong>${esc(value)}</strong></section>`;
  $("main").innerHTML =
    `<div class="bi"><div class="heading"><div><h1>System health</h1><p>Administrator view · Local installation · administrator only</p></div><button class="primary" onclick="sync().catch(e=>notice(e.message))">Refresh</button></div>
 <div class="biGrid"><section class="biCard" id="systemLive"><p>Live system status</p><strong role="status">Checking…</strong><br><small></small></section>${card("Monitor", !o.secure ? "Development mode" : age > 900 ? "Check monitor" : m.status) + card("Last check", stamp(m?.checked)) + card("Encrypted backup", stamp(m?.backup)) + card("Restore test", stamp(m?.restore)) + card("TLS certificate expires", stamp(m?.expires)) + card("Free disk", m ? Math.round(m.free / 1024) + " MB" : "Unknown")}</div>
 ${
   !dr
     ? ""
     : `<section class="biCard">
 <h2>Backup and recovery</h2>
 <p>Encrypted local snapshots every six hours · Weekly restore test · Offsite delivery <b>${esc(dr.offsite?.status || "Disabled")}</b></p>
 <div class="biRow drActions">${btn("backup", "Back up now", "primary")}<span role="status">${dr.pending ? "Waiting for local worker" : dr.job ? esc(dr.job.job + " · " + dr.job.state) + " · " + stamp(dr.job.at) : ""}</span></div>
 ${points ? `<div class="biRow drActions"><label>Restore point <select style="max-width:100%" id="restorePoint">${points}</select></label>${btn("restore", "Test restore")}${btn("recover", "Recover Greenpack", "drDanger")}</div>` : "<p>No recovery points in the catalog. Run a backup first.</p>"}
 <p>Test restore uses a temporary database. Recovery requires confirmation on this Mac and replaces all branches and accounts with the selected version. It signs everyone out and retains the prior database.</p>
 ${
   tests.length
     ? finTable(
         [
           "Verified",
           "Source",
           "Snapshot",
           "Time",
           "Branches",
           "Loads",
           "Documents",
         ],
         tests.map((t) => [
           stamp(t.at),
           esc(t.source),
           esc(t.id.slice(0, 10)),
           t.seconds + " s",
           t.branches,
           t.loads,
           t.documents,
         ]),
       )
     : ""
 }
 ${dr.recovery ? "<p>Last recovery " + stamp(dr.recovery.at) + " · Preserved database " + esc(dr.recovery.previous || "none") + "</p>" : ""}</section>
 <section class="biCard"><h2>Security alerts</h2>
 ${alerts.map((a) => '<p class="biNote">' + esc(a) + "</p>").join("") || "<p>" + (dr.security ? "No active alerts on the last scan." : "Waiting for the first scan.") + "</p>"}
 <p>Local scan · ${stamp(dr.security?.at)} · Failed logins in the last 15 minutes · ${dr.security?.counts?.failed || 0}</p>
 ${finTable(["Time", "Event", "Details"], activity, "No recovery activity yet")}</section>`
 }
 <section class="biCard"><h2>Requests since service startup</h2>${finTable(["Requests", "Server errors", "401 / 403 / 429", "At least 2 seconds"], [[o.requests, o.errors, o.denied, o.slow]])}<p>Counts include monitoring, sign-in prompts and denied requests. Backup and restore times show the latest successful runs. The local backup repository shares this Mac’s disk.</p></section></div>`;
  clearInterval(systemLiveTimer);
  updateSystemLive();
  systemLiveTimer = setInterval(updateSystemLive, 10000);
}
