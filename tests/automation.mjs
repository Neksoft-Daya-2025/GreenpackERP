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
    : path.endsWith("/auth")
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
  name: "CRM " + now,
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
  viewer = await staff("Dispatcher");
const digits = String(10000000 + branch);
const control =
  (([...digits]
    .reverse()
    .reduce((n, x, i) => n + Number(x) * Number("235712357"[i]), 0) *
    10) %
    11) %
  10;
const firm = {
  action: "fin_profile",
  name: "Test yard",
  state: "RO-CJ",
  address: "Str. Fabricii 1",
  signatory: "Test",
  cui: digits + control,
  country: "RO",
  city: "Cluj-Napoca",
  vat: true,
};
const dates = { issued: "2025-11-01", due: "2025-11-10" };
await run(firm, 403, user);
await run({ ...firm, cui: "123" }, 400);
await run(firm);
assert.equal((await run(null, 200, viewer)).books, null);
const party = (
  await run({
    ...firm,
    action: "fin_party",
    name: "Trading House",
    cui: "1590082",
    state: "RO-BV",
    type: "Both",
  })
).books.parties[0].id;
const other = (
  await run({
    ...firm,
    action: "fin_party",
    type: "Customer",
    name: "Separate Org",
    cui: "14399840",
  })
).books.parties[0].id;
const auth = "/portal/auth",
  endpoint = "/portal/api";
const enrol = {
  action: "crm_enrol",
  party,
  contact: "Client",
  phone: "123",
  email: now + "@portal.test",
  password,
};
await run(enrol, 403, user);
await run(enrol);
const second = { ...enrol, party: other, email: "other" + enrol.email };
await run(second);
const signin = async (body) => call("", auth, body);
const token = await signin(enrol),
  alt = await signin(second);
const client = (v, status = 200, cookie = token) =>
  call(cookie, endpoint, v, status);
await client(null, 401, admin);
await call(token, path, null, 401);
assert.deepEqual(await client(), { temporary: true });
const rotate = {
  action: "password",
  current: password,
  password: password + "-new",
};
await client({ action: "complaint" }, 403);
await client(rotate);
await client(rotate, 200, alt);
const today = (await client()).today;
const next = new Date(Date.now() + 86400000 * 3).toISOString().slice(0, 10);
const create = {
  action: "crm_contract",
  party,
  reference: "AG-1",
  starts: today,
  ends: next,
  rate: 500,
  terms: "Terms",
  material: "Paper",
  site: "Depot",
};
const contract = (await run(create)).crm.contracts[0].id;
const request = {
  action: "request",
  id: contract,
  kg: 1000,
  time: next + "T10:00",
  note: "Gate A",
};
await client(request, 400);
const accept = { action: "accept", id: contract, confirmed: true };
await client(accept, 400, alt);
await client(accept);
await client({ ...request, time: "2021-01-01T10:00" }, 400);
const req = (await client(request)).requests[0];
await client(request, 409);
await client({ action: "cancel", id: req.id }, 400, alt);
assert.equal((await client(null, 200, alt)).requests.length, 0);
const plate = "TR" + now;
await run({ action: "vehicle", plate, capacity: 6000, driver: "Test" });
const plan = (cookie = admin, status = 200) =>
  call(cookie, path + "&automation=true", null, status);
const apply = (r) => ({
  action: "automation_apply",
  key: r.key,
  plate: r.plate,
});
await plan(user, 403);
const initial = await plan(viewer);
assert(!initial.forecast.values);
assert.equal(initial.requests[0].plate, plate);
const proposal = apply(initial.requests[0]);
await run(proposal, 403, user);
await call(admin, api, proposal, 400);
await run(proposal, 200, viewer);
assert.equal((await plan()).requests.length, 0);
await run(proposal, 400);
const spare = "SP" + now;
await run({ action: "vehicle", plate: spare, capacity: 7200, driver: "Mara" });
const route = {
  action: "route",
  plate: spare,
  day: next,
  name: "Test loop",
  stops: [0, 3, 1, 2, 4].map((i) => ({
    name: "Stop " + i,
    lat: 44,
    lon: 26 + i / 10,
  })),
};
await run(route);
const r = (await plan()).routes[0];
assert(r.after < r.before);
await run(apply(r), 403, user);
const changed = await run(apply(r));
assert.deepEqual(
  changed.transport.routes[0].stops.map((s) => s.name),
  [0, 1, 2, 3, 4].map((i) => "Stop " + i),
);
await run(apply(r), 400);
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
assert(Number.isInteger(branch) && /^SP\d+$/.test(spare));
execFileSync(
  process.env.PSQL || homedir() + "/.greenpack/bin/psql",
  [
    "-h",
    process.cwd() + "/.local/socket",
    "-U",
    "postgres",
    "-d",
    "gp_test",
    "-v",
    "ON_ERROR_STOP=1",
  ],
  {
    input: `
SET TIME ZONE 'Europe/Bucharest';
INSERT INTO service(branch,plate,due,job,status,finished) SELECT ${branch},'${spare}',current_date-d,'Inspection','Completed',current_date-d FROM unnest(array[70,40,10]) d;
INSERT INTO fuel(branch,plate,day,km,litres,cost,station) SELECT ${branch},'${spare}',current_date-d,10000-d*20,30,100,'Test' FROM unnest(array[20,10,0]) d;
INSERT INTO loads(branch,plate,customer,site,time,rate,stage,gross,tare,weights,destination,reference,received)
 SELECT ${branch},'${spare}','Test','Yard',current_date-d,100,4,2000+d%7*10,1000,ARRAY[0,0,0,0,0],'','',current_date-d FROM generate_series(1,56) d;`,
  },
);
const full = await plan();
assert.equal(full.forecast.values.length, 7);
assert.equal(full.forecast.mae, 0);
const m = full.service.find((v) => v.plate === spare);
assert.equal(m.daily, 20);
assert.equal(m.month, 10600);
assert.equal(m.prediction.interval, 30);
assert(m.key);
const result = await run(apply(m));
assert(
  result.transport.service.some(
    (v) => v.job === "inspection" && v.status === "Planned",
  ),
);
await run(apply(m), 400);
console.log("Automation passed. Test branch", branch);
