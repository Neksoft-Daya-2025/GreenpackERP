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
  name: "Finance " + now,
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
  state: "RO-B", country: "RO", city: "SECTOR1", vat: true,
  address: "București",
  signatory: "Test",
  cui: digits + control,
};
const dates = { issued: "2026-04-01", due: "2026-04-10" };
await run(firm, 403, user);
await run({ ...firm, country: "DE" }, 400);
await run(firm);
assert.equal((await run(null, 200, viewer)).books, null);
const party = (
  await run({
    ...firm,
    action: "fin_party",
    name: "Trading House",
    cui: "1590082",
    state: "RO-CJ",
    type: "Both",
  })
).books.parties[0].id;
const line = {
  description: "Sacks",
  code: "1234",
  quantity: 3000,
  price: 50000,
  rate: 1800,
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
  place: "RO-B",
};
await run(base, 403, viewer);
await call(admin, api, base, 400);
const order = (await run(base, 200, user)).books.docs[0];
assert.equal(order.total, 177000);
assert.equal(order.integrated, 27000);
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
const pay = {
  action: "fin_payment",
  issued: dates.issued,
  id: bill.id,
  method: "Bank",
  reference: "PAY1",
  amount: 70000,
};
await run(pay);
await run(pay, 409);
await run({ ...pay, reference: "PAY2", amount: 107001 }, 400);
const race = await Promise.all(
  ["PAY3", "PAY4"].map(
    async (reference) =>
      (
        await fetch(url + path, {
          method: "POST",
          headers: { cookie: admin, "Content-Type": "application/json" },
          body: JSON.stringify({ ...pay, reference, amount: 107000 }),
        })
      ).status,
  ),
);
assert.deepEqual(race.sort(), [200, 400]);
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
  kind: "Sale",
  source: dispatch.id,
  lines: [{ ...line, stock: dispatch.items[0].unit, price: 2300 }],
};
const inv = (await run(sale)).books.docs[0];
assert.equal(inv.base, 4600000);
assert.equal(inv.integrated, 828000);
await run(sale, 409);
const service = (await run({ ...base, kind: "Collection", source: id })).books
  .docs[0];
assert.equal(service.base, 250000);
assert(service.number.endsWith("0000002"));
await run({ action: "advance", stage: 6, id, reference: "duplicate" }, 400);
const paid = await run({
  ...pay,
  id: service.id,
  amount: service.total,
  reference: "AR1",
});
assert.equal(paid.data.loads[0].stage, 7);
const rev = {
  ...pay,
  action: "fin_reverse",
  id: service.id,
  reference: "REV1",
  payment: paid.books.payments[0].id,
};
await run(rev, 403, user);
const final = await run(rev);
assert.equal(final.data.loads[0].stage, 6);
assert(!("reference" in (await run(null, 200, viewer)).data.loads[0]));
assert.equal(final.books.docs.find((d) => d.id === bill.id).paid, bill.total);
for (const entry of final.books.journal) {
  assert.equal(
    final.books.journal
      .filter((j) => j.ref === entry.ref)
      .reduce((a, j) => a + j.amount, 0),
    0,
  );
}
assert.equal(
  final.books.journal.reduce((n, j) => n + j.amount, 0),
  0,
);
await run(rev, 400);
console.log(
  "Passed profile permissions, order approval, receipt, vendor matching, simultaneous payments, dispatch sale, TVA, collection settlement, reversal and ledger balance",
);
