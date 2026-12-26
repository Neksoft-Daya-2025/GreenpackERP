let operatingData, operatingStart="", operatingEnd="";
const operatingCategories=["Material purchases","Collection fees","Material sales","Labour","Transport","Energy","Maintenance","Overheads"];
function operatingToday() {
  const p=Object.fromEntries(new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Bucharest",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date()).map(x=>[x.type,x.value]));
  return p.year+"-"+p.month+"-"+p.day;
}
async function operatingView() {
  const scope=branch;
  $("main").innerHTML="<p>Loading operating P&L…</p>";
  try {
    const r=await fetch("/api?branch="+scope+"&operating=true",{cache:"no-store"});
    if(!r.ok) throw Error();
    const d=await r.json();
    if(page!==23 || branch!==scope) return;
    operatingData=d;
    if(!operatingStart) {operatingEnd=operatingToday();operatingStart=operatingEnd.slice(0,7)+"-01";}
    paintOperating();
  } catch { if(page===23) $("main").innerHTML="<p>Could not load operating P&L.</p>"; }
}
function operatingTotals() {
  const within=x=>x.day>=operatingStart && x.day<=operatingEnd;
  const entries=operatingData.entries.filter(within);
  const budgets=new Map();
  for(const e of operatingData.entries) if(e.kind.startsWith("Budget")) {
    const key=[e.day,e.kind,e.category].join("/");
    if(!budgets.has(key) || budgets.get(key).id<e.id) budgets.set(key,e);
  }
  const total=(a,f)=>a.reduce((n,x)=>n+f(x),0);
  const revenue=total(entries.filter(e=>e.kind==="Revenue"),e=>e.cents);
  const expense=total(entries.filter(e=>e.kind==="Expense"),e=>e.cents);
  const supplies=total(operatingData.supplies.filter(within),e=>e.cents);
  const kg=total(operatingData.production.filter(within),e=>e.input_kg);
  const lines=operatingCategories.map(category=>({
    category,revenue:total(entries.filter(e=>e.category===category && e.kind==="Revenue"),e=>e.cents),
    expense:total(entries.filter(e=>e.category===category && e.kind==="Expense"),e=>e.cents)
  }));
  lines.push({category:"Supplies issued, net of returns",revenue:0,expense:supplies});
  // Allocate monthly budgets by calendar days for partial periods.
  const allocated=[...budgets.values()].map(e=>{
    const start=e.day, d=new Date(start+"T12:00:00Z");
    const monthDays=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();
    let count=0;
    for(let i=0;i<monthDays;i++) {
      const day=start.slice(0,8)+String(i+1).padStart(2,"0");
      if(day>=operatingStart && day<=operatingEnd) count++;
    }
    return {...e,allocated:Math.round(e.cents*count/monthDays)};
  });
  return {entries,lines,revenue,expense,supplies,kg,allocated,
    budgetRevenue:total(allocated.filter(e=>e.kind==="Budget revenue"),e=>e.allocated),
    budgetExpense:total(allocated.filter(e=>e.kind==="Budget expense"),e=>e.allocated)};
}
const operatingMoney=n=>(n/100).toLocaleString("ro-RO",{minimumFractionDigits:2,maximumFractionDigits:2})+" RON";
function operatingForecast() {
  const today=operatingToday(), first=today.slice(0,7)+"-01";
  const date=new Date(today+"T12:00:00Z");
  const elapsed=date.getUTCDate(), days=new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,0)).getUTCDate();
  const within=e=>e.day>=first && e.day<=today;
  const revenue=operatingData.entries.filter(e=>within(e) && e.kind==="Revenue").reduce((a,e)=>a+e.cents,0);
  const expense=operatingData.entries.filter(e=>within(e) && e.kind==="Expense").reduce((a,e)=>a+e.cents,0)
    +operatingData.supplies.filter(within).reduce((a,e)=>a+e.cents,0);
  if(!operatingData.entries.some(e=>within(e) && ["Revenue","Expense"].includes(e.kind)) && !operatingData.supplies.some(within)) return "";
  return `<p>Current month forecast at the recorded daily rate · Revenue ${operatingMoney(revenue*days/elapsed)} ·
    Expenses ${operatingMoney(expense*days/elapsed)} · Result ${operatingMoney((revenue-expense)*days/elapsed)}.
    Based on ${elapsed} of ${days} calendar days.</p>`;
}
function paintOperating() {
  const t=operatingTotals(), profit=t.revenue-t.expense-t.supplies;
  $("main").innerHTML=`<div class="heading"><div><h1>Operating P&L</h1><p>Recorded operating revenue and expenses · RON</p></div>
    <button class="primary" onclick="operatingForm()">Add entry or budget</button></div>
    <section class="list"><div class="tools"><label>From<input type="date" value="${operatingStart}" onchange="operatingStart=this.value;paintOperating()"></label>
    <label>Through<input type="date" value="${operatingEnd}" onchange="operatingEnd=this.value;paintOperating()"></label>
    <button class="border" onclick="exportOperating()">Export CSV</button></div>
    ${operatingStart>operatingEnd || !operatingStart || !operatingEnd ? '<p>Choose a valid date range.</p>' : `
    <div class="biGrid">${[["Revenue",operatingMoney(t.revenue)],["Expenses",operatingMoney(t.expense+t.supplies)],["Operating result",operatingMoney(profit)],
      ["Cost / tonne",t.kg ? operatingMoney((t.expense+t.supplies)*1000/t.kg) : "—"]].map(([a,b])=>`<section class="biCard"><p>${a}</p><strong>${b}</strong></section>`).join("")}</div>
    <p>Budget revenue ${operatingMoney(t.budgetRevenue)} · Budget expense ${operatingMoney(t.budgetExpense)} · Result vs budget ${operatingMoney(profit-t.budgetRevenue+t.budgetExpense)}</p>
    <div class="scroll"><table><thead><tr><th>Category</th><th>Revenue</th><th>Expense</th><th>Budget revenue</th><th>Budget expense</th></tr></thead><tbody>
    ${t.lines.map(l=>`<tr><td>${esc(l.category)}</td><td>${operatingMoney(l.revenue)}</td><td>${operatingMoney(l.expense)}</td>
    <td>${operatingMoney(t.allocated.filter(e=>e.category===l.category && e.kind==="Budget revenue").reduce((a,e)=>a+e.allocated,0))}</td>
    <td>${operatingMoney(t.allocated.filter(e=>e.category===l.category && e.kind==="Budget expense").reduce((a,e)=>a+e.allocated,0))}</td></tr>`).join("")}
    </tbody></table></div>
    ${operatingForecast()}
    <h2>Entry references</h2><div class="scroll"><table><thead><tr><th>Date</th><th>Type</th><th>Category</th><th>Amount</th><th>Reference</th></tr></thead>
    <tbody>${t.entries.map(e=>`<tr><td>${esc(e.day)}</td><td>${esc(e.kind)}</td><td>${esc(e.category)}</td><td>${operatingMoney(e.cents)}</td><td>${esc(e.reference)}</td></tr>`).join("")}</tbody></table></div>`}</section>
    <p>Supplies are taken from warehouse movements. Other amounts are entered manually. Budget amounts are allocated by calendar day. Record corrections as negative entries.</p>`;
}
function operatingForm() {
  show("Operating entry",`<label>Date<input name="day" type="date" required value="${operatingToday()}"></label>
    <label>Type<select name="kind">${["Revenue","Expense","Budget revenue","Budget expense"].map(x=>opt(x,x)).join("")}</select></label>
    <label>Category<select name="category">${operatingCategories.map(x=>opt(x,x)).join("")}</select></label>
    <label>Amount RON<input name="amount" type="number" step="0.01" required></label>
    <label>Source reference<input name="reference" required maxlength="180"></label>
    <p>Budgets use the first day of the month. Exclude supplies already recorded in the warehouse.</p>`,
    "Save entry",v=>({action:"operating_entry",day:v.day,kind:v.kind,category:v.category,cents:Math.round(v.amount*100),reference:v.reference}));
}
function exportOperating() {
  const t=operatingTotals();
  saveCSV([["Category","Revenue RON","Expense RON"],...t.lines.map(l=>[l.category,l.revenue/100,l.expense/100])],"Operating P&L");
}
