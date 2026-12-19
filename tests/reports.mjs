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
const add = async (n) => {
  await call(admin, api, {
    action: "branch",
    name: "BI " + stamp + " " + n,
    location: "Test",
  });
  return (await call(admin, api)).branches.at(-1).id;
};
const a = await add(1),
  b = await add(2),
  c = await add(3),
  d = await add(4);
const base = (id) => "/api?branch=" + id;
const profile = {
  action: "fin_profile",
  name: "Test",
  state: "RO-B", country: "RO", city: "SECTOR1", vat: true,
  address: "București",
  signatory: "Test",
  cui: "14399840",
};
await call(admin, base(c), profile);
const email = stamp + "@bi.test";
await call(admin, api, {
  action: "user",
  name: "BI analyst",
  email,
  password,
  memberships: [
    { branch: a, role: "Manager" },
    { branch: b, role: "Finance" },
    { branch: c, role: "Manager" },
    { branch: d, role: "Dispatcher" },
  ],
});
const analyst = await call("", "/auth", { email, password });
const read = (id, args = "", status = 200, cookie = analyst) =>
  call(cookie, base(id) + "&reports=true" + args, null, status);
const all = "&group=true";
const report = await read(a, all + "&start=2026-03-01&end=2026-03-31");
assert.deepEqual(
  report.sites.map((s) => s.id),
  [a, b, c],
);
assert.equal(report.excluded, 0);
assert.equal(report.prior, "2026-01-29");
assert.deepEqual(report.daily, []);
assert.deepEqual(report.aging, []);
assert.deepEqual(
  (await read(b)).sites.map((s) => s.id),
  [b],
);
assert.deepEqual(
  (await read(c, all)).sites.map((s) => s.id),
  [a, b, c],
);
assert.deepEqual(
  (await read(2, all, 200, admin)).sites.map((s) => s.id),
  [2],
);
await read(d, all, 403);
await read(d, "&source=All", 403);
await read(1, all, 403);
await read(a, "&start=2025-01-01&end=2026-01-02", 400);
await read(a, "&start=2026-02-01&end=2026-01-02", 400);
await read(a, "&end=2099-01-01", 400);
await read(a, "&source=All&offset=-2", 400);
await read(a, "&source=NoSuch", 400);
assert.deepEqual(await read(a, "&source=All"), []);
console.log("Passed role, currency, demo and date boundaries for reports");
// Exercise the same aggregation and rate code used by all six report tabs.
import vm from "node:vm";
const apiCode = fs.readFileSync("static/reports.js", "utf8");
const calc = vm.runInNewContext(apiCode + ";reporting");
const rows = [
  {
    day: "2026-03-01",
    metrics: { processed: 100, paper: 100, sales: 10000, bills: 2000 },
  },
  {
    day: "2026-03-02",
    metrics: {
      processed: 900,
      plastic: 400,
      residue: 450,
      loss: 50,
      sales: 90000,
      payroll: 40000,
      fuel: 5000,
      service: 3000,
    },
  },
];
const t = calc.total(rows);
assert.equal(t.yield, 50);
assert.equal(t.margin, 50);
assert.equal(t.perTon, 50000);
assert.equal(calc.total([]).yield, null);
assert.equal(calc.total([]).margin, null);
const g = calc.grouped(rows, "2026-03-01", "2026-03-07", "week");
assert.equal(g.length, 2);
assert.equal(g[0].to, "2026-03-01");
assert.equal(g[1].from, "2026-03-02");
assert.equal(g[1].to, "2026-03-07");
console.log(
  "Passed weighted rates, unavailable denominators and partial weeks",
);
