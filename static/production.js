const productionPlants=["Plant 1","Plant 2","Yard","External press"];
const productionCauses=["Blockage","Belt wrap","Cleaning","Mechanical failure","Electrical failure","Optical sorter issue","Lack of staff","Lack of material"];
const productionDate=()=>{
  const parts=Object.fromEntries(new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Bucharest",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date()).map(x=>[x.type,x.value]));
  return parts.year+"-"+parts.month+"-"+parts.day;
};
function currentProduction(rows) {
  const seen=new Set();
  return rows.filter(r=>{
    const key=[r.day,r.plant,r.shift].join("/");
    if(seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
async function fetchProduction(todayOnly=false) {
  const today=productionDate();
  const start=new Date(today+"T12:00:00Z");
  start.setUTCDate(start.getUTCDate()-365);
  const r=await fetch("/api?branch="+branch+"&production=true&start="+(todayOnly ? today : start.toISOString().slice(0,10))+"&end="+today,{cache:"no-store"});
  if(!r.ok) throw Error("Production data unavailable");
  return r.json();
}
function productionMetrics(rows) {
  const input=sum(rows,r=>r.input_kg), recovered=sum(rows,r=>sum(r.outputs.slice(0,4),x=>x));
  const minutes=sum(rows,r=>r.operating_minutes), stopped=sum(rows,r=>sum(r.downtime,d=>d.minutes));
  return {input,recovered,minutes,stopped,loss:sum(rows,r=>r.loss_kg),baled:sum(rows,r=>r.baled_kg),
    rate:input ? (recovered*100/input).toFixed(1)+"%" : "—",
    throughput:minutes ? (input*60/minutes/1000).toFixed(2)+" t/h" : "—"};
}
function productionCards(rows) {
  const m=productionMetrics(rows);
  return `<div class="biGrid">${[["Input",(m.input/1000).toFixed(2)+" t"],["Recovered",(m.recovered/1000).toFixed(2)+" t"],["Recovery",m.rate],["Throughput",m.throughput],["Downtime",(m.stopped/60).toFixed(1)+" h"],["Baled",(m.baled/1000).toFixed(2)+" t"]].map(([k,v])=>`<section class="biCard"><p>${k}</p><strong>${v}</strong></section>`).join("")}</div>`;
}
async function productionSummary() {
  const scope=branch;
  if(page!==0 || !$("commandPlants")) return;
  try {
    const data=await fetchProduction(true);
    if(page===0 && branch===scope) commandProduction(data);
  } catch {
    if(page===0 && branch===scope && $("commandPlants"))
      $("commandPlants").innerHTML='<p class="command-empty">Plant telemetry unavailable.</p>';
  }
}
let productionData, productionPeriod=7, productionPlant="", productionShift=0;
async function productionView() {
  $("main").innerHTML="<p>Loading plant production…</p>";
  const scope=branch;
  try {
    const data=await fetchProduction();
    if(page!==20 || branch!==scope) return;
    productionData=data;
    paintProduction();
  } catch {
    if(page===20) $("main").innerHTML="<p>Could not load production reports.</p>";
  }
}
function selectedProduction() {
  const today=productionDate();
  const start=new Date(today+"T12:00:00Z");
  start.setUTCDate(start.getUTCDate()-productionPeriod+1);
  const first=start.toISOString().slice(0,10);
  return currentProduction(productionData.reports).filter(r=>r.day>=first && r.day<=today &&
    (!productionPlant || r.plant===productionPlant) && (!productionShift || r.shift===productionShift));
}
function paintProduction() {
  const rows=selectedProduction(), d=productionData;
  const comparison=productionPlants.map(p=>{
    const m=productionMetrics(rows.filter(r=>r.plant===p)), target=d.targets[p];
    const actual=m.minutes ? m.input*60/m.minutes : null;
    return `<tr><td>${esc(p)}</td><td>${actual===null ? "—" : (actual/1000).toFixed(2)+" t/h"}</td>
      <td>${target ? (target/1000)+" t/h" : "Not configured"}</td>
      <td>${actual!==null && target ? (actual*100/target).toFixed(1)+"%" : "—"}</td>
      <td>${m.rate}</td></tr>`;
  }).join("");
  $("main").innerHTML=`<div class="heading"><div><h1>Plant production</h1><p>Shift reports, material balance and operating performance</p></div>
    <div class="controls"><button class="border" onclick="offlineQueue()">Offline queue</button>${d.edit ? '<button class="primary" onclick="productionForm()">Record shift</button>' : ""}${d.manage ? '<button class="border" onclick="machinePairForm()">Telemetry device</button><button class="border" onclick="plantTargetForm()">Set capacity</button><button class="border" onclick="dailyReportView()">Daily reports</button>' : ""}</div></div>
    <section class="list"><h2>Live plant status</h2><div id="machineStatus"></div></section>
    <section class="list"><div class="tools"><label>Period<select onchange="productionPeriod=+this.value;paintProduction()">${[1,7,30,90,365].map(n=>opt(n,n+" days",n===productionPeriod)).join("")}</select></label>
    <label>Plant<select onchange="productionPlant=this.value;paintProduction()">${opt("","All plants")+productionPlants.map(p=>opt(p,p,p===productionPlant)).join("")}</select></label>
    <label>Shift<select onchange="productionShift=+this.value;paintProduction()">${opt(0,"All shifts")+[1,2,3].map(n=>opt(n,n,n===productionShift)).join("")}</select></label>
    <button class="border" onclick="exportProduction()">Export CSV</button></div>
    ${productionCards(rows)}
    <div class="scroll"><table><thead><tr><th>Day</th><th>Plant</th><th>Shift</th><th>Input kg</th><th>Outputs kg</th><th>Loss kg</th><th>Operating min</th><th>Downtime min</th><th>Revision</th><th>Operator</th></tr></thead>
    <tbody>${rows.map(r=>`<tr><td>${esc(r.day)}</td><td>${esc(r.plant)}</td><td>${r.shift}</td><td>${r.input_kg}</td><td>${r.outputs.join(" / ")}</td><td>${r.loss_kg}</td><td>${r.operating_minutes}</td><td>${sum(r.downtime,x=>x.minutes)}</td><td>${r.revision}</td><td>${esc(r.operator)}</td></tr>`).join("") || '<tr><td colspan="10">No shift reports for this period.</td></tr>'}</tbody></table></div></section>
    <section class="list"><h2>Plant performance against capacity</h2><div class="scroll"><table><thead><tr><th>Plant</th><th>Actual throughput</th><th>Nominal capacity</th><th>Capacity achieved</th><th>Recovery</th></tr></thead><tbody>${comparison}</tbody></table></div></section>`;
  startMachineStatus();
}
function productionForm() {
  const numeric=(name,label,max,value=0)=>`<label>${label}<input name="${name}" type="number" min="0" max="${max}" step="1" value="${value}" required></label>`;
  show("Record production shift",
    `<div class="bookgrid"><label>Day<input name="day" type="date" required value="${productionDate()}"></label>
    <label>Plant<select name="plant">${productionPlants.map(p=>opt(p,p)).join("")}</select></label>
    <label>Shift<select name="shift">${opt(1,"06–14")+opt(2,"14–22")+opt(3,"22–06")}</select></label>
    ${numeric("input_kg","Input kg",100000000)}
    ${materials.map((m,i)=>numeric("out"+i,m+" kg",100000000)).join("")}
    ${numeric("loss_kg","Process loss kg",100000000)}
    ${numeric("baled_kg","Baled output kg",100000000)}
    ${numeric("operating_minutes","Operating minutes",480)}
    </div><h3>Downtime by cause</h3><div class="bookgrid">${productionCauses.map((c,i)=>numeric("stop"+i,c+" minutes",480)).join("")}</div>
    <label>Correction reason<input name="reason" maxlength="180" placeholder="Required for revisions"></label>
    <p>Output plus process loss must equal input. Shift 3 is assigned to its starting date.</p>`,
    "Save report", productionPayload);
  offlineButton(productionPayload);
}
function productionPayload(v) {
  return {action:"production_save",day:v.day,plant:v.plant,shift:+v.shift,
      input_kg:+v.input_kg,outputs:materials.map((_,i)=>+v["out"+i]),loss_kg:+v.loss_kg,
      baled_kg:+v.baled_kg,operating_minutes:+v.operating_minutes,reason:v.reason,
      downtime:productionCauses.map((cause,i)=>({cause,minutes:+v["stop"+i]})).filter(x=>x.minutes>0)};
}
function plantTargetForm() {
  show("Plant nominal capacity",`<label>Plant<select name="plant">${productionPlants.map(p=>opt(p,p)).join("")}</select></label>
    <label>Capacity kg per hour<input name="nominal_kg_hour" type="number" min="1" max="10000000" required></label>`,
    "Save target",v=>({action:"production_target",plant:v.plant,nominal_kg_hour:v.nominal_kg_hour}));
}
function exportProduction() {
  saveCSV([["Day","Plant","Shift","Input kg",...materials,"Loss kg","Baled kg","Operating minutes","Downtime minutes","Revision"],
    ...selectedProduction().map(r=>[r.day,r.plant,r.shift,r.input_kg,...r.outputs,r.loss_kg,r.baled_kg,r.operating_minutes,sum(r.downtime,d=>d.minutes),r.revision])],"Plant production");
}
let dailyReports=[];
async function dailyReportView() {
  const r=await fetch("/api?branch="+branch+"&daily=true",{cache:"no-store"});
  if(!r.ok) return notice("Daily reports unavailable");
  dailyReports=await r.json();
  show("Scheduled daily reports",dailyReports.length ?
    `<label>Report day<select onchange="paintDailyReport(+this.value)">${dailyReports.map((d,i)=>opt(i,d.day)).join("")}</select></label>
    <div id="dailyReportBody"></div>` : "<p>No scheduled report generated yet.</p>");
  if(dailyReports.length) paintDailyReport(0);
}
function paintDailyReport(index) {
  const d=dailyReports[index], r=d.report;
  $("dailyReportBody").innerHTML=`<p>${esc(r.narrative||"")}</p><p>Generated ${esc(new Date(d.generated).toLocaleString("ro-RO",{timeZone:"Europe/Bucharest"}))}</p>
    ${productionCards(r.production)}
    <p>Gate received · ${r.gate_received_kg} kg</p><p>Dispatched · ${r.dispatched_kg} kg</p>
    <p>Attendance entries · ${r.attendance_entries}</p><p>Routes completed · ${r.routes_completed}</p>
    <p>Maintenance completed · ${r.maintenance_completed}</p>
    <button type="button" class="border" onclick="exportDailyReport(${index})">Export CSV</button>`;
}
function exportDailyReport(index) {
  const d=dailyReports[index], r=d.report;
  saveCSV([["Day","Gate received kg","Dispatched kg","Attendance entries","Routes completed","Maintenance completed"],
    [d.day,r.gate_received_kg,r.dispatched_kg,r.attendance_entries,r.routes_completed,r.maintenance_completed],
    [],["Plant","Shift","Input kg","Outputs kg","Loss kg","Operating minutes"],
    ...r.production.map(p=>[p.plant,p.shift,p.input_kg,p.outputs.join("/"),p.loss_kg,p.operating_minutes])],"Daily "+d.day);
}

let machineTimer;
function paintMachineStatus() {
  const el=$("machineStatus");
  if(!el || !productionData) return;
  const data=productionData.telemetry||[];
  el.innerHTML=data.map(m=>`<p><strong>${esc(m.plant)}</strong> · ${!m.enabled ? "Disabled" : !m.fresh ? "Offline / stale" : esc(m.status)}
    · ${m.power_kw==null ? "—" : m.power_kw+" kW"} · ${esc(m.cause||"No cause recorded")}
    · ${esc(m.alarms||"No alarms reported")} · ${m.measured ? esc(new Date(m.measured).toLocaleString("ro-RO",{timeZone:"Europe/Bucharest"})) : "No readings"}</p>`).join("") || "<p>No plant devices paired.</p>";
}
async function refreshMachineStatus() {
  if(page!==20 || !$("machineStatus")) {clearInterval(machineTimer);return;}
  const scope=branch;
  try {
    const d=await fetchProduction(true);
    if(page===20 && branch===scope && $("machineStatus")) {
      productionData.telemetry=d.telemetry;
      paintMachineStatus();
    }
  } catch { if($("machineStatus")) $("machineStatus").innerHTML="<p>Telemetry check failed.</p>"; }
}
function startMachineStatus() {
  clearInterval(machineTimer);
  paintMachineStatus();
  machineTimer=setInterval(refreshMachineStatus,15000);
}
function machinePairForm() {
  const key=Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,"0")).join("");
  show("Production telemetry device",`<p>Copy the key to the plant gateway before saving. Pairing replaces the previous key for that plant.</p>
    <label>Plant<select name="plant">${productionPlants.map(p=>opt(p,p)).join("")}</select></label>
    <label>Device key<input readonly value="${key}"></label>
    <label>Action<select name="mode">${opt("pair","Pair / rotate key")}${opt("revoke","Disable device")}</select></label>`,
    "Save device",v=>({action:v.mode==="revoke" ? "machine_revoke" : "machine_pair",plant:v.plant,key}));
}
