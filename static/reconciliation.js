let reconciliationData;
async function reconciliationView() {
  const scope=branch;
  $("main").innerHTML="<p>Loading reconciliation…</p>";
  try {
    const r=await fetch("/api?branch="+scope+"&reconciliation=true",{cache:"no-store"});
    if(!r.ok) throw Error();
    const data=await r.json();
    if(page!==22 || branch!==scope) return;
    reconciliationData=data;
    paintReconciliation();
  } catch { if(page===22) $("main").innerHTML="<p>Could not load reconciliation.</p>"; }
}
function paintReconciliation() {
  const rows=reconciliationData.rows;
  const groups=new Map();
  for(const r of rows) {
    const key=JSON.stringify([r.order_no,r.order_line,r.direction]);
    if(!groups.has(key)) groups.set(key,{...r,net_kg:0,deduction_kg:0,values:{},ids:[]});
    const g=groups.get(key);
    g.net_kg+=r.net_kg; g.deduction_kg+=r.deduction_kg; g.ids.push(r.external_id);
    g.values[r.currency]=(g.values[r.currency]||0)+r.value_cents;
  }
  $("main").innerHTML=`<div class="heading"><div><h1>Dynamics reconciliation</h1><p>Imported order totals compared with linked Greenpack records</p></div>
    <button class="primary" onclick="dynamicsImportForm()">Import CSV</button></div>
    <section class="list"><div class="tools"><label>Weight tolerance (kg)<input id="reconTolerance" type="number" min="0" value="0" oninput="paintReconRows()"></label>
    <label>Deduction alert (%)<input id="deductionLimit" type="number" min="0" max="100" value="5" oninput="paintReconRows()"></label>
    <button class="border" onclick="exportRecon()">Export source rows</button></div>
    <div class="scroll"><table><thead><tr><th>Order</th><th>Line</th><th>Direction</th><th>Dynamics kg</th><th>Greenpack kg</th><th>Difference</th><th>Deduction kg</th><th>Value</th><th>Status</th></tr></thead>
    <tbody id="reconRows"></tbody></table></div></section>
    <p>Link local records in Order references first. Imports retain revisions and ignore unchanged rows. Values are reported in their original currency.</p>`;
  window.reconGroups=[...groups.values()];
  paintReconRows();
}
function paintReconRows() {
  const tolerance=Math.max(0,Number($("reconTolerance").value)||0);
  $("reconRows").innerHTML=window.reconGroups.map(g=>{
    const diff=g.local_kg==null ? null : g.net_kg-g.local_kg;
    const limit=Math.max(0,Math.min(100,Number($("deductionLimit").value)||0));
    const deductionAlert=g.net_kg>0 && g.deduction_kg*100/g.net_kg>limit;
    const status=(diff===null ? "Unlinked" : Math.abs(diff)>tolerance ? "Review" : "Within tolerance")+(deductionAlert ? " · High deduction" : "");
    return `<tr><td>${esc(g.order_no)}</td><td>${esc(g.order_line||"—")}</td><td>${esc(g.direction)}</td><td>${g.net_kg}</td>
      <td>${g.local_kg??"—"}</td><td>${diff??"—"}</td><td>${g.deduction_kg}</td>
      <td>${Object.entries(g.values).map(([c,n])=>esc(c)+" "+(n/100).toFixed(2)).join(" · ")}</td><td>${status}</td></tr>`;
  }).join("") || '<tr><td colspan="9">No imports yet.</td></tr>';
}
function parseDynamicsCSV(text) {
  const records=[]; let row=[],cell="",quoted=false;
  text=text.replace(/^\uFEFF/,"");
  for(let i=0;i<text.length;i++) {
    const c=text[i];
    if(c==='"') {
      if(quoted && text[i+1]==='"') {cell+='"';i++;}
      else quoted=!quoted;
    } else if(c==="," && !quoted) {row.push(cell.trim());cell="";}
    else if((c==="\n" || c==="\r") && !quoted) {
      if(c==="\r" && text[i+1]==="\n") i++;
      row.push(cell.trim()); if(row.some(Boolean)) records.push(row); row=[];cell="";
    } else cell+=c;
  }
  if(quoted) throw Error("Unclosed CSV quote");
  row.push(cell.trim());if(row.some(Boolean)) records.push(row);
  const header=records.shift()||[];
  const required=["external_id","order_no","order_line","direction","net_kg","deduction_kg","value_cents","currency"];
  if(required.some(k=>!header.includes(k)) || new Set(header).size!==header.length) throw Error("Use the template column names");
  return records.map(r=>{
    if(r.length!==header.length) throw Error("CSV column count mismatch");
    const o=Object.fromEntries(header.map((h,i)=>[h,r[i]]));
    for(const k of ["net_kg","deduction_kg","value_cents"]) {
      if(!/^\d+$/.test(o[k])) throw Error("Use whole numbers for kg and cents");
      o[k]=Number(o[k]);
    }
    return o;
  });
}
function dynamicsImportForm() {
  show("Import Dynamics CSV",`<p>Use comma-separated columns shown below. Amounts are in cents and weights in kg. Existing external IDs create revisions when changed.</p>
    <button type="button" class="border" onclick="dynamicsTemplate()">Download template</button>
    <label>CSV file<input type="file" accept=".csv,text/csv" onchange="readDynamicsFile(this)"></label>
    <label>CSV data<textarea name="csv" required rows="8" placeholder="external_id,order_no,order_line,direction,net_kg,deduction_kg,value_cents,currency"></textarea></label>`,
    "Import",v=>({action:"dynamics_import",rows:parseDynamicsCSV(v.csv)}));
}
async function readDynamicsFile(input) {
  if(!input.files[0]) return;
  if(input.files[0].size>1000000) {notice("CSV must be under 1 MB");return;}
  input.form.elements.csv.value=await input.files[0].text();
}
function dynamicsTemplate() {
  saveCSV([["external_id","order_no","order_line","direction","net_kg","deduction_kg","value_cents","currency"],
    ["EXAMPLE-1","PO-001","1","Inbound",1000,0,12000,"RON"]],"Dynamics template");
}
function exportRecon() {
  saveCSV([["External ID","Order","Line","Direction","Net kg","Deduction kg","Value cents","Currency","Local kg","Difference kg","Revision"],
    ...reconciliationData.rows.map(r=>[r.external_id,r.order_no,r.order_line,r.direction,r.net_kg,r.deduction_kg,r.value_cents,r.currency,r.local_kg,r.difference_kg,r.revision])],"Dynamics reconciliation");
}
