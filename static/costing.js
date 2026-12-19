let costingRows = [];
function costRow() {
  const root = document.getElementById("costLines");
  const row = document.createElement("div");
  row.className = "bookline";
  row.innerHTML = `<div class="bookgrid">
  <label>Employee rate<select name="staffRate" onchange="useCostRate(this)"><option value="">Manual</option>${(session.costings.rates || []).map(r=>`<option value="${r.id}">${esc(r.name)} � ${esc(r.basis)} � ${esc(r.currency)} ${(r.rate/100).toFixed(2)}</option>`).join("")}</select></label>
  <label>Category<select name="category">${["Purchase","Sorting","Packing","Labour","Transport","Energy","Overhead","Other"].map(x=>`<option>${x}</option>`).join("")}</select></label>
  <label>Expense / employee<input name="label" required maxlength="120"></label>
  <label>Basis<select name="mode"><option>Fixed</option><option>Hourly</option><option>Monthly</option></select></label>
  <label>Amount / rate<input name="rate" type="number" min="0" step=".01" required></label>
  <label>Hours worked<input name="hours" type="number" min="0" step=".01" value="1"></label>
  <label>Monthly working hours<input name="month" type="number" min=".01" step=".01" value="160"></label>
  <button type="button" class="border" onclick="this.closest('.bookline').remove();costPreview()">Remove</button>
  </div>`;
  root.append(row);
  costPreview();
}
function costQuote() {
  const row = document.createElement("div");
  row.className = "bookline";
  row.innerHTML = `<div class="bookgrid"><label>Market source<input name="source" required maxlength="120"></label>
  <label>Quote date<input type="date" name="date" required value="${dateKey()}"></label>
  <label>Price per unit<input type="number" name="price" min=".01" step=".01" required></label>
  <button type="button" class="border" onclick="this.closest('.bookline').remove();costPreview()">Remove</button></div>`;
  document.getElementById("costQuotes").append(row);
}
function costPayload() {
  const f = document.getElementById("costForm");
  const cents = n => Math.round(Number(n || 0)*100);
  return {
    action:"costing_save",name:f.elements.name.value,currency:f.elements.currency.value,
    quantity:Math.round(Number(f.elements.quantity.value)*1000),
    margin:Math.round(Number(f.elements.margin.value)*100),
    lines:[...f.querySelectorAll("#costLines .bookline")].map(r=>({
      category:r.querySelector('[name=category]').value,label:r.querySelector('[name=label]').value,
      mode:r.querySelector('[name=mode]').value,rate:cents(r.querySelector('[name=rate]').value),
      minutes:Math.round(Number(r.querySelector('[name=hours]').value)*60),
      month_minutes:Math.round(Number(r.querySelector('[name=month]').value)*60)
    })),
    quotes:[...f.querySelectorAll("#costQuotes .bookline")].map(r=>({
      source:r.querySelector('[name=source]').value,date:r.querySelector('[name=date]').value,
      price:cents(r.querySelector('[name=price]').value)
    }))
  };
}
function costPreview() {
  const out = document.getElementById("costPreview");
  if (!out) return;
  const p = costPayload();
  const amounts = p.lines.map(l=>l.mode==="Hourly" ? Math.round(l.rate*l.minutes/60) :
    l.mode==="Monthly" ? Math.round(l.rate*l.minutes/Math.max(1,l.month_minutes)) : l.rate);
  const total=amounts.reduce((a,b)=>a+b,0), qty=p.quantity/1000;
  const unit=qty>0 ? total/qty : 0;
  const price=qty>0 && p.margin<10000 ? Math.ceil(unit*10000/(10000-p.margin)) : 0;
  const money=n=>p.currency+" "+(n/100).toLocaleString("ro-RO",{minimumFractionDigits:2,maximumFractionDigits:2});
  const quotes=p.quotes.map(q=>q.price).filter(n=>n>0);
  const avg=quotes.length ? quotes.reduce((a,b)=>a+b,0)/quotes.length : 0;
  out.innerHTML=`<div class="biGrid">
    <section class="biCard"><p>Total cost</p><strong>${money(total)}</strong></section>
    <section class="biCard"><p>Cost per unit</p><strong>${money(unit)}</strong></section>
    <section class="biCard"><p>Suggested selling price / unit</p><strong>${money(price)}</strong></section>
    <section class="biCard"><p>Estimated batch profit</p><strong>${money(price*qty-total)}</strong></section></div>
    <p>${quotes.length ? "Market quote average · "+money(avg)+" · "+(price>avg?"Suggested price exceeds quote average. Review costs or margin.":"Suggested price is within the quote average.") : "Add dated market quotes to compare the suggested price."}</p>
    ${p.lines.map((l,i)=>`<p>${esc(l.category)} · ${esc(l.label || "Expense")} · ${money(amounts[i])}</p>`).join("")}`;
}
async function saveCosting(event) {
  event.preventDefault();
  try { await sync(costPayload()); notice("Costing saved"); }
  catch(e) { notice(e.message); }
}
function costingView() {
  const saved=session.costings?.batches || [];
  $("main").innerHTML=`<div class="heading"><div><h1>Costing & pricing</h1><p>Calculate full batch costs, labour allocation and target selling prices.</p></div></div>
  <section class="list"><form id="costForm" onsubmit="saveCosting(event)" oninput="costPreview()" onchange="costPreview()">
  <div class="bookgrid"><label>Product / batch<input name="name" required maxlength="120"></label>
  <label>Currency<select name="currency"><option>RON</option><option>EUR</option></select></label>
  <label>Saleable quantity<input name="quantity" type="number" min=".001" step=".001" value="1" required></label>
  <label>Target profit margin %<input name="margin" type="number" min="0" max="99.99" step=".01" value="20" required></label></div>
  <h2>Expenses and employee costs</h2><p>Fixed costs apply to the batch. Hourly uses rate × hours. Monthly allocates salary by hours worked / monthly working hours.</p>
  <div id="costLines"></div><button type="button" class="border" onclick="costRow()">Add expense</button>
  <h2>Market comparison</h2><p>Enter comparable dated prices per unit in the selected currency.</p>
  <div id="costQuotes"></div><button type="button" class="border" onclick="costQuote()">Add market quote</button>
  <h2>Price calculation</h2><div id="costPreview"></div><button class="primary" type="submit">Save costing</button></form></section>
  <section class="list"><h2>Employee costing rates</h2><p>Maintain effective hourly or monthly rates for labour allocation.</p>
  <form onsubmit="saveCostRate(event)"><div class="bookgrid">
  <label>Employee<select required name="employee">${(session.attendance.people || []).map(e=>`<option value="${e.id}">${esc(e.name)}</option>`).join("")}</select></label>
  <label>Basis<select name="basis"><option>Hourly</option><option>Monthly</option></select></label>
  <label>Currency<select name="currency"><option>RON</option><option>EUR</option></select></label>
  <label>Rate<input name="rate" type="number" min=".01" step=".01" required></label>
  <label>Monthly working hours<input name="hours" type="number" min=".01" step=".01" value="160" required></label>
  <label>Effective date<input name="effective" type="date" value="${dateKey()}" required></label>
  <button class="border" type="submit">Save employee rate</button></div></form>
  ${(session.costings.rates || []).map(r=>`<p>${esc(r.name)} � ${esc(r.basis)} � ${esc(r.currency)} ${(r.rate/100).toFixed(2)} � ${esc(r.effective)}</p>`).join("")}</section>
  <section class="list"><h2>Saved costings</h2>${saved.map(c=>`<details><summary>${esc(c.name)} · ${esc(c.currency)} ${(c.unit_price/100).toFixed(2)} / unit</summary>
  <p>Total ${(c.total/100).toFixed(2)} · Quantity ${c.quantity/1000} · Margin ${c.margin/100}%</p>
  ${c.lines.map(l=>`<p>${esc(l.category)} · ${esc(l.label)} · ${(l.cost/100).toFixed(2)}</p>`).join("")}
  ${c.quotes.map(q=>`<p>${esc(q.source)} · ${esc(q.date)} · ${(q.price/100).toFixed(2)}</p>`).join("")}</details>`).join("") || "<p>No saved costings.</p>"}</section>`;
  costRow();
}

function useCostRate(select) {
  const r=(session.costings.rates || []).find(x=>x.id===+select.value);
  if (!r) return;
  const f=document.getElementById("costForm");
  if (f.elements.currency.value!==r.currency) {
    notice("Select the matching currency first");
    select.value="";
    return;
  }
  const row=select.closest(".bookline");
  row.querySelector('[name=category]').value="Labour";
  row.querySelector('[name=label]').value=r.name;
  row.querySelector('[name=mode]').value=r.basis;
  row.querySelector('[name=rate]').value=(r.rate/100).toFixed(2);
  row.querySelector('[name=month]').value=r.month_minutes/60;
  costPreview();
}
async function saveCostRate(event) {
  event.preventDefault();
  const f=event.target.elements;
  try {
    await sync({action:"costing_rate",employee:+f.employee.value,basis:f.basis.value,currency:f.currency.value,
      rate:Math.round(+f.rate.value*100),month_minutes:Math.round(+f.hours.value*60),effective:f.effective.value});
    notice("Employee rate saved");
  } catch(e) { notice(e.message); }
}
