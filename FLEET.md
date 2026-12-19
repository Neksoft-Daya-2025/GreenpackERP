# Fleet operations and device guide

Open [Fleet](https://localhost:8443/#fleet). If this Mac has no administrator yet, create the first account. Select the branch in the top bar. Main facility starts empty. Bucharest demo contains example bookings. Device and route data are not seeded.

## Who can do what

Administrators and assigned branch managers can pair and revoke devices. They and dispatchers can view GPS trails, manage drivers, plan routes and record fuel and service. Finance has read access to fuel and maintenance. Weighbridge staff, managers and administrators can capture weights. Branch membership and permissions are checked on the server. A device key can only submit readings for its assigned vehicle or branch scale.

## Operating a shift

1. In **Drivers**, add contact details, licence number and expiry. Older vehicles and the quick-add vehicle form create name-only profiles. Complete these manually. Missing expiry remains permitted for compatibility. Inactive or known expired drivers block new bookings and route starts. Expiry warnings start 30 days before the recorded date.
2. In **Vehicles**, add a registration, payload and driver. Each driver record can be assigned to one vehicle at a time per branch. Release the old assignment before moving a driver. Complete active bookings through tare and close driving routes before changing assignments.
3. Create the pickup under **Bookings** first if it should be linked to the route. **Routes → Plan route** links the selected truck's current booked or in-transit pickup. Otherwise it creates a standalone trip. Enter 2–25 named points in decimal latitude and longitude. The nearest-first option compares a greedy ordering to the original, keeping both endpoints fixed. Distances are direct great-circle estimates. Road restrictions, traffic, travel times and payload optimization are outside this calculation.
4. Open the route, start it and confirm each stop in order. The final confirmation closes the route. A started trip reserves the truck. Cancelling a route leaves its booking intact. Booking stages are separate, including pickup start and weighbridge arrival. Only one vehicle booking can be active at a time, regardless of date.
5. **GPS tracking** refreshes every 10 seconds while visible. Select a paired tracker to see its latest 100 positions. Fixes older than two minutes are marked stale. A driving route also shows the last known position on opening. The default plot uses a coordinate grid. Enabling street tiles sends the viewed area to OpenStreetMap. Opening Google Maps sends the route coordinates to Google. These optional features require internet access.
6. **Fuel** records litres purchased, odometer in km, station or receipt, and total in RON. Readings must increase and dates cannot move backwards. Filter by truck for totals and weighted price per litre.
7. **Maintenance** schedules work by due date. A planned order can be cancelled. Start service on an idle truck to block new bookings and route starts. Enter the work performed, vendor and cost to return it to the fleet.
8. **Weighbridge** allows manual entry or selection of a fresh stable reading. Verify the registration and weight before submission. After unloading, repeat for tare. The load records its driver at booking and the source of each new weight. Print the ticket after tare. Legacy weights have no historical device ID.

## Local device connection

In **Fleet → Devices → Pair device**, choose a weighbridge or GPS tracker. Assign the truck for GPS. Copy the key before saving and keep it in a private credential store. Revoking a device disables its key and removes its live feed. Pair again for a new key. No device keys are stored in source code.

The Rust gateway accepts one continuous line-oriented stream per process. It reads standard input. Configure the receiver, serial port settings and connection with the hardware supplier first. The following zsh commands assume a configured stream on this Mac, one key per terminal. Replace the example port with the appropriate device.

```zsh
source "$HOME/.cargo/env"
cargo build --locked
read -rs "GP_DEVICE_KEY?Device key: "
echo
export GP_DEVICE_KEY
export GP_SOCKET="$HOME/.greenpack/run/api.sock"
~/.greenpack/bin/gateway gps < /dev/cu.YOUR_GPS_PORT
unset GP_DEVICE_KEY
```

For a scale, start the same way with its own key and run `~/.greenpack/bin/gateway scale < /dev/cu.YOUR_SCALE_PORT`.

- GPS accepts checksum-valid NMEA GPRMC and GNRMC sentences with active fix, UTC time, date, coordinates and speed in knots. The gateway converts speed to km/h.
- Scale mode accepts stable gross frames such as `ST,GS,+006000kg`. It ignores unstable, negative, net, fractional and non-kg frames. It submits the first positive stable weight, then requires a stable zero before sending another weight. If a capture expires, clear the platform and obtain a fresh zero and measurement. A restart resets the gateway's in-memory latch.
- The process stops on a failed submission. Check the clock, connection, key and server response before resuming. It has no persistent offline queue. Other formats require a vendor-specific adapter.

### HTTP adapter contract

A local adapter may POST JSON directly to `https://localhost:8443/telemetry` with `Authorization: Bearer <device key>` and `Content-Type: application/json`. Supply the actual measurement timestamp in RFC 3339 format with a timezone. Example payloads below use placeholder times.

```json
{"measured":"<timestamp>","lat":18.5204,"lon":73.8567,"speed":22.5}
```

```json
{"measured":"<timestamp>","stable":true,"kg":6000}
```

The server accepts GPS positions up to one hour old, stable scale measurements up to 30 seconds old and clock skew of up to five seconds into the future. Duplicate device timestamps are rejected. Only the latest unused scale reading within 60 seconds can be attached to a load. A successful capture consumes it in the same transaction. The server trusts the paired adapter's stable flag and timestamp. A scale serves the branch, so the operator must match the vehicle to the correct platform.

### Deployment boundary

This installation listens on the Mac only. A remote cellular tracker needs a local vendor relay or a separately secured network deployment. Do not expose the local HTTP port to the internet. No physical device was connected during development. Test actual protocol, units, stable/zero behaviour, scale calibration, clocks, loss of connection and printed ticket reconciliation before operational use. The app retains historical readings in PostgreSQL. Define location access and retention policies before collecting employee location data.

## Repeatable checks

Run the integration checks only on the separate test database. From the project directory, build and start the test process in one terminal.

```sh
source "$HOME/.cargo/env"
cargo test --locked
cargo build --locked
./database.sh
PORT=8792 cargo run --locked -- --test-db --demo
```

Run `node tests/branches.mjs` followed by `node tests/fleet.mjs` in another terminal. The first sets up a test administrator if needed. The second uses synthetic records and drives both gateway modes. These tests write only to the test instance when launched as described.

See [Smart waste](IOT.md) for calibrated bin sensors and operator-armed automatic weighing.
