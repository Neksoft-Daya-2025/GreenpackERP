const iot = (() => {
  let data,
    active,
    tab = 0,
    seq = 0,
    refreshing = false;
  const canBins = () => !!session?.canBook;
  const canScale = () => !!session?.advance[2];
  const allowed = () => canBins() || canScale();
  const manager = () => session?.transport.manage;
  const time = (s) =>
    s
      ? new Date(s).toLocaleString("en-GB", {
          timeZone: "Europe/Bucharest",
          day: "2-digit",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        })
      : "—";
  const button = (name, method, cls = "link") =>
    actionButton(name, "iot." + method, cls);
  const action = (name, method, id, cls) =>
    button(name, method + "(" + id + ")", cls);
  const status = (b) =>
    b.offline
      ? "Offline"
      : b.fill == null
        ? "Waiting"
        : b.load_id
          ? "Pickup booked"
          : b.alert
            ? "Collect"
            : b.battery != null && b.battery <= 20
              ? "Low battery"
              : "Monitoring";
  const bin = (id) => data.bins.find((b) => b.id === id);
  const scale = (id) => data.scales.find((s) => s.id === id);
  const badge = (count) => {
    const el = $("iotCount");
    if (el) {
      el.textContent = count || "";
      el.hidden = !count;
    }
  };
  async function count() {
    if (!canBins() || document.hidden || page === 16) return;
    const b = branch;
    try {
      const r = await fetch("/api?branch=" + b + "&alarms=true");
      if (r.ok) {
        const result = await r.json();
        if (b === branch && page !== 16) badge(result.count);
      }
    } catch {}
  }
  async function open(quiet = false) {
    if (quiet && (refreshing || modal.open)) return;
    const current = ++seq,
      b = branch;
    if (active !== b) {
      active = b;
      data = null;
      tab = 0;
    }
    if (!canBins()) tab = 3;
    else if (!canScale() && tab === 3) tab = 0;
    refreshing = true;
    if (!quiet)
      $("main").innerHTML = "<section>Reading local sensors…</section>";
    try {
      const r = await fetch("/api?branch=" + b + "&iot=true", {
        signal: AbortSignal.timeout(8000),
      });
      if (r.status === 401) {
        if (current === seq) loginScreen(await r.text());
        return;
      }
      if (!r.ok) throw Error(await r.text());
      const output = await r.json();
      if (
        current !== seq ||
        b !== branch ||
        page !== 16 ||
        !session ||
        (quiet && modal.open)
      )
        return;
      data = output;
      data.updated = new Date().toLocaleTimeString();
      draw();
    } catch (e) {
      if (current === seq && b === branch && page === 16)
        $("main").innerHTML =
          `<section>Monitoring interrupted. ${esc(e.message)} ${button("Retry", "open()")}</section>`;
    } finally {
      if (current === seq) refreshing = false;
    }
  }
  function draw() {
    const { bins, scales } = data;
    const activeAlerts = bins.filter((b) => b.alert && !b.load_id);
    badge(activeAlerts.filter((b) => !b.acknowledged).length);
    const tabs = [
      "Bin monitor",
      "Collection alerts",
      "Alert history",
      "Weighbridge",
    ];
    const stats = canBins()
      ? [
          [
            "Connected bins",
            bins.filter((b) => b.measured && !b.offline).length +
              " / " +
              bins.length,
            "Fresh sensor readings",
          ],
          [
            "Collection due",
            activeAlerts.length,
            activeAlerts.filter((b) => !b.acknowledged).length +
              " unacknowledged",
          ],
          [
            "Offline",
            bins.filter((b) => b.offline).length,
            "Past reporting deadline",
          ],
          [
            "Low battery",
            bins.filter((b) => b.battery != null && b.battery <= 20).length,
            "20% or below",
          ],
        ]
      : [];
    $("main").innerHTML =
      `<div class="smart"><div class="heading"><div><h1>Smart waste</h1><p>${esc(session.active.name)} · Updated ${data.updated} · 5 s refresh</p></div><div class="controls">${button(icon("history") + " Refresh", "open()", "border")}${manager() ? (tab === 3 ? actionButton(icon("plus") + " Pair scale", "pairForm()", "primary") : button(icon("plus") + " Pair bin", "pair()", "primary")) : ""}</div></div>
 ${stats.length ? `<div class="auto-metrics">${stats.map(([label, value, note]) => `<article><small>${label}</small><strong>${value}</strong><span>${note}</span></article>`).join("")}</div>` : ""}
 <div class="fleetnav">${tabs.map((name, i) => ((i === 3 ? canScale() : canBins()) ? action("" + name, "select", i, i === tab ? "on" : "") : "")).join("")}</div>
 ${tab < 2 ? cards(tab === 0 ? bins : bins.filter((b) => b.alert)) : tab === 2 ? log() : scalesView(scales)}
 <p class="auto-note">Sensor times use Bucharest time. Monitoring pauses while this page is hidden or a dialog is open. The server continues receiving readings.</p></div>`;
  }
  function cards(list) {
    if (!list.length)
      return `<section><h2>${tab === 1 ? "No open collection alerts" : "No smart bins paired"}</h2><p>${tab === 1 ? "A reading at or above the configured threshold opens an alert." : "A branch manager can pair a bin and connect its sensor through the local gateway."}</p></section>`;
    return `<div class="bins">${list
      .map(
        (
          b,
        ) => `<section class="bin-card ${b.offline ? "lost" : b.alert ? "due" : ""}">
 <div class="bin-title"><h2>${esc(b.name)}</h2><span>${status(b)}</span></div>
 <p>${esc(b.customer)} · ${esc(b.site)}</p>
 <div class="bin-body"><div class="bin-tank" aria-hidden="true"><i style="height:${b.fill ?? 0}%"></i><u style="bottom:${b.threshold}%"></u></div>
 <div><strong>${b.fill == null ? "—" : b.fill + "%"}</strong><p>${esc(b.material)} · ${b.fill == null ? "" : Math.round((b.fill * b.litres) / 100) + " / "}${b.litres} L</p><p>Alert at ${b.threshold}% · Battery ${b.battery == null ? "unknown" : b.battery + "%"}</p></div></div>
 <p>Last signal · ${time(b.measured)}</p>
 ${b.alert ? `<p class="bin-note">Alert #${b.alert} · Peak ${b.peak}% · ${b.load_id ? "GP-" + b.load_id + " · " + steps[b.stage] : b.acknowledged ? "Acknowledged" : "Awaiting review"}</p>` : ""}
 <div class="controls">${action("Details", "detail", b.id)}${b.alert && !b.acknowledged ? action("Acknowledge", "ack", b.id) : ""}${b.alert && !b.load_id && !b.offline ? action("Book pickup", "book", b.id, "primary") : ""}</div>
 </section>`,
      )
      .join("")}</div>`;
  }
  function log() {
    return (
      fleetTable(
        ["Bin", "Opened", "Peak", "Acknowledged by", "Booking", "Status"],
        data.alerts.map((a) => [
          esc(a.name),
          time(a.opened),
          a.peak + "%",
          esc(a.actor || "—"),
          a.load_id ? "GP-" + a.load_id : "—",
          a.closed ? esc(a.reason) + " · " + time(a.closed) : "Open",
        ]),
        "No sensor alerts recorded.",
      ) +
      "<p>Latest 100 alerts. An alert resets when the fill level falls at least 10 percentage points below the threshold.</p>"
    );
  }
  function scalesView(scales) {
    return (
      `<section class="auto-intro"><h2>Automatic capture</h2><p>Verify the truck and clear the scale before arming. Within two minutes, the auto-scale gateway must report a stable zero and then a stable loaded weight. Arm again for tare after unloading.</p></section>` +
      fleetTable(
        [
          "Scale",
          "Last positive reading",
          "Selected load",
          "Capture state",
          "",
        ],
        scales.map((s) => [
          esc(s.name),
          s.kg
            ? s.kg +
              " kg · " +
              time(s.measured) +
              (s.used_by ? " · GP-" + s.used_by : "")
            : "—",
          s.load_id
            ? `GP-${s.load_id} · ${esc(s.plate)} · ${s.stage === 2 ? "Gross" : "Tare"}`
            : "—",
          s.load_id
            ? (s.zeroed ? "Waiting for weight" : "Waiting for zero") +
              "<br>Until " +
              time(s.expires) +
              " · " +
              esc(s.operator)
            : "Idle",
          s.load_id
            ? action("Disarm", "cancel", s.id)
            : action("Arm scale", "arm", s.id, "border"),
        ]),
        "No scales connected. A manager can pair one under Fleet → Devices.",
      ) +
      '<h2 class="ticket-title">Scale captures</h2>' +
      fleetTable(
        ["Time", "Scale", "Booking", "Vehicle", "Reading", "Weight"],
        data.tickets.map((t) => [
          time(t.measured),
          esc(t.name),
          "GP-" + t.used_by,
          esc(t.plate),
          t.kind,
          t.kg + " kg",
        ]),
        "No linked scale readings yet.",
      )
    );
  }
  const settings = (b) =>
    field(
      "threshold",
      "Collection threshold (%) · 20–100",
      "number",
      b?.threshold ?? 80,
      20,
    ) +
    field(
      "timeout",
      "Offline after (minutes) · 1–10080",
      "number",
      b?.timeout_minutes ?? 30,
    );
  function pair() {
    const key = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    show(
      "Pair smart bin",
      field("name", "Bin ID or name") +
        field("customer", "Customer") +
        field("site", "Pickup address") +
        field("material", "Waste stream") +
        field("litres", "Capacity (L)", "number", 1100) +
        settings() +
        '<p>Save this sensor key privately before pairing. It is shown only here.</p><input aria-label="Device key" readonly value="' +
        key +
        '">' +
        actionButton("Copy key", "copyKey()"),
      "Pair sensor",
      (v) => ({ ...v, action: "iot_pair", key }),
    );
  }
  function detail(id) {
    const b = bin(id);
    show(
      esc(b.name),
      `<p>${esc(b.site)} · Offline after ${b.timeout_minutes} min</p><p>Latest 24 readings</p><div class="sample-log">${
        (b.history || [])
          .slice()
          .reverse()
          .map(
            (r) =>
              `<p>${time(r.measured)} · ${r.fill}% full · Battery ${r.battery == null ? "—" : r.battery + "%"}</p>`,
          )
          .join("") || "<p>Waiting for first sample.</p>"
      }</div>` +
        (manager() ? settings(b) + action("Retire sensor", "retire", id) : ""),
      manager() ? "Save settings" : null,
      (v) => ({ ...v, action: "iot_config", id }),
    );
  }
  function retire(id) {
    show(
      "Retire " + esc(bin(id).name) + "?",
      "<p>This blocks new readings and closes the active alert. Existing bookings remain.</p>",
      "Retire sensor",
      () => ({ action: "iot_retire", id }),
    );
  }
  function ack(id) {
    const b = bin(id);
    show(
      "Acknowledge alert #" + b.alert,
      `<p>${esc(b.name)} · ${esc(b.site)} · ${b.fill}% full</p><p>The alert stays open until the sensor reports a lower level.</p>`,
      "Acknowledge",
      () => ({ action: "iot_ack", id, alert: b.alert }),
    );
  }
  function book(id) {
    const b = bin(id),
      free = fleet.filter((t) => !assigned(t) && !unavailable(t));
    if (!free.length)
      return notice("No available vehicles. Check Fleet and refresh.");
    const when = new Date(Date.now() + 3600000);
    const parts = new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Europe/Bucharest",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .format(when)
      .replace(" ", "T");
    show(
      "Book pickup",
      `<p>${esc(b.customer)} · ${esc(b.site)} · ${esc(b.material)}</p><p>Check available payload. Fill volume does not determine weight.</p>` +
        choose(
          "plate",
          "Vehicle",
          free
            .map((t) =>
              opt(
                t.plate,
                t.plate + " · " + t.driver + " · " + t.capacity + " kg",
              ),
            )
            .join(""),
        ) +
        field("time", "Pickup time · Bucharest", "datetime-local", parts) +
        field("rate", "Fee per tonne · " + session.currency, "number"),
      "Create booking",
      (v) => ({ ...v, action: "iot_book", id, alert: b.alert }),
    );
  }
  function arm(id) {
    const available = data.loads.filter(
      (l) => !data.scales.some((s) => s.load_id === l.id),
    );
    if (!available.length)
      return notice("No unassigned loads awaiting gross or tare.");
    show(
      "Arm " + esc(scale(id).name),
      choose(
        "load",
        "Select verified vehicle",
        opt("", "Choose booking") +
          available
            .map((l) =>
              opt(
                l.id,
                "GP-" +
                  l.id +
                  " · " +
                  l.plate +
                  " · " +
                  (l.stage === 2 ? "Gross" : "Tare after " + l.gross + " kg"),
              ),
            )
            .join(""),
      ) +
        "<p>Keep the lane clear for zero. The next stable positive reading after zero will post automatically. Keep other vehicles off this scale.</p>",
      "Arm for two minutes",
      (v) => {
        const l = available.find((l) => l.id === +v.load);
        if (!l) throw Error("Choose a booking");
        return { action: "iot_arm", id, load: l.id, stage: l.stage };
      },
    );
  }
  function cancel(id) {
    const s = scale(id);
    show(
      "Disarm " + esc(s.name) + "?",
      `<p>Cancel automatic capture for GP-${s.load_id}.</p>`,
      "Disarm",
      () => ({ action: "iot_cancel", id, load: s.load_id, expires: s.expires }),
    );
  }
  setInterval(() => {
    if (page === 16 && allowed() && !document.hidden) open(true);
  }, 5000);
  setInterval(count, 30000);
  return {
    allowed,
    open,
    count,
    select: (i) => {
      tab = i;
      draw();
    },
    pair,
    detail,
    retire,
    ack,
    book,
    arm,
    cancel,
  };
})();
