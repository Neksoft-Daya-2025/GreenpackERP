# Phase 9 · Management reports

[Open Reports](https://localhost:8443/#reports) with Administrator, Manager or Finance access. A new installation needs its administrator and branch setup first. Select a branch and save its finance profile before relying on currency comparisons. The demo branch has separate sample transactions.

## Run a review

1. Start with the last 90 calendar days or choose 30 days, month to date, year to date or an inclusive custom range up to 366 days. Apply loads a fresh PostgreSQL snapshot. The prior interval is the same length immediately before the first day. Today in Bucharest can be incomplete.
2. In **Overview**, choose a KPI or a trend measure. Compare current and previous intervals, then follow a highlighted branch to investigate its overdue receivables, process loss or change in operating result. These highlights rank absolute amounts, not performance against targets.
3. In **Branches**, choose **Compare eligible branches**, then rank by a measure. Only branches where you have reporting permission and the same currency as the active branch are included. Demo activity stays isolated. Missing finance profiles use Greenpack's RON fallback and are flagged. There is no exchange-rate conversion or intercompany elimination. Select a branch name to focus all panels. Change Focus back to all branches to compare again.
4. Use **Financial analysis** for the operating statement, cost mix and open invoices. Use **Waste recovery** for mass reconciliation. Check the dates of source events when comparing the two.
5. Use **Explorer** to combine or separate branches and choose a daily, weekly or monthly interval. Weeks begin Monday. First and last buckets can be partial. Export CSV includes every row of the current Explorer selection. Print includes the visible page and splits wide tables into groups of columns.
6. Choose one branch in **Source records**. Filter by record type to locate the corresponding load, batch, shipment, invoice, adjustment, settlement, fleet record or posted payroll run. Each page reads live data separately and displays up to 40 measure rows. Print and CSV cover that page. Refresh the main report if transactions changed. Never add a sorting input to its component outputs.

## Interpretation

| Measure | Computation and source |
| --- | --- |
| Inbound | Gross less tare by the recorded receipt date of weighed loads |
| Processed | Net input of sorted batches by sorting date |
| Recovery | Paper and cardboard, plastic, metal and organic outputs divided by processed input. The denominator is summed across branches before division |
| Residue and loss | The legacy fifth weight includes recorded process loss. Subtract that loss for physical residue. Original outputs count once even after baling |
| Dispatch | Shipment item weight on shipment date, including residue. Imported sorting and shipment rows lacking timestamps use receipt dates |
| Revenue | Material sales plus collection invoices, excluding indirect taxes, adjusted for signed notes on their issue dates |
| Operating result | Revenue less adjusted vendor bills, fuel, completed service costs and posted payroll including employer charges. Check for duplicated fleet expenses in bills |
| Margin and unit cost | Result divided by positive revenue. Cost per tonne uses all period operating costs divided by sorted tonnes |
| Open invoices | Invoiced total including tax plus adjustments less settlements through the selected end date. Buckets use calendar days after the due date |
| Receipts and payments | Customer and vendor settlements including reversals, excluding payroll settlements |

A zero records no amount in the selected source. An unavailable rate displays a dash and exports as an empty field. Rate changes are percentage points. Other changes use a positive prior denominator. If the baseline is zero or negative, inspect the original amounts.

Sorting yield does not establish downstream recycling or AFM eligibility. Review [environmental evidence](ENVIRONMENT.md) separately. The operating statement follows Finance and excludes inventory revaluation and closing transfers. Reconcile statutory results in the accounting system. Receipts, processing and dispatch can relate to different cohorts of waste.

## Controls and verification

The Rust API derives report membership from the authenticated session. It returns daily metrics and invoice aging buckets. Payroll contributes run totals only. Restrict downloaded files, especially for small branches where totals may identify staff. Reports use the local database with on-demand refresh. No external BI credentials or data transfers are required.

Use the [isolated test setup](README.md#local-operation-and-tests). Run `node tests/reports.mjs` after the branch suite. Processing, closing and HR integration tests also check report values against their own transactions. Before multi-site rollout, test query and export sizes against representative production volumes and reconcile branch profiles, time cutoffs and accounting policies.
