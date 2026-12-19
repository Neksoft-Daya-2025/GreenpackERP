# Greenpack Field · Phase 13

The ERP stays at [localhost](https://localhost:8443/). The [field app](https://localhost:8443/mobile/) can be tested on this Mac. A phone has its own localhost, so it needs a USB connection for first use and subsequent sync. Use a separate pairing for each device and browser profile.

## At the depot

1. Complete the existing administrator setup on the Mac. In Fleet → Field team, an administrator or branch manager chooses **Pair phone**, enters the team member's name and selects Driver or Field staff. Keep the single-use 20-character code private. It expires in 15 minutes.
2. On the Mac run **Connect Android.command**. In desktop Chrome open `chrome://inspect/#devices` and enable USB discovery. On a trusted Android phone enable developer options and USB debugging, connect a data cable and authorize this Mac. In Chrome's Port forwarding dialog enable forwarding from **8794** to **localhost:8794**. See [Chrome USB instructions](https://developer.chrome.com/docs/devtools/remote-debugging/local-server/). The temporary HTTP bridge listens only on this Mac's loopback addresses. It only forwards field assets and same-origin mobile requests. Do not expose it via Wi-Fi, a tunnel or a public proxy.
3. In regular Android Chrome open **http://localhost:8794/mobile/** including the final slash. Use Install app or Add to Home screen if offered. Open the installed app and enter the code. Wait for **Offline ready**. Keep using the same origin and browser profile. Check offline reload before leaving.
4. Back on the Mac refresh Fleet → Field team. A dispatcher, manager or administrator selects **Assign collection** and chooses a paired device and a booked or in-transit pickup. The field assignment is separate from the vehicle's registered driver. Both field roles can see and submit only their assigned work. One device owns each pickup at a time.
5. Tap **Sync** on the phone. Check the list, disconnect the cable, disable debugging and stop the bridge with Control-C.

## On site

Open a collection. Start GPS with permission if appropriate. Keep the app visible. It records at most one fix every 30 seconds when the browser supplies location changes. Stop GPS, leaving the pickup, or confirming it ends tracking. The browser can suspend tracking when the screen locks. Observe company location and privacy policies.

Take a collection photo and enter the signer's name. Have them read the acknowledgement and sign on screen. Confirm collection. This is a handwritten electronic acknowledgement with a device timestamp and server receipt time. There is no certificate-based identity verification. A photo, signature and signer are required. GPS is optional. Check required transport paperwork before collecting. Offline confirmation cannot verify live compliance checks.

## Reconcile at the depot

Repeat the USB connection and open the app. Sync runs on reconnect and every 30 seconds while visible. Tap **Sync** for an immediate retry. Wait for a fresh sync time and zero pending records. Refresh Fleet → Field team and check **View track** and **View proof**. Tracks show up to 1,500 recent points without external map tiles. The list shows up to 500 open and recent assignments. Coordinates are phone-reported. The recorded track is separate from vehicle telemetry and customer tracking.

Accepted proof advances a booked load to In transit after pickup checks. Proof arriving later attaches without advancing the load again. If a document or permit is missing, resolve it in Compliance and retry. If a job was released, contact dispatch before discarding anything. Sync before release, revocation or device expiry (90 days). Revoking a device cancels its open assignments. Recovery invalidates device access and cancels open assignments. Re-pair and reassign after recovery.

## Local data and limits

Use managed, screen-locked phones with encrypted storage. Browser storage holds the device credential, assignments, drafts and queued proof without a separate app password. Clearing site data, uninstalling, low storage or losing a device may destroy unsynced work. Mac backups only contain synced records. Revocation blocks the next server request and cannot erase an offline device. Use **Clear this device** after sync and revoke its pairing on the Mac before reuse. Restrict access to proof and establish an appropriate retention schedule. No automatic GPS or proof deletion is configured.

The Mac has no internet-facing listener. No live remote dispatch, background GPS service, native APK or iPhone USB workflow is included. Test the real phone, camera, positioning permissions and USB forwarding before operational use.

## Regression test

Run a local test server on 127.0.0.1:8792 with `--test-db --demo` and initialize the synthetic admin using the branch tests. With Chrome and playwright-core available, run `node tests/mobile.mjs`. PLAYWRIGHT_CORE can specify the absolute path to playwright-core/index.mjs. This uses simulated coordinates and a local test image.
