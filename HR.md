# Romanian HR and payroll · Phase 8

[Open Greenpack](https://localhost:8443/#hr) and select a branch. Use synthetic data until a Romanian payroll specialist has validated a full parallel run, including employer totals and any collective agreement. This local pilot supports monthly employment contracts under ordinary working conditions in 2026.

## Access and setup

1. Complete administrator setup. In Finance save the branch company profile with Romania selected. Check the legal entity and RON currency.
2. Give the preparer **HR** access and an independent reviewer **Payroll** access in Users. Both can see private records, payslips and history. Administrators can perform either job. The preparer cannot post their own run.
3. Managers and Finance see aggregate postings and payment references. Small groups can still reveal an individual's pay. Keep names and identifiers out of settlement references. Keep CNP, bank details, diagnoses and supporting documents outside Greenpack in controlled systems.
4. Secure the macOS account, database, backups and downloaded files. Local database access trusts processes under this account. Define retention, access reviews, encrypted backups and a recovery procedure before using real employee data.

## From contract to payment

1. **Employees** records personnel number, department, position, COR code, CIM number, start and end dates, annual entitlement, daily hours and gross monthly RON. Verify the occupation and contract externally. Register employment in [REGES-ONLINE](https://reges.inspectiamuncii.ro/ajutor/intrebari-frecvente?faqid=1453) and record the receipt. Track medical fitness and SSM review dates. Record salary and hours amendments from the first of a month.
2. **Shifts** plans individual, repeating or overnight shifts. **Attendance** records actual times separately, using Bucharest local time and unpaid break minutes. Verify every repeated entry against the attendance record. Split actual time at midnight between months. Cancel mistakes with a reason before preparing payroll.
3. **Leave** defaults to contract days. Set verified annual allowances and carryover for partial service or remaining balances. Enter separate requests per calendar year. Resolve conflicts with shifts and approve or reject outstanding requests. Counts use weekdays excluding the built-in Romanian calendar with Orthodox movable holidays. Check other applicable religious holidays and nonstandard schedules manually.
4. **Labour checks** highlights potential working time, rest, overtime, holiday, minimum pay, employment and training issues. Check the full reference period and actual compensation records. Track compensatory time, exceptions, weekly rest and sector-specific rules separately, including driver tachograph obligations. See the [Labour Inspectorate guidance](https://reges.inspectiamuncii.ro/ajutor/intrebari-frecvente/). These alerts cannot establish legal compliance.
5. **Payroll** uses the selected month. Reconcile paid hours, approved absences, taxable additions and deductions. For annual leave enter the verified indemnity using preceding earnings and applicable permanent supplements. The application checks a base salary floor. Review the three-month average, payment timing and contractual rights under [Labour Code article 150](https://www.inspectiamuncii.ro/documents/66402/266085/LEGE%20nr%2053.pdf/72b0ca0c-2c06-4ee2-86f2-34e058e1cd8c#page=31).
6. Preparing a draft locks that month. Inspect individual Romanian payslips and totals. Void an incorrect draft with a reason and prepare it again. A second authorized person reviews and posts the completed month. Posting is permanent. Handle subsequent corrections with an accountant outside the pilot. Reconcile any adjustments before year close.
7. Export the D112 review worksheet. Consolidate all branches of each employer, check employee identifiers and reconcile rounding with the [ANAF D112 validator](https://static.anaf.ro/static/10/Anaf/Declaratii_R/112.html). Prepare, validate, sign and file externally. Enter the receipt in Payroll. Greenpack does not submit REGES or D112 or generate a filing-ready declaration.
8. Pay externally. Record confirmed salary and tax batches once per run, then match the corresponding debits in Finance. Use a single aggregate statement debit per settlement type for matching. Split settlements require separate reconciliation. The journal records gross plus employer expense and net and tax liabilities. Evidence of payment clears liabilities against bank. Confirm all months and reconcile before locking the financial year.

## Calculation boundary

The standard path uses integer bani, withholding rounded to lei, CAS 25%, CASS 10%, income tax 10% on the remaining taxable base and employer CAM 2.25%. Verify primary workplace, dependants, youth and school-child eligibility against [Fiscal Code articles 77–78 and the contribution rules](https://static.anaf.ro/static/10/Anaf/legislatie/Cod_fiscal_norme_2023.htm).

| 2026 period | Monthly full-time minimum | Verified relief | Gross ceiling for relief |
| --- | ---: | ---: | ---: |
| January–June | 4,050 | 300 | 4,300 |
| July–December | 4,325 | 200 | 4,600 |

All amounts are RON. Relief is opt-in for qualifying full months. Review the [minimum wage decision](https://static.anaf.ro/static/10/Anaf/legislatie/HG_146_2026.pdf) and [ANAF eligibility conditions](https://static.anaf.ro/static/3/Ploiesti/20260123091053_comunicat%20ajfp%20arges%20-%20sume%20neimpozitate%20site%20.pdf), including salary history. The application cannot verify supporting evidence.

The standard estimate uses daily weekday coverage and excess monthly minutes. Cash premiums require confirmation. It counts overtime at 175% including base pay, eligible night work from 22:00 to 06:00 at an additional 25% for at least three hours per entry, and holiday work at an additional 100%. Verify time off first and review overlaps and premium rates.

Use a specialist calculation for irregular schedules, medical leave, contribution floors, special working conditions, nonstandard benefits, exceptions and other years. Enter gross, CAS, CASS, income tax, employer costs, net and the computation reference. The application checks arithmetic. Keep cases that cannot reconcile to these fields in the specialist system, including separate garnishments. Revalidate rules before each new payroll year.

## Verification

Follow the [dedicated test database instructions](README.md#local-operation-and-tests). Run `cargo test --locked` and `node tests/hr.mjs`. The integration test creates synthetic users, a branch, attendance, leave, payroll and bank records on port 8792.
