let fleetTab = 0,
  focusPlate = "",
  mapView,
  street = false,
  gpsDevice = 0;
const transport = () => session.transport;
const tabsFleet = [
  "Vehicles",
  "Drivers",
  "GPS tracking",
  "Routes",
  "Fuel",
  "Maintenance",
  "Devices",
  "Field team",
];
const actionButton = (label, code, cls = "link") =>
  `<button type="button" class="${cls}" onclick="${code}">${label}</button>`;
const choose = (key, label, options) =>
  `<label>${label}<select name="${key}">${options}</select></label>`;
const opt = (value, text, on = false) =>
  `<option value="${esc(value)}" ${on ? "selected" : ""}>${esc(text)}</option>`;
const truckOptions = () =>
  fleet
    .map((t) =>
      opt(t.plate, t.plate + " · " + t.driver, t.plate === focusPlate),
    )
    .join("");
const truckSelect = () => choose("plate", "Vehicle", truckOptions());
const flt = (rows) => rows.filter((r) => !focusPlate || r.plate === focusPlate);
const cash = (key, label, min = 0.01) =>
  `<label>${label}<input required name="${key}" type="number" min="${min}" step="0.01" max="100000000"></label>`;
function unavailable(t) {
  if (t.blocked) return t.blocked;
  const a = transport(),
    d = a.drivers?.find((d) => d.id === t.driver_id);
  if (a.service?.some((s) => s.plate === t.plate && s.status === "In service"))
    return "In service";
  if (a.routes?.some((s) => s.plate === t.plate && s.status === "Driving"))
    return "Driving";
  if (!t.driver_id) return "Unassigned";
  if (d && (!d.active || (d.expiry && d.expiry < dateKey())))
    return "Driver unavailable";
  return "";
}
function fleetTable(head, rows, empty) {
  return `<section class="list"><div class="scroll"><table><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`).join("")}</tbody></table></div>${rows.length ? "" : `<p class="empty">${empty}</p>`}</section>`;
}
function fleetHome() {
  const a = transport(),
    edit = session.canBook;
  const visible = [
    true,
    edit,
    edit,
    edit,
    session.finance,
    session.finance,
    a.manage,
    edit,
  ];
  if (!visible[fleetTab]) fleetTab = 0;
  if (!fleet.some((t) => t.plate === focusPlate)) focusPlate = "";
  const add = [
    "Add vehicle",
    "Add driver",
    "",
    "Plan route",
    "Log fuel",
    "Schedule service",
    "Pair device",
    "Assign collection",
  ][fleetTab];
  const fn = [
    "vehicle()",
    "driverForm()",
    "",
    "routeForm()",
    "fuelForm()",
    "serviceForm()",
    "pairForm()",
    "fieldAssign()",
  ][fleetTab];
  const due = a.service?.filter(
    (s) => s.status === "Planned" && s.due <= dateKey(),
  ).length;
  const stats = [
    ["truck", "Registered", fleet.length],
    [
      "circle-check",
      "Available",
      fleet.filter((t) => !assigned(t) && !unavailable(t)).length,
    ],
    ["route", "Active pickups", fleet.filter(assigned).length],
    ["calendar-clock", "Service due", due],
  ];
  const filterable = [0, 3, 4, 5].includes(fleetTab);
  const primary =
    edit && add ? actionButton(icon("plus") + add, fn, "primary") : "";
  const body = [
    truckList,
    driverList,
    tracking,
    routeList,
    fuelList,
    serviceList,
    deviceList,
    fieldTeam,
  ][fleetTab]();
  return `<div class="heading"><div><h1>Fleet management</h1><p>${esc(session.active.name)} · ${esc(session.active.location)}</p></div>${primary}</div>
 <div class="fleetnav">${tabsFleet.map((t, i) => (visible[i] ? actionButton(t, "fleetTab=" + i + ";focusPlate='';render()", i === fleetTab ? "on" : "") : "")).join("")}</div>
 ${
   !fleetTab
     ? `<div class="metrics">${stats
         .filter((s) => s[2] != null)
         .map(
           ([i, k, v], j) =>
             `<section class="metric m${j}"><div><i>${icon(i)}</i>${k}</div><strong>${v}</strong></section>`,
         )
         .join("")}</div>`
     : ""
 }
 <div class="heading sub"><h2>${tabsFleet[fleetTab]}</h2><div class="controls">${filterable ? `<select aria-label="Filter vehicles" onchange="focusPlate=this.value;render()">${opt("", "All vehicles") + truckOptions()}</select>` : ""}${actionButton(icon("history") + " Refresh", "sync().catch(e=>notice(e.message))", "border")}</div></div>
 <div id="fleetarea">${body}</div>`;
}
function truckList() {
  return fleetTable(
    ["Vehicle", "Driver", "Payload", "Status", "Booking", ""],
    flt(fleet).map((t) => {
      const load = assigned(t),
        blocked = unavailable(t);
      return [
        `<b>${t.plate}</b>`,
        esc(t.driver),
        tonnes(t.capacity) + " t",
        load
          ? badge(load)
          : `<span class="badge ${blocked ? "s2" : "s7"}">${blocked || "Available"}</span>`,
        load ? actionButton("GP-" + load.id, "detail(" + load.id + ")") : "—",
        session.canBook
          ? actionButton("Assign driver", `assignForm('${t.plate}')`)
          : "",
      ];
    }),
    "Add a vehicle to start managing this fleet.",
  );
}
function driverList() {
  return fleetTable(
    ["Driver", "Phone", "Licence", "Valid through", "Vehicle", "Status", ""],
    transport().drivers.map((d) => [
      esc(d.name),
      esc(d.phone || "—"),
      esc(d.licence || "Not recorded"),
      d.expiry || "—",
      fleet.find((t) => t.driver_id === d.id)?.plate || "—",
      !d.active
        ? "Inactive"
        : !d.expiry
          ? "Profile incomplete"
          : d.expiry < dateKey()
            ? '<span class="warn">Expired</span>'
            : d.expiry <= ago(-30)
              ? "Expires soon"
              : "Active",
      actionButton("Edit", "driverForm(" + d.id + ")"),
    ]),
    "No drivers registered.",
  );
}
function driverForm(id) {
  const d = transport().drivers.find((d) => d.id === id) || {};
  show(
    id ? "Edit driver" : "Add driver",
    field("name", "Full name", "text", esc(d.name || "")) +
      field("phone", "Phone", "tel", esc(d.phone || "")) +
      field("licence", "Driving licence", "text", esc(d.licence || "")) +
      field("expiry", "Valid through", "date", d.expiry || "") +
      choose(
        "active",
        "Status",
        opt("yes", "Active") + opt("no", "Inactive", d.active === false),
      ),
    "Save driver",
    (v) => ({ ...v, id, active: v.active === "yes", action: "driver" }),
  );
}
function assignForm(plate) {
  const t = fleet.find((t) => t.plate === plate);
  show(
    "Assign driver · " + plate,
    choose(
      "driver_id",
      "Available drivers",
      opt("", "Unassigned") +
        transport()
          .drivers.filter(
            (d) =>
              d.active &&
              !fleet.some((f) => f.plate !== plate && f.driver_id === d.id),
          )
          .map((d) =>
            opt(
              d.id,
              d.name + " · " + (d.licence || "Incomplete"),
              d.id === t.driver_id,
            ),
          )
          .join(""),
    ) +
      "<p>Release the current assignment before moving a driver to another vehicle.</p>",
    "Save assignment",
    (v) => ({ action: "assign", plate, driver_id: +v.driver_id || null }),
  );
}
function fuelForm() {
  if (!fleet.length) return notice("Add a vehicle first");
  show(
    "Log fuel",
    truckSelect() +
      field("day", "Fill date", "date", dateKey()) +
      field("km", "Odometer (km)", "number").replace("1000000", "9999999") +
      cash("litres", "Litres") +
      cash("cost", "Total amount (" + session.currency + ")") +
      field("station", "Fuel station or receipt"),
    "Save fuel entry",
    (v) => ({ ...v, action: "fuel" }),
  );
}
function fuelList() {
  const items = flt(transport().fuel);
  const cost = sum(items, (f) => f.cost),
    litres = sum(items, (f) => f.litres);
  return (
    `<section class="summary"><div>Fuel purchased<strong>${litres.toFixed(2)} L</strong></div><div>Fuel spend<strong>${money(cost)}</strong></div><div>Average price<strong>${litres ? money(cost / litres) + "/L" : "—"}</strong></div></section>` +
    fleetTable(
      [
        "Date",
        "Vehicle",
        "Station / receipt",
        "Odometer",
        "Litres",
        "" + session.currency + " per litre",
        "Total",
      ],
      items.map((f) => [
        f.day,
        f.plate,
        esc(f.station),
        f.km + " km",
        f.litres,
        money(f.cost / f.litres),
        money(f.cost),
      ]),
      "No fuel entries for this selection.",
    )
  );
}
function serviceForm() {
  if (!fleet.length) return notice("Add a vehicle first");
  show(
    "Schedule service",
    truckSelect() +
      field("job", "Work required") +
      field("due", "Due date", "date", dateKey()),
    "Schedule service",
    (v) => ({ ...v, action: "service" }),
  );
}
function serviceList() {
  const items = flt(transport().service);
  return fleetTable(
    ["Order", "Vehicle", "Work", "Due", "Status", "Cost", ""],
    items.map((w) => [
      "#" + w.id,
      w.plate,
      esc(w.job) +
        (w.notes ? "<p>" + w.finished + " · " + esc(w.notes) + "</p>" : ""),
      w.due,
      w.status === "Planned" && w.due < dateKey()
        ? '<span class="warn">Overdue</span>'
        : w.status,
      w.cost == null ? "—" : money(w.cost),
      !session.canBook
        ? ""
        : w.status === "Planned"
          ? `<div class="controls">${actionButton("Start", "workForm(" + w.id + ",0)")}${actionButton("Cancel", "workForm(" + w.id + ",2)")}</div>`
          : w.status === "In service"
            ? actionButton("Complete", "workForm(" + w.id + ",1)")
            : "",
    ]),
    "No maintenance scheduled.",
  );
}
function workForm(id, step) {
  const w = transport().service.find((w) => w.id === id);
  show(
    "Work order #" + id,
    `<p>${w.plate} · ${esc(w.job)}</p>` +
      [
        "<p>The vehicle will be unavailable for new assignments.</p>",
        cash("cost", "Total service cost (" + session.currency + ")", 0) +
          field("notes", "Work performed and vendor"),
        "<p>Cancel this scheduled service?</p>",
      ][step],
    ["Start service", "Return to fleet", "Cancel service"][step],
    (v) => ({
      ...v,
      plate: w.plate,
      id,
      action: "work",
      status: ["In service", "Completed", "Cancelled"][step],
    }),
  );
}
function distance(a, b) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((a.lat - b.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) *
      Math.cos(b.lat * rad) *
      Math.sin(((a.lon - b.lon) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1, h)));
}
function lengthKm(stops) {
  return stops
    .slice(1)
    .reduce((s, p, i) => s + distance(stops[i], p), 0)
    .toFixed(1);
}
function nearest(stops) {
  const pool = stops.slice(1, -1),
    out = [stops[0]];
  while (pool.length) {
    const from = out.at(-1);
    pool.sort((a, b) => distance(from, a) - distance(from, b));
    out.push(pool.shift());
  }
  return [...out, stops.at(-1)];
}
function routeList() {
  return fleetTable(
    [
      "Route",
      "Date",
      "Vehicle",
      "Booking",
      "Stops",
      "Direct distance",
      "Status",
      "",
    ],
    flt(transport().routes).map((r) => [
      esc(r.name),
      r.day,
      r.plate,
      r.load_id ? "GP-" + r.load_id : "—",
      r.progress + " / " + r.stops.length,
      lengthKm(r.stops) + " km",
      r.status,
      actionButton("View route", "routeDetail(" + r.id + ")"),
    ]),
    "Create a route to plan stops and follow progress.",
  );
}
function routeForm() {
  if (!fleet.length) return notice("Add a vehicle first");
  show(
    "Plan route",
    field("name", "Route name") +
      truckSelect() +
      field("day", "Route date", "date", dateKey()) +
      '<div id="pickup"></div><h3>Stops in visit order</h3><div id="stoprows"></div><div class="controls">' +
      actionButton("+ Add stop", "stopRow()") +
      actionButton("Reorder nearest first", "optimizeStops()") +
      '</div><p id="estimate">Enter coordinates in decimal degrees. Reordering keeps the first and last stops fixed.</p>',
    "Save route",
    (v) => ({
      action: "route",
      name: v.name,
      plate: v.plate,
      day: v.day,
      load_id: +v.load_id || null,
      stops: readStops(),
    }),
  );
  const plate = modal.querySelector("[name=plate]");
  plate.onchange = () => {
    const l = loads.find((l) => l.plate === plate.value && l.stage < 2);
    $("pickup").innerHTML = l
      ? `<p>Linked to GP-${l.id} · ${esc(l.site)}</p><input type="hidden" name="load_id" value="${l.id}">`
      : "<p>Standalone route</p>";
  };
  plate.onchange();
  stopRow();
  stopRow();
}
function stopRow(point = {}) {
  const row = document.createElement("div");
  row.className = "stop";
  row.innerHTML = `<input required placeholder="Stop name" aria-label="Stop name" maxlength="120" value="${esc(point.name || "")}"><input required placeholder="Latitude" aria-label="Latitude" type="number" min="-90" max="90" step="any" value="${point.lat ?? ""}"><input required placeholder="Longitude" aria-label="Longitude" type="number" min="-180" max="180" step="any" value="${point.lon ?? ""}"><button type="button" aria-label="Remove stop" onclick="this.parentElement.remove()">${icon("x")}</button>`;
  $("stoprows").append(row);
}
function readStops() {
  const stops = [...$("stoprows").children].map((row) => {
    const [name, lat, lon] = row.querySelectorAll("input");
    if (![name, lat, lon].every((i) => i.reportValidity()))
      throw Error("Fill in every stop");
    return { name: name.value, lat: +lat.value, lon: +lon.value };
  });
  if (stops.length < 2 || stops.length > 25) throw Error("Use 2 to 25 stops");
  return stops;
}
function optimizeStops() {
  try {
    const stops = readStops(),
      next = nearest(stops);
    const chosen = +lengthKm(stops) <= +lengthKm(next) ? stops : next;
    $("stoprows").innerHTML = "";
    chosen.forEach(stopRow);
    $("estimate").textContent =
      "Direct distance " +
      lengthKm(chosen) +
      " km · Initial " +
      lengthKm(stops) +
      " km. Excludes road conditions.";
  } catch (e) {
    $("err").textContent = e.message;
  }
}
function routeDetail(id) {
  const r = transport().routes.find((r) => r.id === id),
    open = ["Driving", "Planned"].includes(r.status);
  const url =
    "https://www.google.com/maps/dir/" +
    r.stops.map((p) => p.lat + "," + p.lon).join("/");
  show(
    esc(r.name),
    `<p>${r.plate} · ${r.day} · ${r.status} · ${lengthKm(r.stops)} km direct</p>
 <div id="routeMap" class="geobox"></div>
 <label class="street"><input type="checkbox" ${street ? "checked" : ""} onchange="street=this.checked;routeDetail(${r.id})"> Load OpenStreetMap streets (shares viewed area)</label>
 <ol>${r.stops.map((p, i) => `<li>${esc(p.name)} ${i < r.progress ? "✓" : ""}<small> ${p.lat}, ${p.lon}</small></li>`).join("")}</ol>
 <a class="link" target="_blank" rel="noreferrer" href="${url}">Open directions in Google Maps ↗</a><p>Opening directions shares the stop coordinates. Route progress is separate from booking status.</p>
 ${open ? actionButton("Cancel route", "cancelRoute(" + id + ")") : ""}`,
    open
      ? r.status === "Planned"
        ? "Start route"
        : "Confirm stop " + (r.progress + 1)
      : null,
    () => progressData(r, false),
  );
  plot("routeMap", r.stops, true);
  const fix = transport().devices.find((d) => d.plate === r.plate)?.points[0];
  if (fix && r.status === "Driving") {
    const marker = L.circleMarker([fix.lat, fix.lon], {
      radius: 8,
      fillColor: "#185cd5",
      color: "white",
      fillOpacity: 1,
    }).addTo(mapView);
    marker.bindTooltip("Vehicle · " + new Date(fix.measured).toLocaleString(), {
      permanent: true,
    });
    mapView.fitBounds(
      [...r.stops.map((p) => [p.lat, p.lon]), [fix.lat, fix.lon]],
      { padding: [30, 30], maxZoom: 15 },
    );
  }
}
function progressData(r, cancel) {
  return {
    action: "progress",
    plate: r.plate,
    id: r.id,
    progress: r.progress,
    status: r.status,
    cancel,
  };
}
function cancelRoute(id) {
  const r = transport().routes.find((r) => r.id === id);
  show(
    "Cancel route?",
    `<p>${esc(r.name)} · ${r.plate}</p>`,
    "Confirm cancellation",
    () => progressData(r, true),
  );
}
function plot(container, points, numbered = false, tiles = street) {
  if (mapView) mapView.remove();
  const m = (mapView = L.map(container, {
    scrollWheelZoom: false,
    attributionControl: true,
    maxZoom: 18,
  }));
  m.attributionControl.setPrefix(false);
  if (tiles)
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution:
        '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(m);
  const pairs = points.map((p) => [p.lat, p.lon]);
  L.polyline(pairs, { color: "#107454", weight: 4, opacity: 0.85 }).addTo(m);
  pairs.forEach((pair, i) => {
    const last = i === pairs.length - 1;
    const mark = L.circleMarker(pair, {
      radius: numbered ? 11 : last ? 9 : 3,
      color: "#fff",
      weight: 2,
      fillOpacity: 1,
      fillColor: last ? "#e07e2c" : "#107454",
    }).addTo(m);
    if (numbered)
      mark.bindTooltip(String(i + 1), {
        permanent: true,
        direction: "center",
        className: "point-label",
      });
    else mark.bindTooltip(new Date(points[i].measured).toLocaleString());
  });
  m.fitBounds(pairs, { padding: [25, 25], maxZoom: 15 });
}
function tracking() {
  const devices = transport().devices.filter((d) => d.plate);
  if (!devices.length)
    return "<section><h2>No trackers paired</h2><p>A manager can pair a GPS tracker under Devices. The feed refreshes every 10 seconds.</p></section>";
  const d = devices.find((x) => x.id === gpsDevice) || devices[0],
    p = d.points[0];
  gpsDevice = d.id;
  return `<section><div class="heading sub"><select aria-label="GPS vehicle" onchange="gpsDevice=+this.value;render()">${devices.map((t) => opt(t.id, t.plate + " · " + t.name, t.id === d.id)).join("")}</select><small id="poll">Updates every 10 seconds</small></div><div id="gpsbody">${gpsBody(d)}</div></section>`;
}
function gpsBody(d) {
  const p = d.points[0];
  if (!p)
    return '<p class="empty">Waiting for the first location from this tracker.</p>';
  const age = Math.max(
    0,
    Math.floor((Date.now() - Date.parse(p.measured)) / 1000),
  );
  return `<div class="geoheading"><div><span class="badge ${age <= 120 ? "s7" : "s2"}">${age <= 120 ? "Recent" : "Stale"}</span> ${new Date(p.measured).toLocaleString()}</div><b>${p.speed.toFixed(1)} km/h</b><span>${p.lat.toFixed(6)}, ${p.lon.toFixed(6)}</span></div>
 <div id="gpsMap" class="geobox"></div><p>Latest ${d.points.length} fixes · ${lengthKm(d.points)} km along recorded points. Orange indicates the last position.</p>
 <label class="street"><input type="checkbox" ${street ? "checked" : ""} onchange="street=this.checked;render()"> Load OpenStreetMap streets for this session (shares the viewed area)</label>`;
}
function gpsDraw() {
  const device = transport().devices.find((d) => d.id === gpsDevice);
  if ($("gpsMap") && device?.points.length)
    plot("gpsMap", device.points.slice().reverse());
}
async function readDevices() {
  const current = session;
  const r = await fetch("/api?branch=" + branch + "&tracking=true");
  if (!r.ok) {
    if (r.status === 401) loginScreen("login");
    throw Error("Device feed unavailable");
  }
  const devices = await r.json();
  if (current !== session) return false;
  current.transport.devices = devices;
  return true;
}
setInterval(async () => {
  if (
    !session ||
    document.hidden ||
    page !== 2 ||
    fleetTab !== 2 ||
    modal.open ||
    !$("poll")
  )
    return;
  try {
    const last = transport().devices.find((d) => d.id === gpsDevice)?.points[0]
      ?.id;
    if (!(await readDevices()) || !$("gpsbody") || modal.open) return;
    const d = transport().devices.find((d) => d.id === gpsDevice);
    if (!d) {
      render();
      return;
    }
    if (last !== d.points[0]?.id || !$("gpsMap")) {
      $("gpsbody").innerHTML = gpsBody(d);
      gpsDraw();
    } else {
      const tmp = document.createElement("div");
      tmp.innerHTML = gpsBody(d);
      $("gpsbody").firstElementChild.replaceWith(tmp.firstElementChild);
    }
    $("poll").textContent = "Checked " + new Date().toLocaleTimeString();
  } catch (e) {
    if ($("poll")) $("poll").textContent = e.message;
  }
}, 10000);
function deviceList() {
  return (
    '<section class="device-info"><h2>Device connections</h2><p>Each local gateway posts to /telemetry with its own bearer key. Pair one tracker per vehicle. Weighbridges serve the entire branch.</p></section>' +
    fleetTable(
      ["Device", "Type", "Vehicle", "Last reading", ""],
      transport().devices.map((d) => [
        esc(d.name),
        d.plate ? "GPS" : "Weighbridge",
        d.plate || "All",
        d.points.length
          ? new Date(d.points[0].measured).toLocaleString()
          : "Waiting",
        actionButton("Revoke", "revokeDevice(" + d.id + ")"),
      ]),
      "No devices paired.",
    )
  );
}
function pairForm() {
  const key = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  show(
    "Pair device",
    field("name", "Device name") +
      choose(
        "kind",
        "Type",
        opt("scale", "Weighbridge") + opt("gps", "GPS tracker"),
      ) +
      '<div id="tracker"></div><p>Save the key below before pairing. It will only be shown here.</p><input aria-label="Device key" readonly onclick="this.select()" value="' +
      key +
      '">' +
      actionButton("Copy key", "copyKey()"),
    "Pair device",
    (v) => ({ ...v, key, action: "pair" }),
  );
  const kind = modal.querySelector("[name=kind]");
  kind.onchange = () =>
    ($("tracker").innerHTML = kind.value === "gps" ? truckSelect() : "");
}
async function copyKey() {
  const input = modal.querySelector('[aria-label="Device key"]');
  input.select();
  try {
    await navigator.clipboard.writeText(input.value);
    notice("Key copied");
  } catch {
    input.focus();
    input.select();
  }
}
function revokeDevice(id) {
  show(
    "Revoke device?",
    "<p>New readings will be blocked. Pair again to issue a new key.</p>",
    "Revoke key",
    () => ({ action: "revoke", id }),
  );
}
function scaleInput(key, label) {
  return `<div class="scaleinput">${choose("reading", "Weight source", opt("", "Manual entry"))}${actionButton("Refresh scale", "refreshScale()")}${field(key, label, "number")}<p id="readingMsg"></p></div>`;
}
async function refreshScale() {
  const box = modal.querySelector(".scaleinput");
  if (!box) return;
  const sel = box.querySelector("select"),
    num = box.querySelector("input");
  const msg = box.querySelector("p");
  try {
    if (!(await readDevices()) || !box.isConnected) return;
    const scales = transport().devices.filter((d) => !d.plate);
    const fresh = scales.filter(
      (d) =>
        d.points.length &&
        !d.points[0].used_by &&
        Date.now() - Date.parse(d.points[0].measured) < 60000,
    );
    const old = sel.value;
    sel.innerHTML =
      opt("", "Manual entry") +
      fresh
        .map((d) =>
          opt(
            d.points[0].id,
            d.name +
              " · " +
              d.points[0].kg +
              " kg · " +
              new Date(d.points[0].measured).toLocaleTimeString(),
          ),
        )
        .join("");
    sel.onchange = () => {
      num.value = sel.value
        ? fresh.find((d) => d.points[0].id === +sel.value).points[0].kg
        : "";
      num.readOnly = !!sel.value;
    };
    if (old) sel.onchange();
    msg.textContent = fresh.length
      ? "Select the matching stable reading, then confirm the vehicle and weight."
      : scales.length
        ? "No unused stable reading from the last 60 seconds."
        : "No scale paired for this branch.";
  } catch (e) {
    msg.textContent = e.message;
  }
}

function fieldTeam() {
  const { devices, jobs } = session.fieldwork;
  const when = (x) => (x ? new Date(x).toLocaleString() : "—");
  return (
    `<p><a href="/mobile/" target="_blank" rel="noopener">Open Greenpack Field ↗</a> · Locations reflect the last sync. Refresh after connecting the device.</p>
<div class="heading sub"><h2>Team devices</h2>${transport().manage ? actionButton("Pair phone", "fieldPair()", "border") : ""}</div>` +
    fleetTable(
      ["Team member", "Role", "Last sync", "Expires", ""],
      devices.map((d) => [
        esc(d.label),
        esc(d.kind),
        d.paired ? when(d.seen) : "Awaiting pairing",
        when(d.expires),
        transport().manage
          ? actionButton("Revoke", "fieldRemove(" + d.id + ",true)")
          : "",
      ]),
      "No paired devices.",
    ) +
    "<h2>Collections</h2>" +
    fleetTable(
      ["Pickup", "Assigned to", "Last GPS fix", "Recorded", "Proof"],
      jobs.map((j) => [
        `GP-${j.load_id} · ${esc(j.plate)}<br>${esc(j.customer)}`,
        esc(j.label),
        j.point
          ? `${j.point.lat.toFixed(5)}, ${j.point.lon.toFixed(5)} ±${Math.round(j.point.accuracy)} m<br>${when(j.point.captured)}<br>${actionButton("View track", "fieldTrace(" + j.id + ")")}`
          : "—",
        when(j.captured),
        j.completed
          ? actionButton("View proof", "fieldProof(" + j.id + ")")
          : actionButton("Release", "fieldRemove(" + j.id + ",false)"),
      ]),
      "No field assignments yet.",
    )
  );
}
async function fieldRequest(action, data) {
  const activeBranch = branch;
  const res = await fetch("/api?branch=" + branch, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, ...data }),
  });
  if (!res.ok) throw Error(await res.text());
  const result = await res.json();
  if (activeBranch !== branch) throw Error("Branch changed");
  return result;
}
function fieldForm(title, body, button, action, prepare = (x) => x) {
  show(title, body, button);
  modal.querySelector("form").onsubmit = async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector(".primary");
    btn.disabled = true;
    try {
      const data = prepare(Object.fromEntries(new FormData(e.target)));
      const result = await fieldRequest(action, data);
      modal.close();
      if (result.code)
        show(
          "Pair " + esc(data.label),
          `<p>Enter this code in Greenpack Field within 15 minutes. It works once.</p><h2>${result.code.match(/.{5}/g).join(" ")}</h2>`,
        );
      await sync();
    } catch (e) {
      notice(e.message);
    } finally {
      btn.disabled = false;
    }
  };
}
function fieldPair() {
  fieldForm(
    "Pair phone",
    field("label", "Team member or device name") +
      choose(
        "kind",
        "Role",
        opt("Driver", "Driver") + opt("Field staff", "Field staff"),
      ),
    "Create code",
    "field_pair",
  );
}
function fieldAssign() {
  const { devices, jobs } = session.fieldwork;
  const options = loads.filter(
    (l) => l.stage <= 1 && !jobs.some((j) => j.load_id === l.id),
  );
  if (!devices.some((d) => d.paired)) return notice("Pair a phone first");
  if (!options.length) return notice("Book an unassigned collection first");
  fieldForm(
    "Assign collection",
    choose(
      "device",
      "Team member",
      devices
        .filter((d) => d.paired)
        .map((d) => opt(d.id, d.label + " · " + d.kind))
        .join(""),
    ) +
      choose(
        "id",
        "Pickup",
        options
          .map((l) =>
            opt(l.id, "GP-" + l.id + " · " + l.plate + " · " + l.customer),
          )
          .join(""),
      ),
    "Assign",
    "field_assign",
    (v) => ({ id: +v.id, device: +v.device }),
  );
}
function fieldRemove(id, revoke) {
  fieldForm(
    revoke ? "Revoke this phone?" : "Release collection?",
    "<p>Sync any offline proof first. Pending submissions will be rejected. Revoking a phone releases all its open assignments.</p>",
    "Confirm",
    revoke ? "field_revoke" : "field_release",
    () => ({ id }),
  );
}
async function fieldProof(id) {
  try {
    const p = await fieldRequest("field_proof", { id });
    show(
      "GP-" + p.load + " · Collection proof",
      `<p>${esc(p.label)} · Signed by ${esc(p.signer)}<br>Captured ${new Date(p.captured).toLocaleString()}<br>Received ${new Date(p.received).toLocaleString()}</p><img style="width:100%" src="data:image/jpeg;base64,${p.photo}" alt="Pickup photo"><canvas style="width:100%" id="signature" width="780" height="340"></canvas>`,
    );
    const c = $("signature").getContext("2d");
    c.lineWidth = 5;
    c.lineCap = "round";
    for (const line of p.strokes) {
      c.beginPath();
      for (const [x, y] of line) c.lineTo(x * 780, y * 340);
      c.stroke();
    }
  } catch (e) {
    notice(e.message);
  }
}
async function fieldTrace(id) {
  try {
    const points = await fieldRequest("field_trace", { id });
    if (!points.length) return notice("No GPS records");
    show(
      "Collection track",
      '<div id="fieldMap" class="geobox"></div><p>Latest ' +
        points.length +
        " fixes · " +
        lengthKm(points) +
        " km along recorded points. Orange marks the last fix. Hover over a point for its time.</p>",
    );
    plot("fieldMap", points, false, false);
  } catch (e) {
    notice(e.message);
  }
}
