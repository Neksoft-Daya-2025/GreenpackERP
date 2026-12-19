# Greenpack · Processing and inventory

Open [Sorting](https://localhost:8443/#sorting) or [Inventory](https://localhost:8443/#inventory) and select the facility. On first use, create the local administrator. Use Bucharest demo for trial runs. Main facility begins empty.

## Follow a load

1. **Inspect and sort.** Complete gross and tare weighing, then select the load in Sorting. Enter inspection notes and add one row per output. Choose the reporting group, enter a grade such as PET or OCC, assign a storage bin and record whole kilograms. Use multiple rows for different grades or bins. Mark questionable outputs on hold with a reason. Physical residue goes to a bin. Enter non-stock process loss such as evaporation separately with a reason. The system accepts 1–100 positive output lines. Their sum plus loss must match net input.
2. **Trace the batch.** Each sorted GP load gets one BT batch with the same number. Each output gets a unique LT lot. Under Inventory → Batches, open a batch to see its source, original weights, remaining allocations and destinations. Click the IDs to trace related lots, bales and dispatches. Batch records, lot labels and bale labels can be printed.
3. **Manage stock.** Filter Stock by material, hold status, bin, grade or ID. Click an ID to move its full remaining quantity to another bin, count it or place it on hold. A count variance automatically blocks use without changing book stock. Investigate the difference, then record the verified physical count. A manager or administrator can release the hold with a reason after a matching recount. Stock counts lists historical variances. Permanent shortages remain blocked pending a separate authorized adjustment process. Never enter a false matching count.
4. **Bale.** Select Create bale, choose loose inputs and specify the kilograms consumed from each. Only identical material groups and grade names can be combined. Enter the measured bale weight and destination bin. It must equal the sum of the inputs. The resulting BL unit carries exact source allocations. Baling simply changes the form of inventory. It does not increase weight. Residue cannot be baled.
5. **Dispatch.** Use New dispatch for a whole bale, loose quantity or combination of items. Enter recipient, destination, outbound registration and a unique manifest number. Dispatch residue to its receiving facility and use the appropriate disposal reference. The DS record consumes stock atomically. Open it under Dispatches to print a manifest or export the source weights. Once the recipient confirms delivery, enter the proof-of-delivery reference. This records a reference only.
6. **Reconcile.** Inventory → Recovery filters sorted batches by the date tare was recorded. It reports the current disposition of those batches, including later shipments. Recovery equals sorted non-residue material divided by net input. It measures sorting yield, including held recoverable stock. It does not establish downstream recycling. On hand includes holds. For each batch, net input must equal on hand plus dispatched plus process loss. The unaccounted quantity should be zero.
7. **Bill.** A partially shipped load remains In stock. When its last physical output leaves, including residue, it becomes Dispatched and the existing collection fee is available in Billing. Buyer receipts are independent of customer fee payments.

### Worked example

A 2,000 kg load yields 1,600 kg paper, 300 kg residue and 100 kg moisture loss. Recovery is 80%. Bale 400 kg of paper and ship that bale. The branch now holds 1,200 kg loose paper and 300 kg residue. Dispatching both remaining quantities closes the source load. The manifest exports identify the original GP load even if a bale combines material from several batches.

## Permissions and limits

- Sorters, branch managers and administrators can process, move, count, bale, hold, dispatch and acknowledge deliveries. Hold release is restricted to managers and administrators. Other assigned roles can inspect operational records and export them.
- Grade and bin names are free text within five reporting groups. Use consistent names. Bin moves apply to the full remaining unit. Bales ship intact. This version does not split finished bales or reverse completed dispatches. Check quantities before posting.
- This local pilot records manual bale weights and outbound registrations. The manifest is an internal operations document. Physical baler integration, legally prescribed forms and commercial sales invoices are outside this implementation.
- Existing sorted records were converted into standard lots. Previous completed dispatches have imported manifests and no on-hand balance. Unknown operator, vehicle and date information is labelled as imported or unknown. Existing loads and payments are retained. The legacy five-weight array stores process loss in its non-recovered bucket. The application subtracts the separate batch loss when presenting physical residue.
- The branch snapshot includes full inventory history. Test production data volumes and implement pagination before a large rollout.

## Verification

Start the isolated test instance as described in [FLEET.md](FLEET.md). Run the following from a second terminal in the project directory. The first script initializes the test account. The processing script creates a separate test branch and exercises concurrent dispatch, mixed-source bales, holds, counts, migration totals, delivery confirmation and billing transitions.

```sh
node tests/branches.mjs
node tests/fleet.mjs
node tests/processing.mjs
```
