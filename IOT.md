# Phase 15 · Smart waste on localhost

Open [Smart waste](https://localhost:8443/#smart-waste) in the existing ERP. Complete the initial administrator setup first if prompted. Select the correct branch before pairing. No external broker or cloud account is used. The server listens through the existing private Unix socket and localhost HTTPS proxy. A sensor in the field needs a receiver or vendor adapter attached to this Mac. The sensor's own localhost cannot reach this Mac.

## Pair and collect

1. An administrator or manager chooses **Pair bin**, enters the bin name, customer, pickup address, material, capacity in litres, collection threshold and offline timeout. Save the generated key privately before pairing. Give each sensor its own key. Greenpack stores a hash. Retire the sensor to revoke the key. Pair again to replace it.
2. Configure the sensor or receiver to provide line-delimited frames over a local serial port. Configure serial speed, parity and framing per supplier. Open **Connect Sensor.command** on the Mac, select a format, enter the port path and supply the key at the hidden prompt. Keep the Terminal session running. Use one session per device. Control-C stops it. If the port disconnects or delivery fails, check the terminal, fix the cause and restart. There is no disconnected gateway spool.
3. Under **Bin monitor**, check the signal time and expected level against the physical bin. **Details** shows the last 24 samples and lets managers edit thresholds. The level graphic uses the reported percentage. Estimated litres assume volume scales linearly with the measured level.
4. A fresh sample at or above the threshold opens one collection alert. Acknowledgement records the operator without closing it. **Book pickup** uses the bin's customer and location and requires an available truck, collection time and fee. Check payload separately. This creates a normal booking available in Fleet and the driver assignment workflow. One booking may be linked per alert.
5. The alert closes when the level falls at least 10 percentage points below the threshold. For example, a threshold of 80% opens at 80% and resets at or below 70%. Changing settings reevaluates the latest sample. Falling levels do not certify collection or advance a booking. Retiring a sensor closes its alert and leaves bookings intact.

Branch dispatchers may review, acknowledge and book alerts. Managers and administrators also configure sensors. The Smart waste page polls every five seconds while visible without a dialog. Other ERP screens refresh the sidebar count of unacknowledged alerts every 30 seconds. The database continues processing incoming readings with the browser closed. Alerts remain inside Greenpack. No SMS, email or external notification has been configured.

An offline sensor has exceeded the configured reporting timeout since its last measurement or pairing. Stale levels cannot initiate a new pickup. Battery levels at or below 20% are flagged. The latest 100 collection alerts are shown in history. Raw samples remain in PostgreSQL with no automatic purge. Set a practical reporting interval and monitor free disk space.

## Supported frames

Each frame ends in a newline. Use a local adapter to convert other hardware protocols. Do not replay buffered readings through the serial gateway because it timestamps frames on arrival.

| Mode | Example | Meaning |
|---|---|---|
| Bin percentage | `BIN,86.5,74` | 86.5% full and 74% battery. Battery is optional. |
| Bin distance | `MM,300,74` | 300 mm from the sensor to the material surface, 74% battery. |
| Manual or armed scale | `ST,GS,+006000kg` | Stable positive gross-mode reading in whole kilograms. |
| Scale zero | `ST,GS,+000000kg` | Stable empty platform. |

Distance conversion uses 100 × (empty − measured) / (empty − full). Enter both reference distances in millimetres. The empty distance must be greater. Values outside the calibration range are rejected. Example reference distances of 1100 and 100 mm produce 80% at 300 mm. Use the measured reference distances for the actual installation.

For a non-serial command-line adapter, use the private gateway environment in [FLEET.md](FLEET.md) and pipe frames to `~/.greenpack/bin/gateway bin` or `~/.greenpack/bin/gateway auto-scale`. Set GP_EMPTY_MM and GP_FULL_MM for distance input. A local authenticated adapter may also POST JSON to `https://localhost:8443/telemetry` using a device Bearer key. Bin payloads include a timezone-qualified RFC 3339 measured timestamp, numeric fill and optional battery. Use percentages from 0 to 100. Readings over five minutes old, more than five seconds in the future, duplicates and out-of-order samples are rejected.

## Operator-controlled weighbridge

1. A manager pairs a scale in Fleet → Devices. Start **Connect Sensor.command** in manual scale mode first. Compare known test weights and verify zero, unit, stability indicator, timing and vehicle identity before enabling automatic capture. The gateway relies on the indicator's stable flag. No physical equipment was commissioned during software testing.
2. Start the connection in operator-armed scale mode. A weighbridge operator, administrator or manager opens Smart waste → Weighbridge, verifies the lane and booking, and chooses **Arm scale**. The booking must be awaiting gross or tare. Keep other vehicles off the selected platform.
3. Wait for **Waiting for weight** after a fresh stable zero. Within the two-minute window, the next stable positive reading from that scale in automatic mode posts to the selected booking. The software does not identify the vehicle automatically. **Disarm** cancels the selection. Wait for confirmation before changing trucks.
4. Verify gross and unload. Select the same booking again for tare with the platform clear and repeat. Tare must be lower than gross. An invalid tare ends that attempt. Check the activity log, verify the platform and rearm. Successful tare releases the load for sorting.
5. The gateway sends a positive reading once per zero cycle. A gateway acceptance message confirms receipt of telemetry. Verify the linked ticket in **Scale captures** to confirm posting. Ordinary scale mode continues to support operator-selected readings in Weighbridge.

An arm is limited to one scale, one load and one stage. Sign-out removes it and expired sessions cannot authorize automatic posting. Arm records are excluded from backups. After recovery, verify paired devices and revoke any restored keys that should no longer be active. Review the last recorded readings before reconnecting.

## Tests

Build with `cargo build --locked` and run `cargo test --locked`. Start the isolated test server on port 8792 with `--test-db --demo`, initialize the synthetic administrator with the branch tests, then run `node tests/iot.mjs` and `node tests/fleet.mjs`. The IoT fixture passes synthetic serial frames through the Rust gateway. Use TEST_GATEWAY to select a different build.
