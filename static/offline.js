// Queue only explicitly submitted reports. Credentials are never stored.
let offlineBusy=false;
function offlineDB() {
  return new Promise((resolve,reject)=>{
    const r=indexedDB.open("greenpack-reports",1);
    r.onupgradeneeded=()=>r.result.createObjectStore("queue",{keyPath:"key"});
    r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
  });
}
async function offlineStore(mode,fn) {
  const db=await offlineDB();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction("queue",mode), store=tx.objectStore("queue");
    let result;
    try {
      const req=fn(store);
      if(req) req.onsuccess=()=>{result=req.result;};
    } catch(e) {db.close();reject(e);return;}
    tx.oncomplete=()=>{db.close();resolve(result);};
    tx.onerror=()=>{db.close();reject(tx.error);};
    tx.onabort=()=>{db.close();reject(tx.error);};
  });
}
function offlineButton(build) {
  const form=modal.querySelector("form");
  const button=document.createElement("button");
  button.type="button";button.className="border";button.textContent="Queue for sync";
  button.onclick=async()=>{
    if(!form.reportValidity() || !session?.user_id) return;
    try {
      const v=Object.fromEntries(new FormData(form));
      for(const i of form.querySelectorAll("input[type=number]")) v[i.name]=i.valueAsNumber;
      const payload=build(v);
      const token=Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,"0")).join("");
      payload.offline_id=token;payload.offline_user=session.user_id;
      const entry={key:[session.user_id,branch,token].join("/"),user:session.user_id,branch,payload,created:new Date().toISOString(),error:""};
      await offlineStore("readwrite",s=>s.put(entry));
      modal.close();notice("Report queued on this device");
      offlineFlush();
    } catch(e) {$("err").textContent=e.message||"Could not save offline report";}
  };
  form.appendChild(button);
}
async function offlineEntries() {
  const rows=await offlineStore("readonly",s=>s.getAll());
  return rows.filter(r=>r.user===session?.user_id && r.branch===branch);
}
async function offlineFlush(retry=false) {
  if(offlineBusy || !session?.user_id || !navigator.onLine) return;
  offlineBusy=true;
  const user=session.user_id, scope=branch;
  let sent=0;
  try {
    for(const row of await offlineEntries()) {
      if(session?.user_id!==user || branch!==scope) break;
      if(row.error && !retry) continue;
      try {
        const r=await fetch("/api?branch="+scope,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(row.payload)});
        if(r.ok) {await offlineStore("readwrite",s=>s.delete(row.key));sent++;continue;}
        if(r.status===401) break;
        row.error=(await r.text()).slice(0,180)||"Report rejected";
        await offlineStore("readwrite",s=>s.put(row));
      } catch {break;}
    }
    if(sent && session?.user_id===user && branch===scope) {
      notice(sent+" queued report(s) synced");
      await sync();
    }
  } catch {} finally {offlineBusy=false;}
}
async function offlineQueue() {
  try {
    const rows=await offlineEntries();
    show("Offline queue",rows.length ? rows.map(r=>`<p>${esc(r.payload.action)} · ${esc(r.created)}
      · ${esc(r.error||"Waiting to sync")}</p><button type="button" class="border" onclick="offlineDiscard('${r.payload.offline_id}')">Discard</button>`).join("")+
      '<button type="button" class="primary" onclick="offlineRetry()">Retry queue</button>' : "<p>No queued reports for this account and branch.</p>");
  } catch {notice("Device storage unavailable");}
}
async function offlineDiscard(token) {
  const key=[session.user_id,branch,token].join("/");
  await offlineStore("readwrite",s=>s.delete(key));await offlineQueue();
}
async function offlineRetry() {
  await offlineFlush(true);await offlineQueue();
}
window.addEventListener("online",()=>offlineFlush());
