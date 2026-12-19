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
async function inbound() {
  const book = {
    action: "book",
    customer: "Test",
    plate: plate.toUpperCase(),
    site: "Depot",
    time: "2026-12-19T10:00",
    rate: 500,
  };
  await run(book);
  const current = (await run()).data.loads.at(-1).id;
  for (const stage of [0, 1, 2, 3])
    await run({
      action: "advance",
      stage,
      id: current,
      gross: 4000,
      tare: 3000,
    });
  return current;
}
const x = await inbound(),
  y = await inbound();
const output = (material, kg, grade = "PET") => ({
  material,
  kg,
  grade,
  bin: "A1",
});
const sort = {
  action: "advance",
  stage: 4,
  id: x,
  inspection: "Dry",
  outputs: [output(1, 700), output(4, 200, "Reject")],
  loss: 100,
  loss_reason: "Moisture",
};
await run({ ...sort, loss: 10 }, 400);
await run({ ...sort, loss_reason: "" }, 400);
await run(sort, 403, viewer);
await run(sort, 200, sorter);
await run(sort, 400);
const state = (
  await run({
    ...sort,
    id: y,
    loss: 0,
    outputs: [
      output(1, 900),
      { ...output(0, 100, "OCC"), held: true, reason: "Check" },
    ],
  })
).data.processing;
const a = state.units.find((u) => u.batch === x && u.material === 1),
  b = state.units.find((u) => u.batch === y && u.material === 1),
  residue = state.units.find((u) => u.material === 4),
  paper = state.units.find((u) => u.material === 0);
const pick = (u, kg = u.kg) => ({ id: u.id, kg });
const change = (action, u) => ({
  action,
  items: [pick(u)],
  bin: "B2",
  reason: "Verified",
});
const bale = {
  action: "bale",
  items: [pick(a, 300), pick(b, 200)],
  bin: "Bale yard",
  kg: 500,
};
await call(admin, api, bale, 400);
await run({ ...bale, kg: 450 }, 400);
await run({ ...bale, items: [pick(a, 300), pick(a, 200)] }, 400);
await run({ ...bale, items: [pick(residue)], kg: 200 }, 400);
await run(change("move", a));
const count = {
  ...change("count", a),
  bin: "B2",
  expected: a.kg,
  counted: 500,
};
await run(count, 200, sorter);
await run(change("release", a), 400);
await run({ ...count, counted: a.kg }, 200, sorter);
await run(change("release", a));
await run({ ...bale, items: [pick(a, 300), pick(residue)] }, 400);
await run(change("hold", a), 200, sorter);
await run(bale, 400);
await run(change("release", a), 403, sorter);
await run(change("release", a));
const bl = (await run(bale, 200, sorter)).data.processing.units[0];
assert.equal(bl.batch, null);
assert.equal(bl.remaining, 500);
await run({ action: "advance", id: x, stage: 5, destination: "Bypass" }, 400);
const shipment = (manifest, ...items) => ({
  action: "ship",
  buyer: "Plant",
  vehicle: "Truck",
  destination: "Port",
  manifest,
  items,
});
await run(shipment("a", pick(bl, 200)), 400);
await run(shipment("a", pick(paper)), 400);
await run(shipment("a", pick(bl)), 403, viewer);
const race = await Promise.all(
  ["a", "b"].map(
    async (m) =>
      (
        await fetch(url + path, {
          method: "POST",
          headers: { cookie: admin, "Content-Type": "application/json" },
          body: JSON.stringify(shipment(m, pick(bl))),
        })
      ).status,
  ),
);
assert.deepEqual(race.sort(), [200, 400]);
const sent = (await run()).data.processing.shipments[0];
await run(shipment(sent.manifest, pick(a, 100)), 409);
await run({ action: "receipt", id: sent.id, receipt: "POD" });
await run({ action: "receipt", id: sent.id, receipt: "Repeated" }, 400);
await run(shipment("part", pick(a, 100), pick(b, 700)));
await run(shipment("excess", pick(a, 301)), 400);
const sx = (await run(shipment("final-x", pick(a, 300), pick(residue)))).data;
assert.deepEqual(
  sx.loads.map((l) => l.stage),
  [6, 5],
);
await run(change("release", paper));
const final = (await run(shipment("final-y", pick(paper)))).data;
assert.deepEqual(
  final.loads.map((l) => l.stage),
  [6, 6],
);
assert(final.processing.units.every((u) => u.remaining === 0));
assert.equal(
  final.processing.shipments
    .flatMap((d) => d.items)
    .reduce((n, i) => n + i.kg, 0),
  1900,
);
const demo = (await call(admin, "/api?branch=2")).data;
assert.equal(
  demo.processing.units.reduce((n, u) => n + u.remaining, 0),
  demo.loads
    .filter((l) => l.stage === 5)
    .reduce((n, l) => n + l.gross - l.tare, 0),
);
console.log(
  "Passed sorting, hold, move, grade/weight rules, cross-branch denial, bale trace, duplicate dispatch race, receipt, split billing and migration reconciliation",
);
const reportPath = path + "&reports=true";
await call(viewer, reportPath, null, 403);
await call(sorter, reportPath + "&group=true", null, 403);
const report = await call(admin, reportPath);
const mass = (k) =>
  report.daily
    .filter((r) => r.day >= report.start)
    .reduce((n, r) => n + (r.metrics[k] || 0), 0);
assert.deepEqual(
  [
    "processed",
    "paper",
    "plastic",
    "residue",
    "loss",
    "outbound",
    "sentResidue",
  ].map(mass),
  [2000, 100, 1600, 200, 100, 1900, 200],
);
console.log("Passed reporting mass reconciliation after baling and dispatch");
