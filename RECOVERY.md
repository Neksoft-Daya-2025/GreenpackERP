# Phase 12 · Disaster recovery on localhost

[Administrator console](https://localhost:8443/#system) · [Service and installation guide](OPERATIONS.md)

Greenpack remains on this Mac. **Offsite storage is disabled.** No cloud account, external alert channel or network backup destination is configured. The encrypted repository and its key are on the same disk. This protects against many database mistakes but cannot recover a lost disk by itself.

## Operating schedule

| Control | Behavior |
| --- | --- |
| Encrypted snapshot | At login and every six hours while the Mac is awake and signed in |
| Local retention | Latest 8, 14 daily, 8 weekly and 6 monthly recovery points when available |
| Integrity and restore drill | Sunday 04:30 local Mac time and on demand. Reads the repository and restores a separate database |
| Health and security | Every five minutes. The System page shows the latest check and recent events |
| Administrator commands | The local worker checks every 15 seconds. A request older than five minutes expires. Only one operation runs at a time |

A six-hour schedule is a target. Check the latest successful snapshot before estimating possible data loss. Sleep, logout, inadequate space and failed jobs can extend that window. The recorded drill time excludes replacement hardware, installation and operational reconciliation.

## Routine review

1. Sign in as administrator. Open **System**. Verify the monitor is current, check the last successful snapshot, and review active alerts.
2. Select **Back up now** before planned changes. Wait for the job to finish. The catalog displays the newest 80 local points.
3. Select a specific snapshot and choose **Test restore**. This leaves the live database alone. Compare branch, load and document counts with business records for the chosen time.
4. Check **Security alerts**. The local audit records repeated sign-in failures, rate limits, repeated forbidden requests, missing or permissive secret files, recovery failures, interrupted switches and overdue jobs. Five failures or five forbidden responses in 15 minutes trigger review. A rate limit can also trigger review. Routine unauthenticated page loads do not count as failed logins. The alert history contains no passwords, session tokens or email addresses. Investigate before dismissing a login pattern as an ordinary mistake.

Current status files live under `~/.greenpack/status`. See `~/.greenpack/logs/recovery.jsonl` for actions, `auth-events.log` for security counts and `queue.log`, `backup.log`, `restore.log` and `monitor.log` for worker errors. Local alerts do not provide remote notification when this Mac is offline.

## Recover a database

**Recovery replaces the data for every branch, including account credentials, with the selected snapshot.** Stop staff entries and device feeds. Identify the last known good point. Test it before recovery when possible.

- With the ERP available, choose a point in System and click **Recover Greenpack**.
- If the page is unavailable, open **Recover Greenpack.command** in the project folder. It selects the latest local snapshot and uses the installed services independently of the web UI. For a particular older point, run `~/.greenpack/bin/dr recover local FULL_SNAPSHOT_ID` using the full identifier from `~/.greenpack/status/snapshots.json`.
- Review the native Mac dialog. **Keep current** cancels. Only approve a request you initiated. The user login on this Mac is part of the trust boundary.

The worker validates the encrypted repository, restores a candidate using one PostgreSQL transaction and checks schema version, branch presence, session exclusion, enabled administrator availability, finance journal balance, basic weight and CRM linkage invariants. It stops the application, takes a safety snapshot when the original database exists and switches database names together. A failed readiness check triggers rollback to the previous database when available. It retains the prior database as `gp_previous_…`. This consumes additional disk space. Do not delete it until reconciliation and an independent recovery check are complete.

After recovery, check readiness and sign in again. A snapshot from before first setup produces a fresh setup code. Confirm branches, latest payments, tax records, payroll, collection requests and device assignments before resuming work. Review restored staff, portal and device access because old credentials may become valid again. Rotate compromised credentials. Reconcile external payments or filings before repeating any transaction.

If an interruption leaves `status/cutover`, new recovery work stops. Preserve that file, the database cluster and the repository. Identify both database names in the file, check the active name and readiness, and have an operator reconcile before removing the marker. Never rename the only remaining database blindly.

## Scope and continuity

Snapshots include the PostgreSQL application database. Sessions and login-attempt counters are excluded. Software, macOS accounts, TLS material, external documents and the backup decryption password require separate preservation. Restore requires the matching Greenpack release, a working PostgreSQL installation and the backup password. Keep the password private. Losing it makes encrypted archives unusable.

The optional replication worker can copy standalone encrypted archives to an approved iCloud Drive location or a separate mounted volume. It does nothing without private destination configuration. When enabled, the worker prepares a separate encrypted restic repository, checks it, copies it under a temporary name and publishes the completed file. It retries missing retained points on subsequent backups. A mounted copy is labelled copied. A cloud file requires an upload indication from macOS. Only a restore drill establishes that the archive can be read. No remote retention deletion is performed. Plan capacity and destination permissions before enabling. The local test used a synthetic folder, never a cloud upload.

A future deployment should independently preserve the repository, decryption password and software and rehearse on replacement hardware. A clean Mac requires reinstallation, replacement of the newly generated repository and matching key with the saved pair while jobs are stopped, and a test restore before the approved switch. For a failed PostgreSQL cluster or unavailable original database, use a fresh isolated installation and retain damaged files for investigation.

## Tests

Run `tests/secure.sh` and `tests/recovery.sh` from the project directory with the installed tools. Each creates a separate temporary cluster. The latter exercises encrypted copying, restore validation, cutover, forced failure and rollback, corruption rejection and local alert thresholds. Neither test replaces the live database.
