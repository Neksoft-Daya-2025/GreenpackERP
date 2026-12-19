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
  name: "Payroll " + now,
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
await run(firm);
const hr = await staff("HR"),
  payroll = await staff("Payroll"),
  manager = await staff("Manager"),
  finance = await staff("Finance");
const hire = {
  action: "hr_hire",
  name: "Synthetic Worker",
  staff: "HR1",
  department: "Sorting",
  job: "Operator",
  cor: "961101",
  contract: "CIM-001",
  hired: "2026-10-01",
  annual: 21,
  medical: "2027-06-01",
  safety: "2027-06-01",
  salary: 432500,
  hours: 8,
  reges: "TEST-REGES",
};
await run(hire, 403, manager);
await run(hire, 403, payroll);
await run({ ...hire, annual: 19 }, 400, hr);
const employee = (await run(hire, 200, hr)).hr.people[0].id;
await run(hire, 409);
const period = "2026-10-01";
const time = {
  action: "hr_time",
  employee,
  kind: "Plan",
  start: period,
  end: "2026-10-31",
  from: "08:00",
  to: "16:30",
  pause: 30,
  weekdays: true,
  note: "Day shift",
};
await call(admin, api, time, 400);
assert.equal((await run(time, 200, hr)).hr.time.length, 22);
await run(time, 400, hr);
const leave = {
  action: "hr_leave",
  employee,
  kind: "Annual",
  start: "2026-10-02",
  end: "2026-10-05",
  reference: "Request 1",
};
await run(leave, 400, hr);
const options = { primary: true, dependants: 0, children: 0, relief: true };
const prepare = {
  action: "hr_prepare",
  period,
  reviewed: true,
  inputs: { [employee]: options },
};
await run(prepare, 400, hr);
const attendance = { ...time, kind: "Actual" };
await run(attendance, 200, hr);
const prepared = (await run(prepare, 200, hr)).hr.runs[0];
assert.equal(prepared.gross, 432500);
assert.equal(prepared.net, 269900);
await run(prepare, 400);
await run({ ...time, from: "18:00", to: "19:00" }, 400);
await run(
  { action: "hr_void", id: prepared.id, reason: "Test correction" },
  200,
  hr,
);
const second = (await run(prepare)).hr.runs[0];
const post = { action: "hr_post", id: second.id, confirmed: true };
await run(post, 400);
await run(post, 403, hr);
await run(post, 200, payroll);
await run(post, 400, payroll);
const settled = {
  action: "hr_proof",
  kind: "Salaries",
  id: second.id,
  day: "2026-11-05",
  reference: "TEST-PAY",
};
await run(settled, 200, payroll);
await run(settled, 409, payroll);
await run({ ...settled, kind: "D112", reference: "TEST-D112" }, 200, payroll);
await run({ ...settled, kind: "Taxes", reference: "TEST-TAX" }, 200, payroll);
const publicState = await run(null, 200, finance);
assert.equal(publicState.hr, null);
assert(!JSON.stringify(publicState).includes("Synthetic Worker"));
assert.equal(
  publicState.books.journal.reduce((s, j) => s + j.amount, 0),
  0,
);
assert.equal(
  publicState.books.journal.find((r) => r.account === "Payroll expense").amount,
  441800,
);
assert.equal((await run(null, 200, manager)).hr, null);
assert.equal((await run(null, 200, hr)).books, null);
const request = { ...leave, start: "2026-11-27", end: "2026-12-02" };
const l = (await run(request, 200, hr)).hr.leave[0];
assert.equal(l.days, 2);
await run(
  {
    action: "hr_decide",
    id: l.id,
    status: "Approved",
    reference: "Test decision",
  },
  200,
  hr,
);
await run(
  {
    ...time,
    start: "2026-11-26",
    end: "2026-11-26",
    from: "22:00",
    to: "06:00",
    pause: 0,
  },
  400,
);
await run({
  ...time,
  start: "2026-11-25",
  end: "2026-11-25",
  from: "22:00",
  to: "06:00",
  pause: 0,
});
await run(
  {
    ...time,
    start: "2026-11-26",
    end: "2026-11-26",
    from: "05:00",
    to: "09:00",
    pause: 0,
  },
  400,
);
await run({ ...request, start: "2026-11-02", end: "2026-12-21" }, 400);
await run(
  {
    action: "hr_terms",
    employee,
    effective: "2026-11-01",
    salary: 650000,
    hours: 8,
    reference: "Act 2",
  },
  200,
  hr,
);
console.log(
  "Passed HR restrictions, roster, leave, payroll, posting and reconciliation on branch",
  branch,
);
const allowance = {
  action: "hr_allowance",
  employee,
  year: 2026,
  granted: 5,
  carry: 2,
  reference: "Approved proration",
};
assert.equal((await run(allowance, 200, hr)).hr.allowances[0].carry, 2);
await run({ ...allowance, granted: 1, carry: 0 }, 400, hr);
await run({ ...request, start: "2026-12-03", end: "2026-12-11" }, 400, hr);
const batch = publicState.books.payrollPayments.find(
  (p) => p.kind === "Salaries",
);
assert.equal(batch.amount, -269900);
const bank = (
  await run({
    action: "fin_import",
    account: "RO-TEST",
    rows: [{ issued: "2026-11-05", amount: -269900, reference: "TEST-PAY" }],
  })
).books.bank[0];
const match = { action: "fin_match", id: bank.id, payment: batch.id };
await run(
  {
    ...match,
    payment: publicState.books.payrollPayments.find((p) => p.kind === "Taxes")
      .id,
  },
  400,
  finance,
);
assert.equal((await run(match, 200, finance)).books.bank[0].payment, batch.id);
await run({ ...match, action: "fin_unmatch" });
await run(match);
console.log("Passed verified leave allowance and payroll bank reconciliation");
const summaryPath = path + "&reports=true&start=2026-10-01&end=2026-10-31";
await call(hr, summaryPath, null, 403);
await call(payroll, summaryPath, null, 403);
const summary = await call(finance, summaryPath);
assert.equal(summary.daily[0].metrics.payroll, 441800);
assert(!JSON.stringify(summary).includes(hire.name));
console.log("Passed aggregate payroll reports and personnel privacy");
const runRefs = await call(finance, summaryPath + "&source=Payroll");
assert.equal(runRefs.length, 1);
assert.equal(runRefs[0].quantity, 441800);
assert(!JSON.stringify(runRefs).includes(hire.name));
