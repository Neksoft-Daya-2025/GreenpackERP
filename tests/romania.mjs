// Exercise browser exports offline with no OAuth token or company data.
import { strict as assert } from "node:assert";
import fs from "node:fs";
import vm from "node:vm";
const firm = {
  country: "RO",
  vat: true,
  cui: "14399840",
  name: "Test & Co",
  state: "RO-CJ",
  city: "Cluj-Napoca",
  address: "Test <1>",
};
const line = {
  base: 10000,
  integrated: 2100,
  rate: 2100,
  quantity: 10000,
  unit: "KG",
  description: "PET & metal",
  price: 1000,
  total: 12100,
};
const sale = {
  ...line,
  id: 1,
  number: "GP-1",
  kind: "Sale",
  paid: 0,
  firm,
  contact: { ...firm, cui: "1590082" },
  issued: "2026-01-04",
  due: "2026-01-30",
  lines: [line],
};
const note = {
  id: 1,
  document: 1,
  number: "CN-1",
  line: 1,
  base: -1000,
  integrated: -210,
  total: -1210,
  issued: "2026-01-05",
  reason: "Price adjustment",
};
const books = { profile: firm, docs: [sale], notes: [note] };
const c = vm.createContext({
  session: { currency: "RON", books },
  sum: (arr, f) => arr.reduce((n, x) => n + f(x), 0),
  dateKey: (d) =>
    [
      d.getFullYear(),
      String(d.getMonth() + 1).padStart(2, "0"),
      String(d.getDate()).padStart(2, "0"),
    ].join("-"),
});
const run = (src) => vm.runInContext(src, c);
for (const name of ["finance", "closing"])
  run(fs.readFileSync("static/" + name + ".js", "utf8"));
assert.equal(run("dueNow(docBy(1))"), 10890);
assert.match(run("invoiceXML(docBy(1))"), /PET &amp; metal/);
const xml = run("invoiceXML(correction(books().notes[0]))");
assert.match(xml, /<cbc:CreditNoteTypeCode>381/);
assert.match(xml, /<cbc:PayableAmount currencyID="RON">12.10/);
assert.match(xml, /<cac:BillingReference>/);
const tax = run(
  'vatMonth="2026-01";d300XML(vatPeriod(),{due:"2026-02-25",prior:0,caen:"3811",name:"Test",first:"Ion",role:"Administrator",bank:"Demo",iban:"Demo"})',
);
assert.match(tax, /R9_1="90"/);
assert.match(tax, /R41_2="19"/);
assert.equal(
  run(
    'parseStatement("date;reference;amount\\n2026-01-01;ID;-123,45")[0].amount',
  ),
  -12345,
);
assert.throws(() =>
  run('parseStatement("date,reference,amount\\n2026-01-01,ID,-1.123")'),
);
line.reverse = true;
line.rate = 0;
assert.match(run("invoiceXML(docBy(1))"), /Taxare inversă/);
console.log(
  "Passed bank parsing, Romanian credit notes, VAT rounding, reverse charge and XML escaping",
);
