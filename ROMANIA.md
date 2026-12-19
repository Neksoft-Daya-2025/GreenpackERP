# Phase 6 · Romanian finance

[Open Finance](https://localhost:8443/#finance). Set the server and browser time zone to Europe/Bucharest for Romanian operations. Use an empty branch for real books. The imported demo contains historical sample activity.

## Set up the company

A manager or administrator saves the TVA profile and authorised signatory. Enter the numeric CUI without RO, street, locality and county code such as RO-CJ. For București use RO-B and SECTOR1 through SECTOR6 as applicable. Check registration and addresses independently. The checksum validates format only. The workflow covers domestic B2B in RON for a VAT-registered supplier, with a calendar financial year. Only Romanian profiles are supported. The migration does not convert currencies.

Add customers and vendors in Parties. In Sales, select a completed dispatch or collection. Enter the item code and applicable tax in percentage points. In Procurement, approve the order, receive the goods and match the vendor bill. Amounts are stored as integer bani. Check whether the particular goods and parties qualify for reverse charge under [Codul fiscal, art. 331](https://static.anaf.ro/static/10/Anaf/legislatie/L_227_2015.htm). Select Taxare inversă and enter zero charged TVA only where applicable. The operator determines the treatment. The invoice ledger records charged TVA. Review self-assessed purchase tax separately.

## Statements and corrections

Select Bank reconciliation → Import CSV. Use a consistent account or IBAN and a stable transaction ID. Export a normalized RON file with one transaction per line and up to 500 rows. Do not include balances, descriptions containing separators or thousands separators.

```csv
date;reference;amount
2026-01-07;BANK001;1210,00
2026-01-08;BANK002;-605,00
```

Comma-delimited rows with decimal points also work. Positive amounts are receipts. Negative amounts are payments. Identical account and reference pairs with the same date and amount are skipped. Conflicts roll back the import. Review the account and source carefully before import. Statement rows are immutable. Matching requires a posted noncash transaction of the same direction and amount. A manager can remove an open-period match. Transfers, charges without bills, foreign exchange and split settlements require external reconciliation. Import only supported transactions, since unmatched rows block close. The application has no payment initiation capability.

Credit & debit notes posts a signed adjustment against one original invoice or vendor bill line. Use a distinct series, such as CN-2026-01 or DN-2026-01. GP and PO- are reserved. A credit cannot exceed the remaining line value or outstanding balance. Resolve genuine refunds externally. Reverse a settlement only to correct an erroneous payment record. A debit increases the balance. Notes affect the journal, statements, profitability and tax register. Process physical returns separately.

## RO e-Factura

Download UBL XML from the outgoing register. The exporter uses the [RO CIUS identifier](https://static.anaf.ro/static/10/Anaf/legislatie/OMF_4092_2022.pdf), invoice type 380, credit note 381 and correction 384 for increases. Validate each file and confirm the treatment of corrections with the accountant. Submit through SPV or the optional operator tool. Retain the original file, official response and signed archive externally. A manager can record an accepted response ID. The local reference is manually attested. An upload index alone does not establish acceptance.

The separate macOS Rust utility uses /usr/bin/curl and an externally obtained OAuth access token. Follow [ANAF application registration](https://static.anaf.ro/static/10/Anaf/Informatii_R/API/Oauth_procedura_inregistrare_aplicatii_portal_ANAF.pdf). Inject ANAF_ACCESS_TOKEN from secure storage into the operator process only. Keep credentials out of commands, source code and chat. These examples contact the ANAF test environment when run with valid credentials. Replace all placeholders, use synthetic documents and choose new output paths in a private directory outside the repository.

```sh
./target/debug/efactura test upload CUI upload.xml reviewed-invoice.xml
./target/debug/efactura test status UPLOAD_INDEX status.xml
./target/debug/efactura test download DOWNLOAD_ID response.zip
```

Inspect the response after each call. Verify status in SPV before any retry after a timeout. The production mode is prod and upload also requires the lowercase SHA-256 digest of the approved XML as the final argument. The utility operates under the token owner's authority outside ERP roles. It does not manage tokens, automatically retry, check signatures or update ERP status. No authenticated ANAF exchange has been tested.

## Decont de TVA

TVA · D300 prepares monthly or calendar-quarter branch registers. Export the CSV and reconcile invoices, corrections, purchase eligibility, reverse charge and prior balances. For eligible domestic cases from January 2026, Prepare XML builds a draft against [ANAF D300 v12](https://static.anaf.ro/static/10/Anaf/Declaratii_R/300.html). Select the appropriate period, enter the payment deadline, declarant, CAEN, bank and prior balance in whole lei. Drafts assume domestic 21% and 11% activity, full deductibility, one applicable self-assessment rate across reverse-charge purchases, no refund request and no additional adjustments. Use the ANAF utility for other cases. Shared CUIs require external consolidation of branch registers.

Use the current official validator and Soft J to generate and review the declaration. Sign and submit externally. Keep the official recipisă. After acceptance, a manager records its reference in each affected branch. This locks invoice and correction dates for that return period. Receipt entries are permanent. Neither XML export nor a manual reference authenticates a filing. Other declarations and statutory reporting are outside this workflow.

## Valuation and close

Stock valuation reconstructs sorted lots at a date, including held stock and units inside bales, less dispatched quantities. Legacy undated sorting and dispatch events use the load receipt date. Enter supported allocated cost and net realisable value per kg with evidence for each source. Rates are versioned. The latest entry effective at the cutoff wins. Each lot uses the lower rate. The calculation excludes unsorted loads, work in progress and external opening balances.

Year close requires a completed calendar year, sequential prior closes from the first posting year, reconciled bank activity and valuations on remaining lots. Confirm all documents, costs, stock counts, cutoffs and filings separately. Back up the database first. Managers review ledger profit, type the year and lock it permanently. The server recalculates inventory and profit, posts the change in inventory, clears revenue and expense accounts to retained earnings and carries forward cumulative balance-sheet balances. Use Balances to review the opening ledger. The operational profitability report separately estimates fleet costs and excludes inventory movement. Posted [payroll](HR.md) includes gross wages and employer charges in the journal. Resolve draft runs before closing. This is an operational subledger close. Complete statutory accounts, payroll adjustments, depreciation, income taxes and other adjustments in the accounting system.

## Local checks

Run cargo test --locked and node tests/romania.mjs. With the separate test server running on port 8792 and the branch test account initialized, run node tests/closing.mjs. The integration test creates synthetic branches and users. Never point it at production.
