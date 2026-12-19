const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
let db,
  state,
  active,
  watch,
  tracking,
  last = 0,
  busy = false,
  ready = false,
  offline = false,
  writing = false;
const error = (m) => ($("error").textContent = m);
const empty = () => ({ queue: [], drafts: {}, jobs: [] });
function save() {
  return new Promise((ok, fail) => {
    const tx = db.transaction("work", "readwrite");
    tx.objectStore("work").put(state, "current");
    tx.oncomplete = ok;
    tx.onabort = () =>
      fail(Error("Storage full. Keep the app open and free space."));
  });
}
function status() {
  $("status").textContent = [
    ready ? "Offline ready" : "Offline setup pending",
    busy
      ? "Syncing…"
      : offline
        ? "Mac unavailable"
        : state.seen
          ? "Synced " + new Date(state.seen).toLocaleString()
          : "",
    state.queue.length + " pending",
  ]
    .filter(Boolean)
    .join(" · ");
  $("sync").disabled = busy || state.locked || !state.token;
}
async function send(data) {
  const res = await fetch("api", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "omit",
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(15000),
  });
  offline = false;
  if (!res.ok)
    throw Object.assign(Error(await res.text()), { status: res.status });
  return res.json();
}
function stop() {
  if (watch != null) navigator.geolocation.clearWatch(watch);
  watch = tracking = null;
  if ($("track")) {
    $("track").textContent = "Start GPS";
    $("gps").textContent = "Tracking off";
  }
}
async function sync(code) {
  if (state.locked || busy || (!state.token && !code)) return;
  busy = true;
  status();
  error("");
  try {
    const token =
      state.token ||
      state.pending ||
      crypto.randomUUID().replaceAll("-", "") +
        crypto.randomUUID().replaceAll("-", "");
    if (code) {
      state.pending = token;
      await save();
    }
    const failed = new Set();
    let response;
    for (const event of [...state.queue]) {
      if (failed.has(event.job)) continue;
      try {
        const { reason, ...payload } = event;
        await send({ token, event: payload });
        state.queue = state.queue.filter((x) => x !== event);
        await save();
      } catch (e) {
        if (e.status !== 400 && e.status !== 403 && e.status !== 409) throw e;
        event.reason = e.message;
        failed.add(event.job);
        await save();
      }
    }
    response = await send({ token, code });
    Object.assign(state, response, { token, seen: Date.now(), pending: null });
    for (const key of Object.keys(state.drafts)) {
      if (
        !state.jobs.some((j) => j.id === Number(key)) &&
        Number(key) !== active
      )
        delete state.drafts[key];
    }
    if (tracking && !state.jobs.some((j) => j.id === tracking)) stop();
    await save();
    if (!active) render();
    else if (!state.jobs.some((j) => j.id === active))
      error("Assignment withdrawn. Contact dispatch before proceeding.");
  } catch (e) {
    if (!e.status) offline = true;
    if (e.status === 401 && state.token) {
      state.jobs = [];
      state.drafts = {};
      stop();
      state.locked = true;
      await save();
      active = null;
      render();
    }
    error(
      offline ? "Working offline. Reconnect to the Mac to sync." : e.message,
    );
  } finally {
    busy = false;
    status();
  }
}
function render() {
  status();
  $("footer").innerHTML = "";
  if (!state.token) {
    $("screen").innerHTML =
      `<article><b>Device setup</b><h1>Start your shift</h1><p>Connect to the depot Mac. Ask your manager for a one-time code under Fleet → Field team.</p><label>Pairing code<input id="code" autocomplete="off" spellcheck="false" placeholder="XXXXX XXXXX XXXXX XXXXX"></label><button class="go" id="pair">Pair this device</button></article>`;
    $("pair").onclick = () => {
      const c = $("code").value.toLowerCase().replace(/\s/g, "");
      if (c.length !== 20) return error("Enter all 20 characters.");
      sync(c);
    };
    return;
  }
  $("footer").innerHTML =
    'GPS only runs while tracking is on and the app is open. Return to the Mac to sync offline work.<button id="forget">Clear this device</button>';
  $("forget").onclick = async () => {
    if (busy) return;
    if (
      confirm(
        "Erase this device, including " +
          state.queue.length +
          " pending records and all drafts? Have a manager revoke the pairing.",
      )
    ) {
      stop();
      state = empty();
      await save();
      location.reload();
    }
  };
  if (state.locked) {
    $("screen").textContent =
      "Pairing expired or revoked. Contact dispatch before clearing unsent work.";
    return;
  }
  const jobs = state.jobs.filter(
    (j) => !state.queue.some((q) => q.type === "collect" && q.job === j.id),
  );
  $("screen").innerHTML =
    `<small>${esc(state.branch)} · ${esc(state.kind)} / ${esc(state.label)}</small><h1>My collections</h1>` +
    jobs
      .map(
        (j) =>
          `<article><b>GP-${j.load_id} · ${esc(j.plate)}</b><h2>${esc(j.customer)}</h2>${esc(j.site)}<p>${esc(j.time.replace("T", " ").slice(0, 16))} · depot time</p><button class="go" data-job="${j.id}">${tracking === j.id ? "GPS on · " : ""}${state.drafts[j.id] ? "Resume" : "Open"} collection</button></article>`,
      )
      .join("") +
    (!jobs.length
      ? "<article>No open pickups. Sync to check for assignments.</article>"
      : "") +
    state.queue
      .filter((q) => q.type === "collect" || q.reason)
      .map(
        (q) =>
          `<article class="warning">GP-${q.load} · ${esc(q.reason || "Signed proof saved on this device. Awaiting sync.")}${q.reason ? `<button data-remove="${q.nonce}">Discard rejected record</button>` : ""}</article>`,
      )
      .join("");
  document
    .querySelectorAll("[data-job]")
    .forEach(
      (el) =>
        (el.onclick = () =>
          openJob(jobs.find((j) => j.id === +el.dataset.job))),
    );
  document.querySelectorAll("[data-remove]").forEach(
    (el) =>
      (el.onclick = async () => {
        if (
          !busy &&
          confirm(
            "Permanently remove this unsent record? Check with dispatch first.",
          )
        ) {
          state.queue = state.queue.filter(
            (q) => q.nonce !== el.dataset.remove,
          );
          await save();
          render();
        }
      }),
  );
}
function start(j) {
  if (tracking === j.id) return stop();
  stop();
  if (!navigator.geolocation) return error("Location unavailable");
  tracking = j.id;
  last = 0;
  $("track").textContent = "Stop GPS";
  $("gps").textContent = "Waiting for a location…";
  watch = navigator.geolocation.watchPosition(
    async (p) => {
      if (tracking !== j.id || p.timestamp - last < 30000) return;
      last = p.timestamp;
      const { latitude: lat, longitude: lon, accuracy } = p.coords;
      state.queue.push({
        nonce: crypto.randomUUID(),
        job: j.id,
        load: j.load_id,
        type: "gps",
        lat,
        lon,
        accuracy,
        at: new Date(last).toISOString(),
      });
      await save();
      status();
      if (active === j.id)
        $("gps").textContent =
          "Recorded ±" +
          Math.round(accuracy) +
          " m · " +
          new Date(last).toLocaleTimeString();
      if (!offline) sync();
    },
    (e) => {
      if (tracking === j.id) {
        stop();
        error(e.message);
      }
    },
    { enableHighAccuracy: true, timeout: 30000 },
  );
}
function openJob(j) {
  active = j.id;
  error("");
  const d = (state.drafts[j.id] ??= { signer: "", strokes: [] });
  $("screen").innerHTML =
    `<button id="back">← My collections</button><article><b>GP-${j.load_id} · ${esc(j.plate)}</b><h2>${esc(j.customer)}</h2><p>${esc(j.site)}</p><button class="track" id="track">${tracking === j.id ? "Stop GPS" : "Start GPS"}</button><div id="gps">Foreground tracking · one pickup at a time</div>
<label>Collection photo<input id="photo" type="file" accept="image/*" capture="environment"></label><img alt="" id="preview">
<label>Signer’s full name<input maxlength="60" id="signer" autocomplete="off" value="${esc(d.signer)}"></label><p>By signing below I confirm collection at this site.</p>
<div class="row"><strong>Signature</strong><button class="plain" id="clear">Clear</button></div><canvas id="pad" width="780" height="340" aria-label="Signature pad"></canvas>
<button class="go" id="finish">Confirm collection</button></article>`;
  $("back").onclick = () => {
    if (writing) return;
    stop();
    active = null;
    render();
  };
  $("track").onclick = () => start(j);
  $("signer").oninput = (e) => {
    d.signer = e.target.value;
    save();
  };
  if (d.photo) $("preview").src = "data:image/jpeg;base64," + d.photo;
  $("photo").onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    writing = true;
    $("finish").disabled = true;
    try {
      const bitmap = await createImageBitmap(file);
      const c = document.createElement("canvas"),
        scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
      c.width = bitmap.width * scale;
      c.height = bitmap.height * scale;
      c.getContext("2d").drawImage(bitmap, 0, 0, c.width, c.height);
      bitmap.close();
      if (Math.min(c.width, c.height) < 32) throw Error();
      let src = c.toDataURL("image/jpeg", 0.78);
      if (src.length > 1400000) src = c.toDataURL("image/jpeg", 0.52);
      if (src.length > 1400000) throw Error();
      d.photo = src.split(",")[1];
      $("preview").src = src;
      await save();
    } catch {
      error("Cannot save photo. Try a smaller JPEG.");
    } finally {
      writing = false;
      $("finish").disabled = false;
    }
  };
  const pad = $("pad"),
    ctx = pad.getContext("2d");
  function draw() {
    ctx.clearRect(0, 0, 780, 340);
    ctx.lineCap = "round";
    ctx.lineWidth = 5;
    ctx.strokeStyle = "#123c31";
    for (const line of d.strokes) {
      ctx.beginPath();
      for (const [x, y] of line) ctx.lineTo(x * 780, y * 340);
      ctx.stroke();
    }
  }
  draw();
  let pointer;
  function point(e) {
    if (e.pointerId !== pointer) return;
    const r = pad.getBoundingClientRect(),
      round = (x) => Math.max(0, Math.min(1, +x.toFixed(4)));
    d.strokes
      .at(-1)
      .push([
        round((e.clientX - r.left) / r.width),
        round((e.clientY - r.top) / r.height),
      ]);
    draw();
  }
  pad.onpointerdown = (e) => {
    pad.setPointerCapture(e.pointerId);
    pointer = e.pointerId;
    d.strokes.push([]);
    point(e);
  };
  pad.onpointermove = point;
  pad.onlostpointercapture = () => {
    pointer = null;
    save();
  };
  $("clear").onclick = () => {
    d.strokes = [];
    draw();
    save();
  };
  $("finish").onclick = async () => {
    const points = d.strokes.flat();
    if (
      !d.photo ||
      !d.signer.trim() ||
      points.length < 3 ||
      points.length > 4096 ||
      d.strokes.reduce(
        (sum, line) =>
          sum +
          line
            .slice(1)
            .reduce(
              (s, [x, y], i) => s + Math.hypot(x - line[i][0], y - line[i][1]),
              0,
            ),
        0,
      ) < 0.1
    )
      return error("Provide a photo, signer name and clear signature.");
    $("finish").disabled = true;
    stop();
    const record = {
      ...structuredClone(d),
      nonce: crypto.randomUUID(),
      type: "collect",
      job: j.id,
      load: j.load_id,
      at: new Date().toISOString(),
    };
    state.queue.push(record);
    delete state.drafts[j.id];
    try {
      await save();
    } catch (e) {
      state.queue = state.queue.filter((x) => x !== record);
      state.drafts[j.id] = d;
      $("finish").disabled = false;
      return error(e.message);
    }
    active = null;
    render();
    sync();
  };
}
async function init() {
  const req = indexedDB.open("greenpack-field", 1);
  req.onupgradeneeded = () => req.result.createObjectStore("work");
  db = await new Promise((ok, no) => {
    req.onsuccess = () => ok(req.result);
    req.onerror = no;
  });
  const read = db.transaction("work").objectStore("work").get("current");
  state = await new Promise((ok, no) => {
    read.onsuccess = () => ok(read.result || empty());
    read.onerror = no;
  });
  render();
  if ("serviceWorker" in navigator)
    navigator.serviceWorker
      .register("sw.js")
      .then(() => navigator.serviceWorker.ready)
      .then(() => {
        ready = true;
        status();
      })
      .catch(() => error("Offline setup failed. Stay connected."));
  $("sync").onclick = () => sync();
  window.ononline = () => sync();
  window.onoffline = () => {
    offline = true;
    status();
  };
  window.onpagehide = stop;
  setInterval(() => {
    if (!document.hidden && !state.locked) sync();
  }, 30000);
  if (!state.locked) sync();
}
window.onunhandledrejection = (e) =>
  error(e.reason?.message || "Storage unavailable");
navigator.locks.request("gp-field", { ifAvailable: true }, async (lock) => {
  if (!lock) return error("Close the other Greenpack Field tab first.");
  await init();
  await new Promise(() => {});
});
