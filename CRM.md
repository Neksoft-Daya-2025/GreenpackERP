# Phase 10 · CRM and customer portal

[Staff CRM](https://localhost:8443/#crm) and [Customer portal](https://localhost:8443/portal) run on this Mac. These loopback addresses work on the host only. The application does not send invitations, emails or SMS.

## Access

| Access | Capabilities |
| --- | --- |
| Administrator and branch Manager | Customer records, portal access, contract offers, scheduling, complaints, receipts and account history |
| Finance | Customer and billing records, statements, staff notes, complaints and bank verification |
| Dispatcher | Collection requests, operational contract fields and truck assignment |
| Portal customer | One Finance party at one branch, with a separate password and session |

The portal requires a unique login email for each account. A customer with separate branch accounts needs distinct login addresses. Staff sessions do not grant customer access. Only staff with CRM permissions see the module. Internal notes, payment references from Finance, vendor bills, driver files, route history and HR data are excluded from the customer view.

## Onboard a customer

1. Create the first administrator if setup is still pending. Select the intended branch and save its company profile in Finance. For Romanian operations confirm Romania, RON, CUI and TVA setup.
2. Open CRM → Customers. Reuse an existing Finance customer or choose **New customer**. Choose Customer or Both. The directory includes outstanding balances and customers without portal access. Search by name, contact or tax number.
3. Check the party's legal identity and transaction history. The recipient will see **all posted sales and collection invoices** associated with the selected party, including prior periods. Legacy loads linked only by typed names do not appear as portal bookings.
4. Select **Enable portal** and enter the authorised contact, email and a unique temporary password. Deliver the credential privately. The customer changes it at first login before viewing records. Use Manage to update contact details, reset credentials or disable access. Reset and disable revoke portal sessions. Existing downloaded or displayed copies cannot be recalled.
5. Add private CRM notes and check History for recent customer and staff actions. History displays up to 250 branch entries. Use the customer filter to focus on an enrolled account.

## From contract to collection

- In Contracts, offer a reference, date window, collection address, waste stream, rate per tonne before tax and terms. Rates use whole currency units to match Fleet. Use separate agreements for different sites or streams.
- The customer reviews the offer in Contracts and confirms authority to accept it. The recorded acknowledgement includes a timestamp. Keep signed documents and any qualified signature evidence separately.
- In Collections, the customer requests a future Bucharest pickup within the accepted dates, including estimated kg and pickup instructions. Pending requests may be cancelled. The requested time is provisional until staff assign a vehicle.
- A dispatcher or manager reviews the details and assigns a free truck with sufficient capacity, or declines with a visible reason. Assignment creates a standard Greenpack booking. Continue through Fleet, weighbridge, sorting and dispatch. Ending a contract declines pending requests and preserves confirmed loads. Contact dispatch for changes after confirmation.
- The active Collections screen refreshes every 15 seconds while visible and outside dialogs. It shows collection progress and net weight once weighed. With a [paired GPS device](FLEET.md), it displays the latest position during the in-transit stage only. Readings must be after departure and within five minutes. No estimated location is generated. Opening the optional OpenStreetMap link sends those coordinates to the map provider.

## Invoice and bank workflow

1. Once a load is fully dispatched, issue the collection invoice from CRM or Finance. Greenpack checks the linked party and uses actual net weight and the contract rate. Confirm tax and payment dates before posting. Material sales appear when billed to the same party.
2. Customers can inspect invoice copies, adjustments, receipts, reversals and balances. Use Print / Save PDF for a customer copy. Continue official e-Factura processing in [Romanian finance](ROMANIA.md).
3. Customers transfer funds using separately verified bank instructions, then report the amount, date and transaction reference against the invoice. Partial amounts are supported. A report alone does not clear the debt or move funds.
4. Import the bank statement in Finance. In CRM → Payments verify the payer, account, reference and amount. Select the corresponding unmatched credit dated on or after the transfer. Confirmation posts the receipt and reconciles the bank line together. Full settlement advances the linked load to Paid. Do not post the same receipt manually first.
5. Reject unsupported reports with a customer-visible explanation. A rejected report remains in history. Use a distinct reference for a corrected submission. One bank line per report is supported. Reconcile bundled transfers, existing manual entries and reversals separately through Finance.

## Complaints

Customers create a subject and message and can reply in the thread. Staff respond in CRM → Complaints, choosing Investigating or Resolved. Customers may close resolved cases or reopen them by replying. Replies are visible to customers. Use private staff notes for internal matters.

## Deployment and verification

This local release has no public endpoint or card processor. Before external rollout, configure an isolated HTTPS portal with trusted host and origin checks, secure cookies, protected staff routes, monitoring, backups, credential recovery and appropriate privacy and GPS-sharing controls. The [local HTTPS deployment](OPERATIONS.md) uses a protected host and loopback binding. Do not forward the full development server to the internet.

Follow the [test database instructions](README.md#local-operation-and-tests), run the branch test first, then run `node tests/crm.mjs`. The CRM test uses synthetic accounts, a generated GPS reading and a simulated bank credit on port 8792. It exercises cross-account and branch isolation, contracts, dispatch, invoicing, payment matching, complaints and access revocation.
