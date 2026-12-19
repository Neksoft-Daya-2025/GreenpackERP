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
const now = Date.now();
await call(admin, api, {
  action: "branch",
  name: "Environment " + now,
  location: "West",
});
const branch = (await call(admin, api)).branches.at(-1).id;
const path = "/api?branch=" + branch;
const run = (v, status = 200, c = admin) => call(c, path, v, status);
const staff = async (role) => {
  const email = role + now + "@accounts.test";
  await run({
    action: "user",
    name: role,
    email,
    password,
    memberships: [{ branch, role }],
  });
  return call("", "/auth", { email, password });
};
const user = await staff("Finance"),
  officer = await staff("Compliance"),
  viewer = await staff("Viewer"),
  dispatcher = await staff("Dispatcher");
const { today: day } = (await run()).environment,
  year = Number(day.slice(0, 4));
assert.equal((await run(null, 200, viewer)).environment, null);
assert.equal((await run(null, 200, officer)).books, null);
const p = {
  action: "env_permit",
  reference: "CJ/2025",
  authority: "Test authority",
  owner: "Manager",
  site: "Test yard",
  scope: "Both",
  issued: year - 1 + "-01-01",
  review: year + 1 + "-01-01",
  codes: ["150101", "191201", "150110*"],
};
await run(p, 403, viewer);
await run(p, 403, user);
await run({ ...p, codes: ["999999"] }, 400);
const permit = (await run(p, 200, officer)).environment.permits[0].id;
const policy = { action: "env_strict", strict: true };
await run(policy, 403, officer);
await run(policy);
const plate = "EC" + now;
await run({ action: "vehicle", plate, capacity: 4000, driver: "Test" });
const load = (
  await run({
    action: "book",
    plate,
    customer: "Factory",
    site: "Depot",
    rate: 500,
    time: day + "T08:00",
  })
).data.loads[0].id;
const advance = {
  action: "advance",
  id: load,
  stage: 0,
  gross: 3000,
  tare: 2000,
};
await run(advance, 400);
const doc = {
  action: "env_doc",
  permit,
  day,
  code: "150101",
  kg: 1100,
  reference: "IN1",
  load,
  purpose: "Colectare",
  carrier: "Test carrier",
  delegate: "Test",
  licence: "L1",
  otherPermit: "P1",
  licenceEnd: year + 1 + "-01-01",
  route: "Depot - Yard",
  basis: "Paper packaging",
  frequency: "Monthly",
  operation: "Collection",
  organisation: "Test yard",
};
await call(admin, api, doc, 400);
await run(doc, 403, dispatcher);
await run({ ...doc, code: "150110*" }, 400);
await run({ ...doc, code: "150102" }, 400);
await run({ ...doc, licenceEnd: "2019-01-01" }, 400);
await run(
  { ...doc, day: year + 2 + "-01-01", licenceEnd: year + 3 + "-01-01" },
  400,
);
const inbound = (await run(doc, 200, officer)).environment.docs[0];
await run(doc, 409);
const proof = {
  action: "env_confirm",
  id: inbound.id,
  day,
  proof: "Signed original",
};
await run(proof, 400);
for (const stage of [0, 1, 2, 3, 4])
  await run({
    ...advance,
    stage,
    inspection: "Paper",
    outputs: [{ material: 0, grade: "OCC", kg: 1000, bin: "A1" }],
    loss: 0,
  });
const weighed = await run(proof);
assert.equal(weighed.environment.docs[0].actual, 1000);
const unit = weighed.data.processing.units[0].id;
const ship = {
  action: "ship",
  manifest: "M1",
  buyer: "Paper mill",
  destination: "Cluj",
  vehicle: plate,
  items: [{ id: unit, kg: 1000 }],
};
await run(ship, 400);
const out = {
  ...doc,
  load: null,
  unit,
  code: "191201",
  manifest: ship.manifest,
  vehicle: plate,
  party: ship.buyer,
  address: ship.destination,
  kg: 1000,
  purpose: "Valorificare",
  operation: "R3",
  reference: "OUT1",
};
const outbound = (await run(out)).environment.docs.find((d) => d.unit === unit);
await run({ ...ship, items: [{ id: unit, kg: 900 }] }, 400);
await run({ ...ship, vehicle: "Wrong" }, 400);
const delivered = (await run(ship)).data.processing.shipments[0].id;
await run({ ...proof, id: outbound.id });
const target = (
  await run({
    action: "env_target",
    year,
    stream: "Paper",
    codes: ["191201"],
    placed: 1200,
    rate: 7500,
    basis: "Contract",
  })
).environment.targets[0].id;
const credit = {
  action: "env_credit",
  doc: outbound.id,
  target,
  kg: 800,
  day,
  evidence: "CERT-1",
  operation: "R3",
};
await run(credit, 400);
await run({ action: "receipt", id: delivered, receipt: "POD" });
await run(credit);
await run({ ...credit, evidence: "over", kg: 201 }, 400);
const results = await Promise.all(
  ["CERT-2", "CERT-3"].map(
    async (evidence) =>
      (
        await fetch(url + path, {
          method: "POST",
          headers: { cookie: admin, "Content-Type": "application/json" },
          body: JSON.stringify({ ...credit, evidence, kg: 200 }),
        })
      ).status,
  ),
);
assert.deepEqual(results.sort(), [200, 400]);
const task = (
  await run({
    action: "env_task",
    permit,
    title: "Monthly inspection",
    due: day,
    months: 1,
    owner: "Officer",
    regulator: "Permit",
  })
).environment.tasks[0];
const done = { action: "env_complete", id: task.id, proof: "Report A" };
assert.equal((await run(done)).environment.tasks.length, 2);
await run(done, 400);
const fee = {
  action: "env_afm",
  period: year - 1 + "-12-01",
  category: "Waste purchase",
  reference: "B1",
  memo: "Test",
  basis: 12345,
  rate: 200,
};
assert.equal((await run(fee, 200, user)).environment.afm[0].amount, 247);
await run({ ...fee, category: "Per kg", rate: 200, reference: "B2", basis: 5 });
assert.deepEqual((await run(null, 200, dispatcher)).environment.afm, []);
const fileReturn = {
  action: "env_file",
  period: fee.period,
  total: 1247,
  reference: "SIM-ONLY",
};
await run(fileReturn, 403, user);
await run({ ...fileReturn, total: 1000 }, 400);
await run(fileReturn);
await run({ ...fee, reference: "LOCKED" }, 400);
await run({
  action: "env_review",
  id: permit,
  review: year + 2 + "-01-01",
  proof: "Test visa",
});
await run(
  { action: "env_suspend", id: permit, reason: "Suspended" },
  403,
  officer,
);
await run({ action: "env_suspend", id: permit, reason: "Suspended" });
console.log("Passed compliance checks on branch", branch);
