let maintenanceData, maintenancePhoto="";
const maintenanceKinds=["Sorting plant","Optical sorter","Baler","Conveyor","Mobile equipment","Weighbridge"];
async function maintenanceView() {
  const scope=branch;
  $("main").innerHTML="<p>Loading maintenance…</p>";
  try {
    const r=await fetch("/api?branch="+scope+"&maintenance=true",{cache:"no-store"});
    if(!r.ok) throw Error();
    const d=await r.json();
    if(page!==24 || branch!==scope) return;
    maintenanceData=d; paintMaintenance();
  } catch { if(page===24) $("main").innerHTML="<p>Maintenance unavailable.</p>"; }
}
function paintMaintenance() {
  const d=maintenanceData, today=operatingToday();
  const rows=d.equipment.map(e=>{
    const completed=d.orders.filter(o=>o.equipment===e.id && o.check);
    const latest=completed.sort((a,b)=>b.check.id-a.check.id)[0]?.check;
    const lastDay=latest?.day||e.commissioned;
    const next=new Date(lastDay+"T12:00:00Z");next.setUTCDate(next.getUTCDate()+e.interval_days);
    const due=next.toISOString().slice(0,10);
    const meter=e.meter_minutes;
    const nextMeter=(latest?.operating_minutes??e.initial_minutes)+e.interval_hours*60;
    return `<tr><td>${esc(e.code)}</td><td>${esc(e.name)}</td><td>${esc(e.kind)}</td><td>${(meter/60).toFixed(1)}</td>
      <td>${due}</td><td>${(nextMeter/60).toFixed(1)}</td><td>${due<=today || meter>=nextMeter ? "Maintenance due" : "Within interval"}</td></tr>`;
  }).join("");
  $("main").innerHTML=`<div class="heading"><div><h1>Plant maintenance</h1><p>Equipment, work orders and inspections</p></div>
    <div class="controls"><button class="border" onclick="offlineQueue()">Offline queue</button><button class="border" onclick="maintenanceEquipmentForm()">Add equipment</button>
    <button class="border" onclick="maintenanceMeterForm()">Record meter</button><button class="primary" onclick="maintenanceOpenForm()">Open work order</button></div></div>
    <section class="list"><h2>Equipment register</h2><div class="scroll"><table><thead><tr><th>Code</th><th>Equipment</th><th>Type</th><th>Last meter h</th><th>Next date</th><th>Next meter h</th><th>Status</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="7">No equipment registered.</td></tr>'}</tbody></table></div></section>
    <section class="list"><h2>Work orders</h2><div class="scroll"><table><thead><tr><th>Order</th><th>Equipment</th><th>Type</th><th>Description</th><th>Status</th><th>Action</th></tr></thead>
    <tbody>${d.orders.map(o=>`<tr><td>MO-${o.id}</td><td>${esc(d.equipment.find(e=>e.id===o.equipment)?.code||"")}</td>
      <td>${esc(o.kind)}</td><td>${esc(o.description)}</td><td>${o.check ? "Completed" : "Open"}</td>
      <td>${o.check ? `<button class="border" onclick="maintenancePhotoView(${o.check.id})">View inspection</button>` :
      `<button class="border" onclick="maintenanceCompleteForm(${o.id})">Complete</button>`}</td></tr>`).join("")}</tbody></table></div></section>
    <p>Hour-based due dates use the last recorded meter. Record a new reading during each inspection.</p>`;
}
function maintenanceEquipmentForm() {
  show("Register equipment",`<label>Code<input name="code" required maxlength="180"></label>
    <label>Name<input name="name" required maxlength="180"></label>
    <label>Type<select name="kind">${maintenanceKinds.map(k=>opt(k,k)).join("")}</select></label>
    <label>Interval days<input name="days" type="number" min="1" max="3650" required></label>
    <label>Interval hours<input name="hours" type="number" min="1" max="1000000" required></label>
    <label>Current meter hours<input name="meter" type="number" min="0" max="16000000" required></label>
    <label>Commissioned<input name="day" type="date" required value="${operatingToday()}"></label>`,
    "Save equipment",v=>({action:"maintenance_equipment",code:v.code,name:v.name,kind:v.kind,interval_days:v.days,
      interval_hours:v.hours,initial_minutes:v.meter*60,commissioned:v.day}));
}
function maintenanceOpenForm() {
  if(!maintenanceData.equipment.length) return notice("Register equipment first");
  show("Open work order",`<label>Equipment<select name="equipment">${maintenanceData.equipment.map(e=>opt(e.id,e.code+" · "+e.name)).join("")}</select></label>
    <label>Type<select name="kind">${["Preventive","Reactive"].map(k=>opt(k,k)).join("")}</select></label>
    <label>Description<input name="description" required maxlength="180"></label>`,
    "Open order",v=>({action:"maintenance_open",equipment:+v.equipment,kind:v.kind,description:v.description}));
}
function maintenanceCompleteForm(id) {
  const o=maintenanceData.orders.find(x=>x.id===id), e=maintenanceData.equipment.find(x=>x.id===o.equipment);
  maintenancePhoto="";
  show("Complete maintenance inspection",`<p>${esc(e.code)} · ${esc(e.name)}</p>
    ${maintenanceData.templates[e.kind].map((c,i)=>`<label>${esc(c)}<select name="check${i}" required>${opt("","Select result")+["Pass","Fail","N/A"].map(x=>opt(x,x)).join("")}</select></label>`).join("")}
    <label>Meter hours<input type="number" name="meter" min="0" max="16000000" step="1" required></label>
    <label>Downtime minutes<input type="number" name="downtime" min="0" max="525600" required></label>
    <label>Supply issue<select name="supply">${opt("","None")+maintenanceData.issues.map(m=>opt(m.id,"Issue "+m.id+" · "+m.code)).join("")}</select></label>
    <label>Inspection photo (JPEG, max 2 MB)<input type="file" accept="image/jpeg" required onchange="maintenanceReadPhoto(this)"></label>
    <label>Notes<input name="notes" maxlength="180" required></label>`,
    "Complete order",build);
  function build(v) {
    if(!maintenancePhoto) throw Error("Wait for a valid JPEG photo");
    return {action:"maintenance_complete",order:id,operating_minutes:v.meter*60,downtime_minutes:v.downtime,
      checks:maintenanceData.templates[e.kind].map((_,i)=>v["check"+i]),notes:v.notes,
      supply:v.supply ? +v.supply : null,photo:maintenancePhoto};
  }
  offlineButton(build);
}
async function maintenanceReadPhoto(input) {
  maintenancePhoto="";
  const f=input.files[0];
  if(!f || f.size>2000000 || f.type!=="image/jpeg") {input.value="";notice("Choose a JPEG under 2 MB");return;}
  const reader=new FileReader();
  reader.onload=()=>{maintenancePhoto=String(reader.result).split(",")[1]||"";};
  reader.onerror=()=>notice("Could not read photo");
  reader.readAsDataURL(f);
}
async function maintenancePhotoView(id) {
  try {
    const r=await fetch("/api?branch="+branch+"&maintenance=true&photo="+id,{cache:"no-store"});
    if(!r.ok) throw Error();
    const d=await r.json(), check=maintenanceData.orders.find(o=>o.check?.id===id)?.check;
    show("Inspection record",`<p>${esc(check?.notes||"")}</p>
      ${(check?.checks||[]).map(c=>`<p>${esc(c.item)} · ${esc(c.result)}</p>`).join("")}
      <img alt="Inspection photo" style="max-width:100%" src="data:image/jpeg;base64,${d.photo}">`);
  } catch {notice("Inspection photo unavailable");}
}

function maintenanceMeterForm() {
  if(!maintenanceData.equipment.length) return notice("Register equipment first");
  show("Record equipment meter",`<label>Equipment<select name="equipment">${maintenanceData.equipment.map(e=>opt(e.id,e.code)).join("")}</select></label>
    <label>Meter hours<input name="hours" type="number" min="0" max="16000000" required></label>`,
    "Save reading",v=>({action:"maintenance_meter",equipment:+v.equipment,minutes:v.hours*60}));
}
