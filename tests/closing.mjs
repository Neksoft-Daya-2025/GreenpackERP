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
  name: "Romania " + now,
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
const line = {
  description: "Sacks",
  code: "PET-01",
  quantity: 3000,
  price: 50000,
  rate: 2100,
  unit: "NOS",
};
const base = {
  action: "fin_document",
  kind: "Order",
  party,
  head: "Operating supplies",
  lines: [line],
  ...dates,
  delivery: "Depot",
  place: "RO-CJ",
};
await run(base, 403, viewer);
await call(admin, api, base, 400);
await run({ ...base, lines: [{ ...line, reverse: true }] }, 400);
const order = (await run(base, 200, user)).books.docs[0];
assert.equal(order.total, 181500);
assert.equal(order.integrated, 31500);
const step = {
  action: "fin_step",
  id: order.id,
  step: "Approved",
  note: "Approved",
};
await run(step, 403, user);
await run({ ...step, step: "Received" }, 400);
await run(step);
await run({ ...step, step: "Received", note: "GRN1" }, 200, user);
const billData = {
  ...step,
  ...dates,
  step: "Bill",
  reference: "V123",
  amount: order.total,
};
await run({ ...billData, amount: 55 }, 400);
const bill = (await run(billData)).books.docs[0];
await run(billData, 409);
const day = dates.issued;
const adj = {
  action: "fin_note",
  id: bill.id,
  line: 1,
  issued: day,
  kind: "Credit",
  reference: "CN1",
  reason: "Correction",
  amount: 10000,
};
await run({ ...adj, amount: 150001 }, 400);
assert.equal((await run(adj)).books.notes[0].total, -12100);
await run({ ...adj, kind: "Debit", amount: 1000, reference: "DN1" });
const pay = {
  action: "fin_payment",
  id: bill.id,
  issued: day,
  amount: 170610,
  reference: "P",
  method: "Bank",
};
await run({ ...pay, amount: 170611 }, 400);
const payment = (await run(pay)).books.payments[0].id;
await run({ ...adj, reference: "CN2" }, 400);
const row = { issued: day, amount: -170610, reference: "BANK-1" };
const imp = { action: "fin_import", account: "RO-TEST", rows: [row] };
const entry = (await run(imp)).books.bank[0];
assert.equal((await run(imp)).books.bank.length, 1);
await run({ ...imp, rows: [{ ...row, amount: 123 }] }, 400);
const close = {
  action: "fin_close",
  year: 2025,
  confirm: 2025,
  profit: -141000,
  inventory: 0,
};
await run(close, 403, user);
await run(close, 400);
const match = { action: "fin_match", id: entry.id, payment };
await call(admin, api, match, 400);
await run(match);
await run(match, 409);
await run({ ...match, action: "fin_unmatch" });
await run(match);
const locked = (await run(close)).books;
assert.equal(locked.closes[0].profit, -141000);
assert.equal(
  locked.journal.reduce((s, e) => s + e.amount, 0),
  0,
);
await run({ ...match, action: "fin_unmatch" }, 400);
await run({ ...adj, kind: "Debit", reference: "DN2" }, 400);
await run(base, 400);
const plate = "FI" + now;
await run({ action: "vehicle", plate, capacity: 5000, driver: "Test" });
const id = (
  await run({
    action: "book",
    plate,
    customer: "Trading House",
    site: "Depot",
    rate: 1250,
    time: "2026-04-01T11:00",
  })
).data.loads[0].id;
for (const stage of [0, 1, 2, 3, 4, 5])
  await run({
    action: "advance",
    stage,
    id,
    gross: 4000,
    tare: 2000,
    weights: [2000, 0, 0, 0, 0],
    destination: "Depot",
  });
const dispatch = (await run()).data.processing.shipments[0];
const sale = {
  ...base,
  issued: "2026-04-01",
  due: "2026-04-15",
  kind: "Sale",
  source: dispatch.id,
  lines: [{ ...line, stock: dispatch.items[0].unit, price: 2300 }],
};
const inv = (await run(sale)).books.docs[0];
assert.equal(inv.base, 4600000);
assert.equal(inv.integrated, 966000);
const correction = {
  ...adj,
  id: inv.id,
  reference: "RO-CR",
  issued: "2026-04-02",
};
await run(correction);
await run({ ...correction, kind: "Debit", reference: "RO-DB" });
const rate = {
  action: "fin_rate",
  source: dispatch.items[0].unit,
  cost: 50,
  nrv: 40,
  basis: "Invoice",
  issued: new Date().toISOString().slice(0, 10),
};
assert.equal((await run(rate)).books.rates[0].cost, 50);
const filing = {
  action: "fin_record",
  kind: "D300",
  start: "2026-04-01",
  months: 3,
  reference: "TEST-ONLY",
};
await run(filing, 403, user);
await run(filing);
await run({ ...filing, months: 1 }, 400);
await run({ ...correction, reference: "RO-2" }, 400);
await run({ ...filing, kind: "UBL", target: "D" + inv.id, reference: "DEMO" });
console.log("Passed Romanian finance controls on branch", branch);
const incoming = (
  await run({
    action: "book",
    plate,
    customer: "Test",
    site: "Depot",
    rate: 500,
    time: "2026-04-02T11:00",
  })
).data.loads.at(-1).id;
for (const stage of [0, 1, 2, 3, 4])
  await run({
    action: "advance",
    id: incoming,
    stage,
    gross: 4000,
    tare: 3000,
    inspection: "PET",
    outputs: [{ material: 1, kg: 1000, grade: "PET", bin: "A1" }],
    loss: 0,
  });
const source = (await run()).data.processing.units.find(
  (u) => u.batch === incoming,
).id;
await run({ ...rate, source, issued: "2025-12-31" }, 400);
await run({ ...rate, source });
const bale = (
  await run({
    action: "bale",
    items: [{ id: source, kg: 300 }],
    kg: 300,
    bin: "B2",
  })
).data.processing.units.find((u) => !u.batch);
const shipped = await run({
  action: "ship",
  buyer: "Customer",
  destination: "Depot",
  vehicle: "Truck",
  manifest: "SHIP",
  items: [{ id: bale.id, kg: 300 }],
});
assert.equal(
  shipped.books.moves
    .filter((m) => m.source === source)
    .reduce((s, m) => s + m.kg, 0),
  700,
);
console.log("Passed bale valuation and stock attribution");
const report = async (start, end) =>
  call(user, path + "&reports=true&start=" + start + "&end=" + end);
const priorYear = await report("2025-01-01", "2025-12-31");
assert.equal(priorYear.daily[0].metrics.bills, 141000);
assert.equal(priorYear.daily[0].metrics.payments, 170610);
assert.deepEqual(priorYear.aging, []);
const april = await report("2026-04-01", "2026-04-01");
assert.equal(april.daily[0].metrics.sales, 4600000);
assert.equal(april.aging[0].amount, 5566000);
assert.equal(april.aging[0].bucket, 0);
assert.equal((await report("2026-04-01", "2026-05-01")).aging[0].bucket, 1);
console.log("Passed report date cutoffs, signed adjustments and aging");
const sourceRows = await call(
  user,
  path + "&reports=true&start=2026-04-01&end=2026-04-30&source=Invoice",
);
assert.equal(sourceRows.length, 1);
assert.equal(sourceRows[0].quantity, inv.base);
assert.equal(sourceRows[0].reference, inv.number);
