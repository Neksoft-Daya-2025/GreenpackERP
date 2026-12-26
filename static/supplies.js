let supplyData;
const supplyCategories=["Spare parts","Lubricants","Baling supplies","PPE","Other"];
async function suppliesView() {
  const scope=branch;
  $("main").innerHTML="<p>Loading supplies…</p>";
  try {
    const r=await fetch("/api?branch="+scope+"&supplies=true",{cache:"no-store"});
    if(!r.ok) throw Error();
    const d=await r.json();
    if(page!==21 || branch!==scope) return;
    supplyData=d;
    paintSupplies();
  } catch { if(page===21) $("main").innerHTML="<p>Could not load supplies.</p>"; }
}
function paintSupplies() {
  const d=supplyData;
  $("main").innerHTML=`<div class="heading"><div><h1>Supplies warehouse</h1><p>Spare parts, consumables and PPE</p></div>
    <div class="controls"><button class="border" onclick="supplyItemForm()">Add item</button>
    <button class="primary" onclick="supplyMoveForm()">Record movement</button></div></div>
    <section class="list"><h2>Stock catalogue</h2><div class="scroll"><table><thead><tr><th>Code</th><th>Item</th><th>Category</th><th>Balance</th><th>Minimum</th><th>Status</th></tr></thead>
    <tbody>${d.items.map(i=>`<tr><td>${esc(i.code)}</td><td>${esc(i.name)}</td><td>${esc(i.category)}</td><td>${i.balance/1000} ${esc(i.unit)}</td>
    <td>${i.minimum_milli/1000}</td><td>${i.balance<=i.minimum_milli ? "Reorder suggested" : "Available"}</td></tr>`).join("") || '<tr><td colspan="6">Add an item to begin.</td></tr>'}</tbody></table></div></section>
    <section class="list"><h2>Recent movements</h2><div class="scroll"><table><thead><tr><th>Date</th><th>Item</th><th>Type</th><th>Quantity</th><th>Employee</th><th>Renewal</th><th>Reference</th></tr></thead>
    <tbody>${d.movements.map(m=>`<tr><td>${esc(new Date(m.created).toLocaleDateString("ro-RO",{timeZone:"Europe/Bucharest"}))}</td><td>${esc(m.code)}</td><td>${esc(m.kind)}</td>
    <td>${m.quantity_milli/1000} ${esc(m.unit)}</td><td>${esc(m.employee_name||"—")}</td><td>${esc(m.renewal||"—")}</td><td>${esc(m.reference)}</td></tr>`).join("")}</tbody></table></div></section>
    <section class="list"><div class="heading"><h2>Monthly consumption</h2><button class="border" onclick="exportSupplies()">Export CSV</button></div>
    <div class="scroll"><table><thead><tr><th>Month</th><th>Item</th><th>Quantity issued</th><th>Cost RON</th><th>RON / tonne processed</th></tr></thead><tbody>
    ${d.monthly.map(m=>`<tr><td>${esc(m.month)}</td><td>${esc(m.code)}</td><td>${m.quantity_milli/1000} ${esc(m.unit)}</td><td>${(m.cost_cents/100).toFixed(2)}</td><td>${supplyCostPerTonne(m,d)}</td></tr>`).join("")}</tbody></table></div></section>`;
}
function supplyItemForm() {
  show("Add supply item",`<label>Code<input name="code" required maxlength="180"></label>
    <label>Name<input name="name" required maxlength="180"></label>
    <label>Category<select name="category">${supplyCategories.map(x=>opt(x,x)).join("")}</select></label>
    <label>Unit<select name="unit">${["pcs","kg","litres","metres"].map(x=>opt(x,x)).join("")}</select></label>
    <label>Minimum quantity<input name="minimum" type="number" min="0" max="1000000" step="0.001" required value="0"></label>`,
    "Save item",v=>({action:"supply_item",code:v.code,name:v.name,category:v.category,unit:v.unit,minimum_milli:Math.round(v.minimum*1000)}));
}
function supplyMoveForm() {
  if(!supplyData.items.length) return notice("Add a supply item first");
  show("Record supply movement",`<label>Item<select name="item">${supplyData.items.map(i=>opt(i.id,i.code+" · "+i.name)).join("")}</select></label>
    <label>Movement<select name="kind">${["Receipt","Issue","Return"].map(x=>opt(x,x)).join("")}</select></label>
    <label>Quantity<input name="quantity" type="number" min="0.001" max="1000000" step="0.001" required></label>
    <label>Unit cost RON<input name="cost" type="number" min="0" max="10000000" step="0.01" required></label>
    <label>Employee for PPE<select name="employee">${opt("","None")+(supplyData.employees||[]).map(e=>opt(e.id,e.name)).join("")}</select></label>
    <label>Renewal date<input name="renewal" type="date"></label>
    <label>Reference / reason<input name="reference" required maxlength="180"></label>`,
    "Save movement",v=>({action:"supply_move",item:+v.item,kind:v.kind,quantity_milli:Math.round(v.quantity*1000),
      unit_cost_cents:Math.round(v.cost*100),employee:v.employee ? +v.employee : null,renewal:v.renewal,reference:v.reference}));
}
function supplyCostPerTonne(m,d) {
  const kg=d.production_monthly[m.month]?.input_kg||0;
  return kg ? (m.cost_cents*10/kg).toFixed(2) : "�";
}
function exportSupplies() {
  saveCSV([["Month","Code","Item","Quantity","Unit","Cost RON","RON per tonne processed"],...supplyData.monthly.map(m=>
    [m.month,m.code,m.name,m.quantity_milli/1000,m.unit,m.cost_cents/100,supplyCostPerTonne(m,supplyData)])],"Supply consumption");
}
