import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
const url = "http://127.0.0.1:8792",
  password = fs.readFileSync(".local/test-password", "utf8");
let cookie = "";
async function request(path, body, status = 200, key) {
  const r = await fetch(url + path, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      ...(key ? { Authorization: "Bearer " + key } : { cookie }),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  assert.equal(
    r.status,
    status,
    (body?.action || path) + " " + text.slice(0, 120),
  );
  if (path === "/auth") cookie = r.headers.get("set-cookie").split(";")[0];
  return r.ok ? JSON.parse(text) : null;
}
const api = (v, s) => request("/api?branch=1", v, s);
const admin = "admin@example.test";
await request("/auth", { email: admin, password });
const now = Date.now(),
  plate = "PG" + now,
  day = "2026-01-01";
await api({ action: "vehicle", driver: "Initial", plate, capacity: 5000 });
const driver = {
  action: "driver",
  name: "Driver",
  phone: "123",
  licence: "LIC" + now,
  expiry: "2030-01-01",
  active: true,
};
const driver_id = (await api(driver)).transport.drivers[0].id;
await api({ action: "assign", plate, driver_id });
const fuel = {
  action: "fuel",
  plate,
  km: 4500,
  litres: 48.5,
  cost: 5000.32,
  station: "Pump",
  day,
};
assert.equal((await api(fuel)).transport.fuel[0].cost, 5000.32);
await api(fuel, 400);
const job = (await api({ action: "service", job: "Brakes", plate, due: day }))
  .transport.service[0];
const work = { action: "work", plate, id: job.id, status: "In service" };
await api(work);
const book = {
  action: "book",
  plate,
  site: "A",
  time: day + "T10:30",
  customer: "Test",
  rate: 500,
};
await api(book, 400);
await api({ ...work, status: "Completed", cost: 100.25, notes: "Done" });
const route = {
  action: "route",
  plate,
  name: "Depot loop",
  day,
  stops: [
    { name: "A", lat: 18.5, lon: 73.85 },
    { name: "B", lat: 18.55, lon: 73.9 },
  ],
};
const trip = (await api(route)).transport.routes[0];
const progress = {
  action: "progress",
  id: trip.id,
  plate,
  status: "Planned",
  progress: 0,
};
await api(progress);
await api(book, 400);
await api({ ...progress, status: "Driving" });
await api({ ...progress, status: "Driving" }, 400);
await api({ ...progress, status: "Driving", progress: 1 });
const id = (await api(book)).data.loads.at(-1).id;
await api({ action: "assign", plate, driver_id: null }, 400);
const advance = { action: "advance", id };
for (let stage of [0, 1]) await api({ ...advance, stage });
const gps = randomBytes(32).toString("hex"),
  scale = randomBytes(32).toString("hex");
await api({ action: "pair", kind: "gps", name: "GPS", plate, key: gps });
await api({ action: "pair", kind: "scale", name: "Scale", key: scale });
const send = (key, data, s) => request("/telemetry", data, s, key);
const position = {
  lat: 18.52,
  lon: 73.86,
  speed: 22,
  measured: new Date().toISOString(),
};
await send(gps, position);
await send(gps, position, 409);
await send(gps, { ...position, lat: 92 }, 400);
const weight = { measured: new Date().toISOString(), stable: true, kg: 6000 };
await send(scale, { ...weight, stable: false }, 400);
await send(scale, { ...weight, measured: "2020-01-01T00:00:00Z" }, 400);
await send(scale, weight);
const devices = (await api()).transport.devices;
const tracker = devices.find((d) => d.plate === plate);
assert.equal(tracker.points[0].lat, 18.52);
assert(!("secret" in tracker));
const reading = devices.at(-1).points[0].id;
await api({ ...advance, stage: 2, gross: 4200, reading }, 400);
await api({ ...advance, stage: 2, reading });
await api({ ...advance, stage: 3, reading }, 400);
await send(scale, { ...weight, kg: 2000, measured: new Date().toISOString() });
const tare = (await api()).transport.devices.at(-1).points[0].id;
const result = (
  await api({ ...advance, stage: 3, reading: tare })
).data.loads.at(-1);
assert.equal(result.gross - result.tare, 4000);
assert(
  result.gross_source.includes("Scale") && result.tare_source.includes("Scale"),
);
function bridge(mode, key, input) {
  return execFileSync("./target/debug/gateway", [mode], {
    env: { ...process.env, PORT: "8792", GP_DEVICE_KEY: key },
    input,
    encoding: "utf8",
  });
}
const t = new Date().toISOString();
const sentence =
  "GPRMC," +
  t.slice(11, 23).replaceAll(":", "") +
  ",A,1831.20,N,07351.60,E,015.0,000.0," +
  t.slice(2, 10).split("-").reverse().join("") +
  ",,,A";
const crc = [...sentence]
  .reduce((a, c) => a ^ c.charCodeAt(0), 0)
  .toString(16)
  .padStart(2, "0");
assert.equal(
  bridge("gps", gps, "$" + sentence + "*" + crc + "\n"),
  "Accepted\n",
);
assert.equal(
  bridge("scale", scale, "US,GS,+5000kg\nST,GS,+5000kg\nST,GS,+5000kg\n"),
  "Accepted\n",
);
assert.equal(
  (await api()).transport.devices.find((d) => d.id === tracker.id).points
    .length,
  2,
);
await api({ action: "revoke", id: tracker.id });
await send(gps, position, 403);
const email = now + "@fleet.test";
await api({
  action: "user",
  email,
  password,
  name: "Read only",
  memberships: [{ branch: 1, role: "Viewer" }],
});
await request("/auth", { email, password });
const viewer = (await api()).transport;
assert(
  !viewer.drivers && !viewer.fuel && !viewer.routes && !viewer.devices.length,
);
await api(fuel, 403);
await api(driver, 403);
console.log(
  "Passed driver, service lock, fuel, route, device authentication, scale capture, replay, permission and revocation checks",
);
