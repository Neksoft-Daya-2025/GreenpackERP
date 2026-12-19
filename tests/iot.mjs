import { strict as assert } from "node:assert";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
const url = "http://127.0.0.1:8792";
const file = ".local/test-password";
if (!fs.existsSync(file))
  fs.writeFileSync(file, randomBytes(20).toString("hex"), { mode: 0o600 });
const password = fs.readFileSync(file, "utf8");
const api = "/api?branch=1";
async function call(cookie, path, body, expected = 200) {
  const response = await fetch(url + path, {
    method: body ? "POST" : "GET",
    headers: { cookie, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  assert.equal(response.status, expected, path + " " + text.slice(0, 100));
  return expected !== 200
    ? text
    : path === "/auth"
      ? response.headers.get("set-cookie").split(";")[0]
      : JSON.parse(text);
}
const admin = await call("", "/auth", {
  email: "admin@example.test",
  password,
});
const stamp = Date.now();
await call(admin, api, {
  action: "branch",
  name: "Yard " + stamp,
  location: "Test",
});
const branch = (await call(admin, api)).branches.at(-1).id;
const path = "/api?branch=" + branch;
const run = (v, s = 200, c = admin) => call(c, path, v, s);
const staff = async (role) => {
  const email = role + stamp + "@yard.test";
  await run({
    action: "user",
    name: role,
    email,
    password,
    memberships: [{ branch, role }],
  });
  return call("", "/auth", { email, password });
};
const sorter = await staff("Sorter"),
  viewer = await staff("Viewer");
const plate = "Truck" + stamp;
await run({ action: "vehicle", plate, capacity: 6000, driver: "Test" });
const operator = await staff("Weighbridge"),
  dispatcher = await staff("Dispatcher");
const key = randomBytes(32).toString("hex"),
  scale = randomBytes(32).toString("hex");
const bins = (cookie = admin, status = 200) =>
  call(cookie, path + "&iot=true", undefined, status);
const send = async (k, v, status = 200) => {
  const res = await fetch(url + "/telemetry", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + k,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ measured: new Date().toISOString(), ...v }),
  });
  assert.equal(res.status, status, await res.text());
};
import { execFileSync } from "node:child_process";
const gateway = (mode, token, input) =>
  execFileSync(process.env.TEST_GATEWAY || "target/debug/gateway", [mode], {
    input,
    env: {
      PORT: "8792",
      GP_DEVICE_KEY: token,
      GP_EMPTY_MM: "1100",
      GP_FULL_MM: "100",
    },
  });
const register = {
  action: "iot_pair",
  name: "B42",
  litres: 1100,
  threshold: 80,
  timeout: 15,
  site: "Test site",
  customer: "Test customer",
  material: "Paper",
  key,
};
await bins(viewer, 403);
await run(register, 403, dispatcher);
await run(register);
const bin = (await bins()).bins[0];
assert(!JSON.stringify(bin).includes(key));
assert.equal((await bins(operator)).bins.length, 0);
await send(key, { fill: 101 }, 400);
await send(key, { fill: 65, battery: -1 }, 400);
await send(key, { fill: 65, measured: "2024-01-01T00:00:00Z" }, 400);
const packet = { fill: 85, battery: 18, measured: new Date().toISOString() };
await send(key, packet);
await send(key, packet, 409);
await send(
  key,
  { fill: 40, measured: new Date(Date.now() - 10000).toISOString() },
  409,
);
gateway("bin", key, "MM,160,19\n");
assert.equal((await bins()).bins[0].fill, 94);
assert.equal((await call(admin, path + "&alarms=true")).count, 1);
await send(key, { fill: 79 });
const state = await bins(dispatcher);
assert.equal(state.alerts.length, 1);
assert.equal(state.alerts[0].peak, 94);
const ack = { action: "iot_ack", id: bin.id, alert: state.alerts[0].id };
await call(admin, api, ack, 400);
await run(ack, 200, dispatcher);
await run(ack, 400);
const book = {
  ...ack,
  action: "iot_book",
  plate: plate.toUpperCase(),
  rate: 600,
  time: new Date(Date.now() + 86400000).toISOString().slice(0, 16),
};
await run(book, 200, dispatcher);
await run(book, 400);
const id = (await bins()).alerts[0].load_id;
assert(id);
await send(key, { fill: 70 });
assert((await bins()).alerts[0].closed);
await send(key, { fill: 90 });
assert.equal((await bins()).alerts.length, 2);
await run({ action: "iot_retire", id: bin.id });
await send(key, { fill: 81 }, 403);
for (const stage of [0, 1]) await run({ action: "advance", id, stage });
await run({ action: "pair", key: scale, kind: "scale", name: "North scale" });
const device = (await bins(operator)).scales[0].id;
const arm = { action: "iot_arm", load: id, id: device, stage: 2 };
await run(arm, 403, dispatcher);
await run(arm, 200, operator);
await run(arm, 409);
await call(operator, "/auth", { action: "logout" });
assert.equal((await bins()).scales[0].load_id, null);
await run(arm);
const expires = (await bins()).scales[0].expires;
await run({ ...arm, action: "iot_cancel", expires });
await run(arm);
const weight = (kg, status = 200) =>
  send(scale, { kg, stable: true, automatic: true }, status);
await weight(5000);
assert.equal((await bins()).loads[0].stage, 2);
await weight(0);
await send(scale, { kg: 5000, stable: false, automatic: true }, 400);
await weight(5500);
assert.equal((await bins()).loads[0].stage, 3);
await weight(2100);
assert.equal((await bins()).loads[0].stage, 3);
await run({ ...arm, stage: 3 });
await weight(0);
await weight(6000);
assert.equal((await bins()).loads[0].stage, 3);
await run({ ...arm, stage: 3 });
gateway(
  "auto-scale",
  scale,
  "ST,GS,+0kg\nUS,GS,+900kg\nST,GS,+1800kg\nST,GS,+1801kg\n",
);
const result = (await run()).data.loads.at(-1);
assert.equal(result.gross, 5500);
assert.equal(result.tare, 1800);
assert.equal(result.stage, 4);
assert.equal((await bins()).tickets.length, 2);
console.log(
  "IoT alerts, access controls, booking, zero interlock, gross and tare passed",
  branch,
);
