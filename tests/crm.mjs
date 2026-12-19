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
const booking = { action: "crm_accept", party, id: req.id, plate };
await run(booking, 403, user);
const state = await run(booking, 200, viewer);
assert(!JSON.stringify(state.crm).includes(enrol.email));
await run(booking, 400);
const id = state.crm.requests[0].load_id;
const gps = randomBytes(32).toString("hex");
await run({ action: "pair", name: "Tracker", key: gps, kind: "gps", plate });
const advance = (stage) =>
  run({
    action: "advance",
    id,
    stage,
    gross: 5000,
    tare: 4000,
    weights: [1000, 0, 0, 0, 0],
    destination: "Depot",
  });
await advance(0);
const sent = await fetch(url + "/telemetry", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    authorization: "Bearer " + gps,
  },
  body: JSON.stringify({
    lat: 46,
    lon: 23,
    speed: 10,
    measured: new Date().toISOString(),
  }),
});
assert.equal(sent.status, 200);
assert.equal((await client()).requests[0].gps.lat, 46);
await advance(1);
assert.equal((await client()).requests[0].gps, null);
for (const stage of [2, 3, 4, 5]) await advance(stage);
const invoice = {
  action: "fin_document",
  kind: "Collection",
  party,
  source: id,
  issued: today,
  due: next,
  delivery: "Depot",
  place: "RO-CJ",
  lines: [{ rate: 2100, code: "SERV" }],
};
await run({ ...invoice, party: other }, 400);
await run(invoice);
const doc = (await client()).invoices[0];
assert.equal(doc.total, 60500);
const transfer = {
  action: "transfer",
  id: doc.id,
  amount: 60500,
  day: today,
  reference: "CONF123",
};
await client(transfer, 400, alt);
const pending = await client(transfer);
assert.equal(pending.invoices[0].outstanding, 60500);
await client({ ...transfer, reference: "DUP" }, 400);
const bank = (
  await run({
    action: "fin_import",
    account: "Test",
    rows: [{ issued: today, amount: 60500, reference: "Bank Test" }],
  })
).books.bank[0];
const verify = {
  action: "crm_verify",
  party,
  id: pending.transfers[0].id,
  bank: bank.id,
};
await run(verify, 403, viewer);
await run({ ...verify, bank: 99999999 }, 400, user);
assert.equal((await client()).invoices[0].outstanding, 60500);
const paid = await run(verify, 200, user);
assert(paid.books.bank[0].payment);
await run(verify, 400);
assert.equal((await client()).invoices[0].outstanding, 0);
assert.equal((await client()).requests[0].stage, 7);
const ticket = (
  await client({ action: "complaint", subject: "Pickup", body: "Problem" })
).cases[0];
await client({ action: "reply", id: ticket.id, body: "Other" }, 403, alt);
await run(
  {
    action: "crm_reply",
    party,
    id: ticket.id,
    status: "Resolved",
    body: "Fixed",
  },
  200,
  user,
);
const reply = { action: "reply", id: ticket.id, body: "Thanks", close: true };
assert.equal((await client(reply)).cases[0].status, "Closed");
assert.equal(
  (await client({ ...reply, close: false })).cases[0].status,
  "Open",
);
assert.equal((await client(null, 200, alt)).invoices.length, 0);
await run({ action: "crm_note", party, body: "Internal CRM test note" });
assert(!JSON.stringify(await client()).includes("Internal CRM test note"));
await call(
  admin,
  api,
  { action: "crm_profile", party, contact: "Cross", phone: "555" },
  403,
);
const k2 = (await run({ ...create, reference: "AG-2" })).crm.contracts[0].id;
await client({ ...accept, id: k2 });
const pending2 = (await client({ ...request, id: k2 })).requests[0].id;
await run({ action: "crm_end", party, id: k2, reason: "Replaced" });
assert.equal(
  (await client()).requests.find((r) => r.id === pending2).status,
  "Declined",
);
await client({ ...request, id: k2 }, 400);
await run({ action: "crm_disable", party: other });
await client(null, 401, alt);
console.log(
  "Passed CRM customer isolation, contract, booking, live GPS, invoicing, bank verification, complaints and revocation",
  branch,
  now,
);
