# Greenpack | Multi-branch ERP

[Phase 12 backup and disaster recovery](RECOVERY.md) covers encrypted snapshots, recovery controls, security alerts and optional offsite replication. [Open System](https://localhost:8443/#system).

[Phase 11 local HTTPS and operations](OPERATIONS.md) covers administrator setup, services, monitoring, backup and recovery.

[Phase 10 CRM and customer portal](CRM.md) covers customer accounts, contracts, pickup requests, tracking, invoices, transfer reconciliation and complaints. [Open the local customer portal](https://localhost:8443/portal).

[Phase 9 reporting and analytics](REPORTS.md) covers management KPIs, branch comparisons, operating results, recovery, report exports and source records.

[Phase 8 Romanian HR and payroll](HR.md) covers employment, shifts, attendance, leave, 2026 payroll, labour checks and settlement.

[Phase 7 Romanian environmental compliance](ENVIRONMENT.md) covers waste codes, domestic transport paperwork, permits, recycling evidence, AFM worksheets and reporting reminders.

[Phase 6 Romanian finance](ROMANIA.md) covers RON and TVA setup, statement matching, corrections, RO e-Factura, D300 drafts, lot valuation and closing.

[Phase 5 finance guide](FINANCE.md) covers branch TVA setup, parties, procurement, dispatch sales, receivables, payables, payments and profitability.

[Phase 4 processing and inventory guide](PROCESSING.md) covers sorting, batch traceability, stock counts, holds, baling, dispatch and recovery reports.

[Phase 3 fleet operations and device setup](FLEET.md) covers driver assignments, routes, GPS, fuel, maintenance and weighbridge readings.

[Open Greenpack](https://localhost:8443) or double-click **Start Greenpack.command** on this Intel Mac. The launcher checks the installed services and reveals the one-time setup file if needed.

## First sign-in

1. Enter the local setup code from ~/.greenpack/secrets/setup-code and create the organization administrator on the first screen. Use a unique password of at least 12 characters. Keep the setup code private. There is no preconfigured password or email recovery. Save this credential in your password manager.
2. **Main facility** is empty. In **Branches** edit its name and location, or add facilities. Switch with the header selector. **Bucharest demo** contains the imported sample records. Every branch operates independently.
3. In **Users** add staff with an email and password, then assign one role per branch. Leave unauthorized branches at **No access**. The email is a login identifier. Greenpack sends no email. Give each person a unique initial password through a private channel and have them change it in their account menu.
4. Click your name at the bottom of the sidebar to change your password or sign out. Editing or disabling a staff account revokes its sessions. Password changes sign out other sessions. Sessions last up to eight hours. Reload open views after changes. Previously downloaded files and already displayed data cannot be revoked.

| Role | Branch privileges |
| --- | --- |
| Administrator | All branches, staff access, branch settings and all operational actions |
| Manager | Operational and financial actions in assigned branches, excluding private HR and payroll records |
| Dispatcher | Register vehicles, book, start pickups, record arrivals and see billing |
| Weighbridge | Record gross and tare weights |
| Sorter | Allocate weights and dispatch stock |
| Finance | Manage purchases, sales, receipts, vendor payments and reports |
| Compliance | Manage environmental records, transport documents, recycling evidence and AFM worksheets |
| HR | Personnel, time, leave and payroll preparation |
| Payroll | Private records, payroll review, posting and settlement evidence |
| Viewer | Read operational records |

All assigned staff can see branch operational records, customer and driver details, print tickets and export visible data. Dispatchers see collection fees. Full books and settlement references are limited to Administrator, Manager and Finance. Only the initial administrator can manage accounts. The app displays up to 500 recent activity entries per branch. User administration is logged in the active branch for administrator access.

## Local operation and tests

The following commands are for the separate legacy development environment only. The live installation uses LaunchAgents.

```sh
source "$HOME/.cargo/env"
./database.sh
PORT=8793 cargo run --locked -- --demo
```

The first migration creates an empty Main facility. The optional --demo flag on first initialization imports demo.sqlite read-only into a separate branch or generates examples if absent. Later runs use PostgreSQL exclusively. The original SQLite file is retained. Stop the web process with Control-C in its terminal. The local database stays running until stopped with `./database.sh stop` or shutdown. Its data lives under .local/data. Preserve that directory. The database listens only on a private Unix socket and trusts processes running as this macOS account. The app uses a non-superuser database owner. The local bootstrap connects as the cluster administrator for database provisioning.

For a separate integration test environment run the first three lines in one terminal and the remaining lines in another, both from this directory. The test uses its own gp_test database and generates a test password in .local/test-password. Use only the dedicated test process on port 8792.

```sh
source "$HOME/.cargo/env"
./database.sh && cargo test --locked
PORT=8792 cargo run --locked -- --test-db --demo
node tests/branches.mjs
node tests/hr.mjs
node tests/reports.mjs
node tests/crm.mjs
```

## Walk through one load

1. Choose **New booking**. Enter the customer, address, pickup time, vehicle and rate. The vehicle stays reserved until tare is saved, including for future bookings.
2. Open the row in Bookings. Start pickup, then reopen it to record arrival.
3. In Weighbridge enter the loaded gross weight, then reopen the load after unloading to enter tare. Try 6,000 kg and 2,000 kg. The difference is 4,000 kg. Over-capacity readings trigger a warning. Print the ticket from load details.
4. In Sorting enter 3,500 kg of paper and 500 kg of residue. All five categories must sum to net. Recovery is 87.5%.
5. Open Inventory to move, count or bale the sorted material. Dispatch loose quantities and whole bales to one or more recipients. Include residue in the reconciliation.
6. Open Finance → Sales to invoice the collection once fully dispatched. At RON 1,250 per tonne, the base charge for 4 tonnes is RON 5,000. Enter the applicable tax and record actual receipts separately.
7. Use Activity log to review transitions. Export filtered tables as CSV. Refresh the page to see changes made in another tab.

The overview groups bookings by scheduled date and weights by the date tare was recorded. Recovered weight excludes residue. Recovery rate divides recovered weight by sorted weight. Comparisons use the preceding equal-length period. The server and browser should share a time zone.

## Rollout plan

| Phase | Work | Exit check |
| --- | --- | --- |
| 1 · Local pilot (implemented) | Single facility, manual readings, fixed material categories, fleet reservations, load tracking, collection fees | Walk a sample load through payment and reconcile its weight and fee |
| 2 · Access and storage (local implementation) | PostgreSQL, identity, branch permissions and audit triggers. Before deployment add approved corrections, cancellation, pagination, TLS, monitoring and encrypted backups | Concurrent operators cannot double-assign equipment. Test site isolation, rollback and restore from backup |
| 3 · Fleet and yard (local implementation) | Driver profiles, routes, tracker and scale gateways, fuel and service orders. Remaining deployment work includes physical device validation, vendor connectivity and calibration records | Reconcile physical tickets, vehicle assignments and manual exceptions over a full shift |
| 4 · Processing and outbound (local implementation) | Grades, inspection, quarantine, batches, bins, counts, baling, process losses, residue manifests, split shipments and buyer receipt references | Trace each outbound batch to inbound loads. Reconcile opening stock plus intake against shipments, losses and closing stock |
| 5 · Finance (local implementation) | Procurement, vendor payables, sales, TVA invoice records, partial receipts and finance reports. | Reconcile a period close and complete a traceability drill before expanding to more facilities |
| 6 · Romanian finance (local implementation) | Statement import, corrections, TVA, e-Factura, valuation and year close | Confirm accounting treatment and complete official validation, ANAF test upload and receipt checks |
| 7 · Environmental compliance (local implementation) | Romanian waste catalogue, permits, optional transport checks, AFM worksheets, targets and compliance register | Verify the actual site permits, forms, deadlines and evidence with the responsible officer |
| 8 · HR and payroll (local implementation) | Personnel, scheduling, time, leave, payroll, finance posting and labour checks | Run parallel payroll against validated results and verify exceptions, REGES and D112 externally |
| 9 · Reporting and analytics (local implementation) | Management dashboards, branch comparison, financial analysis, waste recovery, explorer and live source references | Reconcile source totals and test reporting performance at operational volume |
| 10 · CRM and customer portal (local implementation) | Customer access, contracts, scheduled pickups, GPS, billing, bank transfers and complaint threads | Validate recipient identity, test branch isolation and prepare a secured portal deployment |
| 11 · Local deployment | Loopback HTTPS, isolated database, access controls, automatic backups, restore tests and monitoring | Verify certificates, user services, recovery and independent backup arrangements |
| 12 · Recovery | Verified recovery points, isolated restore tests, administrator queue, confirmation and rollback | Rehearse restoration and retain independent copies when storage is approved |

### Architecture

Rust, Axum and Tokio serve embedded assets and JSON. PostgreSQL stores branch data in relational tables. A partial unique index prevents conflicting vehicle assignments per branch. Workflow transitions lock the selected load and validate the expected stage. Rust checks permissions on every request. The application omits restricted fee fields from responses. Argon2id hashes passwords. The server stores session token digests and uses HTTP-only SameSite cookies on loopback. Six failed attempts per email trigger a cooldown within a 15-minute window. Rebuild after editing static files.

This is a local deployment. Staff share the same Mac or use separate browser profiles. Do not expose it through a tunnel. The API still returns all loads for the active branch. The audit trigger protects against ordinary updates and deletes, while a database owner can alter it. Plan independent backups and tested restores, network security, load testing and a security review before using sensitive records across physical sites.

## Phase 13 · Greenpack Field

[Field app, Android USB setup, offline collections and proof review](FIELD.md)

## Phase 14 · Local automation

[Planning dashboard, forecasting models and approval workflow](AUTOMATION.md)

## Phase 15 · Smart waste

[Smart bins, local sensor gateway, collection alerts and automatic weighing](IOT.md)
