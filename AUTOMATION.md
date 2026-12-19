# Phase 14 · Local automation

Open [Automation](https://localhost:8443/#automation) after signing in as an administrator, manager or dispatcher. Choose the operating branch. All model fitting, scoring and optimization run on the local Rust server against PostgreSQL. The page refreshes when opened, after approval, on manual refresh and every five minutes while visible without a dialog. No background agent makes unattended operational decisions.

## Daily use

1. Review overdue bookings, the sorting queue, stock holds, weight trends and recovery under **Insights**. Period comparisons use the last 28 completed Bucharest days and the previous 28. Recovery uses the first four sorted material categories divided by sorted intake weight, grouped by receipt date. Missing history can distort comparisons.
2. Check **Waste forecast** before planning yard capacity. The seven daily estimates start today. Today's partial receipts are excluded from training. Compare the displayed historical error to typical daily weight before relying on the estimate.
3. In **Scheduling**, review the customer, site, requested local time, load weight and assigned vehicle. Confirm actual driver availability and shift coverage separately. Approving accepts a portal request and creates the booking immediately. Refresh after resolving a blocked request in CRM or Fleet.
4. In **Route optimization**, review the current and proposed stop sequences side by side. Confirm restrictions and appointment order before applying. Fleet → Routes shows the saved order.
5. In **Maintenance**, review fuel alerts and predicted dates against log quality, vehicle condition and the applicable maintenance schedule. Approving a suggestion creates a planned work order. The usual Fleet controls start, complete or cancel work.

An approval identifies a server-generated suggestion. The server checks branch access, locks the vehicle, regenerates the plan and rejects obsolete recommendations. Successful changes are recorded in Activity log. Pending recommendations are recalculated from source records. Editing the inputs can change the recommendations.

## Models and limits

- **Inbound weight** uses up to 84 completed days from first observed receipt, including zeros for missing days. Minimum history is 28 days with eight receiving days and at least one in the last 14. A two-week mean, a weekday mean and a weekday regression with a linear weekly trend compete on mean absolute error over the last seven completed days. The selected model refits on complete weeks. The displayed error is a model selection score. It may understate future errors. There are no holiday, weather or shutdown inputs.
- **Assignment** uses augmenting paths to maximize feasible matches among the first 250 pending requests, prioritizing future requests then earlier times. Each truck can have one active load. The matcher checks driver and licence status, payload capacity, active bookings, driving status, planned route dates and open maintenance. It does not match HR identities or validate working hours.
- **Routing** examines up to 250 planned routes. It compares the existing order and nearest-neighbour order after up to 64 passes of 2-opt each. First and last stops are fixed. Savings are great-circle estimates with a 10 m minimum. The optimizer has no street graph, traffic or time-window feed.
- **Vehicle usage** fits odometer readings over 90 days using least squares. It needs three different log dates spanning at least seven days and a reading within 14 days. The 30-day projection uses the most recent reading plus estimated usage. A fuel alert needs at least eight logged days. Both latest refill intervals must exceed the historical median by more than the larger of 25% or three median absolute deviations. Partial fills, payload and route changes can cause false alerts.
- **Maintenance** uses the median interval for the same job label, ignoring case, after three separate completion dates. The earliest predicted job without a matching open order is shown. For idle vehicles without open orders, a date due within 30 days or overdue can be scheduled on the first day without a planned route within a 15-day search window. These estimates cannot diagnose faults or guarantee a breakdown date.

## Verification

Run `cargo test --locked`. For the integration suite use the existing synthetic test database on port 8792, initialized by the branch tests. Run `node tests/automation.mjs` with the installed local PostgreSQL client or set PSQL to its executable. The fixture writes only to gp_test over the development socket. The isolated secure-runtime suite also checks authentication and planning reads under gp_runtime.
