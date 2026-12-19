const automation = (() => {
  let data,
    activeBranch,
    token = 0,
    tab = 0;
  const fmt = (v) =>
    Number(v).toLocaleString("en-GB", { maximumFractionDigits: 1 });
  const kg = (v) => fmt(v) + " kg";
  const total = (xs) => xs.reduce((a, b) => a + b, 0);
  const date = (offset) => {
    const d = new Date(data.today + "T12:00Z");
    d.setUTCDate(d.getUTCDate() + offset);
    return d.toISOString().slice(0, 10);
  };
  const short = (s) =>
    new Date(s + "T12:00Z").toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      timeZone: "UTC",
    });
  const btn = (text, code, cls = "link") => actionButton(text, code, cls);
  const reviewButton = (group, i) =>
    btn("Review", `automation.review('${group}',${i})`, "border");
  const names = [
    "Insights",
    "Waste forecast",
    "Scheduling",
    "Route optimization",
    "Maintenance",
  ];
  async function open(quiet = false) {
    const seq = ++token,
      b = branch;
    if (activeBranch !== b) {
      tab = 0;
      activeBranch = b;
      data = null;
    }
    if (!quiet)
      $("main").innerHTML = "<section>Analysing branch records…</section>";
    try {
      const res = await fetch("/api?automation=true&branch=" + b);
      if (res.status === 401) {
        if (seq === token) await sync();
        return;
      }
      if (!res.ok) throw Error(await res.text());
      const output = await res.json();
      if (page !== 15 || seq !== token || b !== branch || !session) return;
      if (quiet && modal.open) return;
      data = output;
      data.updated = new Date().toLocaleTimeString();
      draw();
    } catch (e) {
      if (seq === token && page === 15 && branch === b)
        $("main").innerHTML =
          `<section>Automation unavailable. ${esc(e.message)} ${btn("Retry", "automation.open()")}</section>`;
    }
  }
  function metric(label, value, note) {
    return `<article><small>${label}</small><strong>${value}</strong><span>${note}</span></article>`;
  }
  function draw() {
    const { forecast, requests, routes, service } = data;
    const saving = total(
      routes.filter((r) => r.key).map((r) => r.before - r.after),
    );
    const due = service.filter(
      (m) =>
        m.fuel?.alert ||
        m.open.some((j) => j.status === "In service" || j.due <= date(30)) ||
        m.prediction?.due <= date(30),
    );
    $("main").innerHTML =
      `<div class="automation"><div class="heading"><div><h1>Automation</h1><p>${esc(session.active.name)} · Local analysis · ${short(data.today)} · Updated ${data.updated}</p></div>${btn(icon("history") + " Refresh", "automation.open()", "border")}</div>
<div class="auto-metrics">
${metric("Next 7 days", forecast.values ? kg(total(forecast.values)) : "Learning", forecast.values ? "Predicted inbound weight" : forecast.active + " days with receipts")}
${metric("Ready to book", requests.filter((q) => q.key).length + " / " + requests.length, "Pending pickup requests")}
${metric("Potential distance saved", fmt(saving) + " km", "Direct distance · planned routes")}
${metric("Service watch", due.length + (due.length === 1 ? " vehicle" : " vehicles"), "Fuel alerts or service within 30 days")}
</div>
<div class="fleetnav">${names.map((s, i) => btn(s, "automation.select(" + i + ")", i === tab ? "on" : "")).join("")}</div>
${[insights, forecastView, schedule, routesView, maintenance][tab]()}
<p class="auto-note">Runs on this Mac. Updates every five minutes while open. Changes require approval and appear in Activity log.</p></div>`;
  }
  function insights() {
    const { current: c, previous: p, queue, held, late } = data;
    const recovery = (x) => (x.sorted ? (100 * x.recovered) / x.sorted : null);
    const delta = p.kg ? ((c.kg - p.kg) * 100) / p.kg : null;
    const item = (head, detail, code, label) =>
      `<div class="auto-item"><div><strong>${head}</strong><p>${detail}</p></div>${btn(label, code)}</div>`;
    const alerts = data.service.filter((m) => m.fuel?.alert);
    const rate = recovery(c),
      prior = recovery(p);
    return `<div class="auto-grid"><section><h2>Branch performance</h2><p>${short(date(-28))} – ${short(date(-1))} compared with the preceding 28 days</p>
 ${item(kg(c.kg) + " received", delta == null ? "No prior weight for comparison." : delta === 0 ? "Unchanged from the previous period." : fmt(Math.abs(delta)) + "% " + (delta < 0 ? "below" : "above") + " the previous " + kg(p.kg) + ".", "automation.select(1)", "Forecast")}
 ${item(c.loads + " weighed loads", c.loads ? kg(c.kg / c.loads) + " per load. Previous period had " + p.loads + " loads." : "Check weighbridge data before planning capacity.", "go(3)", "Weighbridge")}
 ${item(rate == null ? "Recovery unavailable" : fmt(rate) + "% material recovery", rate == null ? "No sorted receipts in this period." : kg(c.recovered) + " recovered from " + kg(c.sorted) + " sorted." + (prior == null ? "" : " Previous rate " + fmt(prior) + "%."), "go(4)", "Sorting")}
 </section><section><h2>Operations to review</h2><p>Current queues and exceptions</p>
 ${alerts.length ? item(alerts.length + " fuel alerts", "Two consecutive increases above the historical threshold. Check refill logs.", "automation.select(4)", "Maintenance") : ""}
 ${item(late + " overdue pickups", late ? "Check collection times and contact dispatch." : "No past-due bookings.", "go(1)", "Bookings")}
 ${item(kg(queue) + " awaiting sorting", queue ? "Review the sorting queue before accepting more intake." : "Sorting queue is clear.", "go(4)", "Sorting")}
 ${item(kg(held) + " on hold", held ? "Check hold reasons before allocating stock." : "No blocked stock.", "go(5)", "Inventory")}
 </section></div>`;
  }
  function forecastView() {
    const f = data.forecast,
      values = f.values || [];
    const points = [
      ...data.history.slice(-7).map((d) => ({ day: d.day, kg: d.kg })),
      ...values.map((kg, i) => ({ kg, day: date(i), prediction: true })),
    ];
    const max = Math.max(1, ...points.map((p) => p.kg));
    const peak = Math.max(...values);
    return `<section><h2>Daily inbound weight</h2><p>Recorded net weight in green · Forecast in lime · kg</p>
 <div class="auto-bars">${points.map((p) => `<div title="${p.day} · ${kg(p.kg)}"><span>${fmt(p.kg)}</span><i class="${p.prediction ? "predicted" : ""}" style="height:${Math.max(1, (135 * p.kg) / max)}px"></i><small>${short(p.day)}</small></div>`).join("")}</div>
 ${values.length ? `<h2>Peak forecast · ${short(date(values.indexOf(peak)))} · ${kg(peak)}</h2><p>${f.model} selected from three models. Mean absolute error on the selection week was ${kg(f.mae)} per day. Actual results can vary.</p>` : "<h2>More history needed</h2><p>Requires 28 elapsed days since the first receipt, at least eight receiving days and activity in the past 14 days.</p>"}
 <p>${f.active} receiving days across ${f.span} days of history. Days without receipts count as zero. Review gaps and shutdowns before planning shifts. Dates use Bucharest time.</p></section>`;
  }
  function schedule() {
    return (
      `<section class="auto-intro"><h2>Collection schedule</h2><p>Up to 250 pending CRM requests, earliest first. Matches one active booking per truck using capacity, driver availability, licence, service and route dates. Confirm the driver’s shift separately.</p></section>` +
      fleetTable(
        [
          "Requested · RO",
          "Customer / site",
          "Material",
          "Proposed crew",
          "Status",
        ],
        data.requests.map((q, i) => [
          q.requested.slice(0, 16).replace("T", " "),
          esc(q.customer) + "<br>" + esc(q.site),
          esc(q.material) + " · " + kg(q.kg),
          q.key
            ? esc(q.plate) +
              " · " +
              esc(q.driver) +
              "<br>" +
              kg(q.capacity) +
              " capacity"
            : "—",
          q.key ? reviewButton("requests", i) : esc(q.blocked),
        ]),
        "No pending portal pickup requests.",
      )
    );
  }
  function routesView() {
    return (
      `<section class="auto-intro"><h2>Planned routes</h2><p>First and last stops stay fixed. Savings use direct distances between coordinates. Check road access, traffic and time windows before approval. Up to 250 plans.</p>${btn("Plan a route", "fleetTab=3;go(2)")}</section>` +
      fleetTable(
        ["Route", "Vehicle", "Stops", "Original", "Proposed", "Saving", ""],
        data.routes.map((r, i) => [
          esc(r.name) + "<br>" + r.day,
          esc(r.plate),
          r.stops.length,
          fmt(r.before) + " km",
          fmt(r.after) + " km",
          r.key ? fmt(r.before - r.after) + " km" : "—",
          r.key
            ? reviewButton("routes", i)
            : r.stops.length < 4
              ? "Fixed order"
              : "No improvement found",
        ]),
        "Create a route in Fleet with at least four stops to compare orders.",
      )
    );
  }
  function maintenance() {
    return (
      `<section class="auto-intro"><h2>Predictive maintenance</h2><p>Projects odometer readings from fuel logs. Estimates recurring service dates from at least three completions of the same job on separate dates. Check service recommendations against the vehicle’s maintenance plan. Fuel alerts compare the last two refill intervals with the historical median. Verify partial fills and changes in payload before investigating equipment.</p>${btn("Open work orders", "fleetTab=5;go(2)")}</section>` +
      fleetTable(
        [
          "Vehicle",
          "Last reading",
          "30-day outlook",
          "Fuel trend",
          "Open work",
          "Next predicted job",
          "",
        ],
        data.service.map((m, i) => [
          esc(m.plate),
          m.km == null
            ? "No logs in 90 days"
            : fmt(m.km) + " km<br>" + m.age + " days ago",
          m.daily == null
            ? "More recent logs needed"
            : fmt(m.month) + " km<br>" + fmt(m.daily) + " km/day",
          m.fuel
            ? (m.fuel.alert
                ? '<b class="fuel-alert">Check consumption</b><br>'
                : "") +
              fmt(m.fuel.recent) +
              " vs " +
              fmt(m.fuel.baseline) +
              " L/100 km"
            : "Need 8 log days",
          m.open
            .map(
              (j) =>
                esc(j.job) +
                " · " +
                j.due +
                " · " +
                (j.status === "Planned" && j.due < data.today
                  ? "Overdue"
                  : j.status),
            )
            .join("<br>") || "—",
          m.prediction
            ? esc(m.prediction.job) +
              " · " +
              m.prediction.due +
              "<br>Median interval " +
              m.prediction.interval +
              " days"
            : "Insufficient repeat history",
          m.key ? reviewButton("service", i) : "—",
        ]),
        "No branch vehicles.",
      ) +
      "<p>Estimates require three logged days spanning at least a week within 90 days and a reading in the last 14 days. Service suggestions cover the next 30 days for idle trucks with no open work.</p>"
    );
  }
  function review(group, i) {
    const r = data[group][i],
      b = branch;
    const list = (stops) =>
      "<ol>" +
      stops.map((p) => "<li>" + esc(p.name) + "</li>").join("") +
      "</ol>";
    const [title, body, submit] =
      group === "routes"
        ? [
            "Update " + esc(r.name),
            `<p>${esc(r.plate)} · ${r.day} · Saves ${fmt(r.before - r.after)} direct km</p><div class="auto-grid"><div>Current${list(r.stops)}</div><div>Proposed${list(r.proposed)}</div></div>`,
            "Apply stop order",
          ]
        : group === "requests"
          ? [
              "Book collection",
              `<p>${esc(r.customer)} · ${esc(r.site)}</p><p>${r.requested.slice(0, 16).replace("T", " ")} · ${kg(r.kg)} ${esc(r.material)}</p><p>${esc(r.driver)} · ${esc(r.plate)} · ${kg(r.capacity)} capacity</p><p>This accepts the portal request and reserves the vehicle.</p>`,
              "Accept and book",
            ]
          : [
              "Schedule service",
              `<p>${esc(r.plate)} · ${esc(r.prediction.job)} · ${r.schedule}</p><p>${r.prediction.count} completed jobs, median interval ${r.prediction.interval} days. Estimated due ${r.prediction.due}. This creates a planned work order.</p>`,
              "Create work order",
            ];
    show(title, body, submit, () => {
      if (b !== branch) throw Error("Branch changed");
      return { action: "automation_apply", plate: r.plate, key: r.key };
    });
  }
  setInterval(() => {
    if (session && page === 15 && !document.hidden && !modal.open) open(true);
  }, 300000);
  return {
    open,
    review,
    select: (i) => {
      tab = i;
      draw();
    },
  };
})();
