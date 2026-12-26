# Phase 11 · Greenpack on localhost

[Staff ERP](https://localhost:8443/) · [Customer portal](https://localhost:8443/portal) · [Administrator health view](https://localhost:8443/#system) · [Readiness](https://localhost:8443/readyz)

Both sites are private to this Mac. Public DNS, external access and cloud resources are intentionally absent. The operating environment is a single signed-in macOS user account. This machine, its login, power, disk and network-independent local services are the availability boundary.

## First login

Open **Start Greenpack.command**. On an unclaimed installation it reveals the private setup-code file in Finder. Open it in TextEdit, enter the code on the HTTPS setup page, and create the initial administrator with a unique password. You can also use Finder → Go → Go to Folder and enter `~/.greenpack/secrets`. Keep the code private. The server removes it after setup. No default administrator or password is provided.

Use the hostname **localhost**. Caddy listens on IPv4 and IPv6 loopback. HTTP on port 8787 redirects GET and HEAD to HTTPS on port 8443. API clients must use HTTPS directly. Never ignore certificate errors.

## What runs

Seven `ro.greenpack.*` user LaunchAgents are installed under `~/Library/LaunchAgents`. The database, app and HTTPS proxy restart on exit. Jobs run while logged in and can be delayed by sleep or shutdown. They do not provide unattended uptime while logged out.

| Job | Purpose |
| --- | --- |
| database | PostgreSQL 19 under ~/.greenpack/data, Unix socket only, SCRAM authentication |
| app | Release build, private run/api.sock, restricted gp_runtime role. Schema changes use gp_owner separately |
| https | Caddy terminates TLS with a localhost-only, non-CA certificate trusted for SSL in this login keychain |
| backup | At agent load and every six hours, encrypted restic snapshot of PostgreSQL |
| restore | Sundays at 04:30 Mac local time. Reads all backup data and restores the latest snapshot into a disposable database |
| queue | Checks for administrator backup and recovery requests every 15 seconds |
| monitor | Every five minutes checks HTTPS readiness, database, available disk, TLS expiry and backup/restore freshness |

Production uses its own cluster. The old pilot database in the workspace under `.local/data` was preserved at cutover and is no longer updated. Do not use the development database as a current recovery copy. The original Pune demo branch is still present.

Access controls include separate customer and staff sessions, Secure HttpOnly SameSite cookies, exact host and origin validation, sign-in throttling, concurrent request limits and administrator-only service metrics. The current client still uses inline HTML event handlers. CSP allows those attributes. Same-user processes can access local service files. Use a dedicated Mac account, FileVault, screen locking and a controlled update process. Third-party MFA, remote monitoring and external security certification are outside this installation.

## Health and troubleshooting

In System use Refresh for the latest monitor record and request counters. The monitor writes `~/.greenpack/status/health.json` and reports changes in `~/.greenpack/logs/alerts.log`. Local notifications depend on macOS notification permissions. Warnings cover a backup older than eight hours, recovery drill older than nine days, less than 2 GiB free, certificate within 30 days of expiry and unavailable services. An offline Mac cannot send its own outage alert. Logs are rotated locally at 5 MiB.

```sh
curl --fail https://localhost:8443/readyz
launchctl print gui/$(id -u)/ro.greenpack.app
cat ~/.greenpack/status/health.json
tail -30 ~/.greenpack/logs/app.log
```

The local health URL checks the app and PostgreSQL. For TLS renewal, generate a new leaf under a private staging directory with `GP_HOME="$staging" ops/certificate.sh trust`. Verify that the certificate contains only localhost and CA:FALSE. Replace the matching key and certificate together under `~/.greenpack/tls` with the HTTPS agent stopped, reload the agent and verify browser trust. Remove the old certificate from the login keychain by its exact fingerprint after successful cutover. Do not install a root CA. The initial leaf expires 16 June 2027.

## Backup and recovery

Use the [Phase 12 recovery guide](RECOVERY.md) for the current administrator actions, offline launcher, native approval and rollback workflow.

The repository is `~/.greenpack/repository` and the encryption password is in `~/.greenpack/secrets/backup-key`. Preserve the password separately in an approved password manager. The current repository and key share the host. Loss of the disk can destroy both. For disaster recovery, a separate encrypted destination and tested independent access are still needed. No data was sent to an external provider.

Backups stream a custom-format PostgreSQL dump directly into restic. Sessions, failed login counters, binaries, operating-system accounts and TLS keys are excluded. Retention keeps the latest eight snapshots plus 14 daily, eight weekly and six monthly recovery points where available. Automatic recovery drills check database schema, branches, empty session tables and journal balance.

```sh
~/.greenpack/bin/maintenance backup
~/.greenpack/bin/maintenance restore
~/.greenpack/bin/maintenance monitor
```

For a manual recovery inspection, run these commands in a new Bash session. This creates a separate database and leaves the running ERP unchanged. Replace latest with a specific snapshot ID if needed.

```bash
source "$HOME/.greenpack/bin/runtime"
restic snapshots --tag postgres
review="gp_review_$(date +%s)"
createdb -w -U postgres -O gp_owner "$review"
restic dump --tag postgres latest /greenpack.dump | pg_restore -w --single-transaction --no-owner --no-privileges -d "$review"
psql -Xw -d "$review" -c 'SELECT count(*) FROM loads'
```

Reconcile business records before a cutover. For an approved replacement use the recovery worker. Scheduled drills never overwrite live data.

## Installation and updates

For a fresh Intel macOS account, `ops/install` builds the release, verifies downloads and installs the user services and SSL trust. It requires Rust, Xcode command-line tools, Node/npm, Homebrew Bison and OpenSSL 3. It refuses an existing installation. A first-install source socket argument can import a stopped pilot app's database while its PostgreSQL server is still running. Omit it for an empty deployment. Review all changes before executing on another machine.

For upgrades, back up first, build with `cargo build --release --locked --bin greenpack --bin gateway`, stop the app with `ops/agents stop app`, preserve previous binaries, copy the release binaries and `migrations/*.sql` into `~/.greenpack/bin`, update the recovery scripts from `ops/`, run `~/.greenpack/bin/migrate`, then `ops/agents install app`. Verify readiness and sign-in. Run `tests/secure.sh` for an isolated production-mode test with temporary credentials. It creates a temporary cluster and deletes only that test cluster on exit.

To pause all jobs use `ops/agents stop queue monitor restore backup https app database` when backup and restore are idle. Start Greenpack.command reloads missing agents. Removing a service permanently also requires removing its specific user LaunchAgent file. Preserve the database and backup key.

## Daily report email

Email is disabled until GREENPACK_REPORT_EMAIL_FROM and GREENPACK_REPORT_EMAIL_TO are configured in the application environment. The latter accepts up to 20 comma-separated addresses. The host must provide a working /usr/sbin/sendmail. All branch reports are sent to the configured recipients. GREENPACK_REPORT_TIME sets the Bucharest report time in HH:MM format. Verify transport delivery and recipient access before enabling it.

## Badge gateway

HR or an administrator can pair a branch gateway from HR & payroll. The gateway posts JSON to /access-events over TLS with Authorization: Bearer followed by its paired key. Include event_id, staff_no, direction (In or Out) and measured (RFC 3339 with timezone). Events can be up to seven days old and must arrive in attendance order. Repeating an identical event ID is safe. Conflicting or out-of-order events require review. Rotate or disable the key in Badge connection. Configure the gateway to use the approved host and certificate.

## Customer collection notifications

Set GREENPACK_CUSTOMER_EMAIL_ENABLED=1 to enable delivery through the configured local sendmail and GREENPACK_REPORT_EMAIL_FROM. New portal requests queue received, planned and collected notices. Notices are retried every five minutes for up to seven days. Review the queue before enabling, since pending notices can be sent after configuration. A crash after transport acceptance can cause duplicate delivery. Mailbox ingestion still requires a connected and approved mailbox adapter.

## Offline reports

Production shift reports and maintenance inspections can be explicitly queued on a trusted tablet. The browser stores the report and any photo in IndexedDB until it syncs. Queue entries are scoped to the signed-in user and branch. Failed validations remain visible in Offline queue for review or discard. A server receipt prevents duplicate submissions after interrupted responses. Open the application while connected and sign in before a short outage. Browser storage can be cleared by device policies, so use managed devices and confirm successful synchronization.
