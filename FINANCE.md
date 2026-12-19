# Greenpack · Romanian finance

Open **Finance** and select the branch. See [Romanian accounting and exports](ROMANIA.md) for closing, bank matching and XML exports.

## Set up and operate

1. **TVA profile** — Enter the company name, CUI, address, city, county code and authorised signatory. The company must be registered for TVA.
2. **Parties** — Enter each customer or vendor’s CUI, address and TVA registration status.
3. **Procurement** — Enter a purchase order with quantities, units, net unit prices, item codes and tax rates. Choose the expense category. A manager or administrator can approve or cancel a pending order. Record a full goods receipt or service acceptance reference after approval. Match one vendor bill to that receipt using the vendor invoice number, bill date, due date and exact gross amount. Inspect every vendor line and rate before confirming. Quantities and taxes come from the order. Partial deliveries require separate orders. A procurement receipt is an accounting acknowledgement. Physical waste still enters stock through weighbridge and sorting.
4. **Sales** — Use New invoice or open a dispatch under Inventory. Choose a customer, confirm delivery address and place of supply, and price each dispatched stock line per kg. Greenpack reads quantities from the shipment. It does not reduce stock again. One invoice covers one complete current dispatch. Imported manifests are excluded. Leave a disposal-only dispatch unbilled if it is not a sale. The unbilled list includes all current dispatches without an invoice.
5. **Collections** — Once every physical output of a load is dispatched, create its collection invoice. The branch charges the original net tonnes at the agreed rate per tonne. This is separate from the material sale. Legacy paid fees remain visible in Sales → Legacy collections and are excluded from the finance journal. No historical invoice or tax amount is inferred.
6. **Receivables and Payables** — Open the invoice or bill to enter a full or partial settlement. Use the actual external transaction date, method, amount and a unique branch reference. For a single remittance split across invoices, use distinct allocation suffixes on the reference. The software does not move money. Collection loads advance to Paid only on full settlement. Age buckets are measured from the due date as of today.
7. **Payments** — Open a transaction to review it. Managers and administrators may reverse the full settlement with a new reference and reason. The reversal remains in the journal and reopens the balance. This corrects settlement records only. It does not cancel a posted bill or invoice.
8. **Reports** — Select a date range and export the filtered report to CSV. Invoice printouts and party statements use the browser's print or PDF function.

## Calculation and scope

Amounts are stored in bani and displayed in RON. Quantities use thousandths of a unit. The server rounds TVA once per line. For reverse charge, select Taxare inversă and enter zero charged TVA. The invoice sequence uses the company CUI and calendar year.

Upgrading to schema 14 preserves posted documents. The migration stops for non-Romanian profiles and does not convert balances.

### Interpreting reports

- **Profitability** uses net sales and collection invoices less vendor bill bases, fuel entries and completed maintenance costs. Vendor purchases are expensed on the bill date. Fleet costs use their recorded totals. Avoid posting the same cost in Fleet and Procurement. This management estimate excludes opening inventory, stock valuation, depreciation, non-recoverable tax adjustments, legacy charges and costs outside the system.
- **Cash flow** summarizes customer receipts and vendor payments by method net of reversals. It is not a reconciled bank balance.
- **TVA register** presents each document line with its taxable base and TVA. Purchase tax is shown separately without claiming credits.
- **Material sales** groups dispatch quantities, average prices and sales by material on invoice date.
- **Journal and trial balance** present double-entry movements from posted invoices, vendor bills, settlements and reversals. Orders do not post to the journal. The period trial balance excludes opening balances and independent fleet entries.

## Controls and verification

Administrators, branch managers and Finance users can operate branch books. Profile edits, order approval or cancellation, and settlement reversal require manager or administrator rights. Managers may approve their own orders. Dispatchers retain operational fee visibility without finance ledgers. Posted documents, purchase steps and settlements have database triggers blocking ordinary updates and deletes. A database owner could still change them. Review access controls, backups, period closing, document correction procedures and production deployment before live use.

Start the separate test instance as described in [FLEET.md](FLEET.md). Run the following against the test server on port 8792. The finance test creates a separate branch and synthetic transaction records.

```sh
node tests/branches.mjs
node tests/finance.mjs
```
