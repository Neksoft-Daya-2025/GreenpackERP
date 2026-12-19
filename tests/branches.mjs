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
const action = await call("", api, null, 401);
const root = {
  action,
  email: "admin@example.test",
  name: "Test Admin",
  password,
};
const admin = await call("", "/auth", root);
await call("", "/auth", { ...root, action: "setup" }, 403);
const stamp = Date.now();
const branch = { action: "branch", name: "Test " + stamp, location: "Bucharest" };
await call(admin, api, branch);
const state = await call(admin, api);
const other = state.branches.at(-1).id;
const demo = await call(admin, "/api?branch=2");
assert.equal(demo.data.loads.length, 256);
const staff = {
  action: "user",
  name: "Staff",
  email: stamp + "@example.test",
  password,
  enabled: true,
  memberships: [
    { branch: 1, role: "Dispatcher" },
    { branch: 2, role: "Viewer" },
  ],
};
const account = (await call(admin, api, staff)).users.find(
  (u) => u.email === staff.email,
);
const cookie = await call("", "/auth", { email: staff.email, password });
await call(cookie, "/api?branch=" + other, null, 403);
await call(cookie, "/api?branch=" + other, branch, 403);
await call(cookie, api, branch, 403);
await call(cookie, api, { ...staff, id: account.id }, 403);
const viewer = await call(cookie, "/api?branch=2");
assert(
  !("rate" in viewer.data.loads[0]) && !("reference" in viewer.data.loads[0]),
);
assert.equal(viewer.users.length, 0);
assert.equal(viewer.branches.length, 2);
const plate = "TEST" + stamp;
const vehicle = { action: "vehicle", plate, capacity: 9000, driver: "Test" };
await call(cookie, "/api?branch=2", vehicle, 403);
await call(cookie, api, vehicle);
const book = {
  action: "book",
  customer: "Example",
  site: "Depot",
  time: "2026-12-18T12:00",
  plate,
  rate: 1500,
};
const results = await Promise.all(
  [1, 2].map(() =>
    fetch(url + api, {
      method: "POST",
      headers: { cookie, "Content-Type": "application/json" },
      body: JSON.stringify(book),
    }),
  ),
);
assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
const load = (await call(cookie, api)).data.loads.at(-1);
const next = {
  action: "advance",
  id: load.id,
  gross: 8000,
  tare: 3000,
  weights: [1000, 1000, 1000, 1000, 1000],
  destination: "Depot",
  reference: "Paid",
};
await call(admin, "/api?branch=" + other, { ...next, stage: 0 }, 400);
for (let stage = 0; stage < 7; stage++) {
  if (stage > 1) await call(cookie, api, { ...next, stage }, 403);
  const updated = await call(stage < 2 ? cookie : admin, api, {
    ...next,
    stage,
  });
  assert.equal(updated.data.loads.at(-1).stage, stage + 1);
}
await call(admin, api, { ...staff, id: account.id, enabled: false });
await call(cookie, api, null, 401);
await call("", "/auth", { email: staff.email, password }, 401);
await call(admin, "/auth", { action: "logout" });
await call(admin, api, null, 401);
console.log(
  "Passed login, role and branch isolation, duplicate booking race, full workflow, disable and logout",
);
