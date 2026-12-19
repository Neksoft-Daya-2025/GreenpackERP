// All reports are computed from one branch-authorized snapshot.
const reporting = (() => {
  let data,
    seq = 0,
    view,
    metric,
    grouping,
    focus,
    rank,
    mode,
    format,
    source,
    offset,
    exportRows;
  const allowed = () =>
    ["Administrator", "Manager", "Finance"].includes(session.active.role);
  function reset() {
    seq++;
    data = null;
    exportRows = null;
    source = "All";
    view = 0;
    metric = "processed";
    grouping = "month";
    focus = 0;
    rank = "processed";
    mode = "branch";
    format = "all";
    offset = 0;
  }
  reset();
  const names = {
    inbound: "Inbound",
    loads: "Loads weighed",
    processed: "Processed",
    batches: "Batches",
    recovered: "Recovered",
    yield: "Recovery rate",
    residue: "Residue",
    loss: "Process loss",
    paper: "Paper & cardboard",
    plastic: "Plastic",
    organic: "Organic",
    metal: "Metal",
    outbound: "Dispatched",
    shipments: "Shipments",
    sentResidue: "Residue shipped",
    revenue: "Revenue",
    sales: "Material sales",
    collections: "Collection services",
    cost: "Operating costs",
    bills: "Vendor bills",
    fuel: "Fuel cost",
    litres: "Fuel volume",
    service: "Maintenance",
    payroll: "Payroll expense",
    profit: "Operating result",
    margin: "Margin",
    perTon: "Cost per tonne processed",
    receipts: "Customer receipts",
    payments: "Vendor payments",
  };
  const masses = [
    "inbound",
    "processed",
    "recovered",
    "paper",
    "plastic",
    "organic",
    "metal",
    "residue",
    "loss",
    "outbound",
    "sentResidue",
  ];
  const mix = masses.slice(3, 9),
    counts = ["loads", "batches", "shipments"],
    rates = ["yield", "margin"];
  const unit = (k) =>
    masses.includes(k)
      ? "kg"
      : counts.includes(k)
        ? ""
        : rates.includes(k)
          ? "%"
          : k === "litres"
            ? "L"
            : k === "perTon"
              ? data.sites[0].currency + "/t"
              : data.sites[0].currency;
  const shift = (day, n) =>
    new Date(Date.parse(day) + 86400000 * n).toISOString().slice(0, 10);
  const span = (a, b) =>
    1 + Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
  function total(rows) {
    const t = Object.fromEntries(Object.keys(names).map((k) => [k, 0]));
    t.legacyShip = t.legacySort = 0;
    for (const r of rows)
      for (const [k, v] of Object.entries(r.metrics)) t[k] += v;
    t.recovered = t.paper + t.plastic + t.organic + t.metal;
    t.yield = t.processed ? (100 * t.recovered) / t.processed : null;
    t.revenue = t.sales + t.collections;
    t.cost = t.bills + t.fuel + t.service + t.payroll;
    t.profit = t.revenue - t.cost;
    t.margin = t.revenue > 0 ? (100 * t.profit) / t.revenue : null;
    t.perTon = t.processed ? (t.cost * 1000) / t.processed : null;
    return t;
  }
  const num = (v, d = 0) =>
    v.toLocaleString("en-GB", { maximumFractionDigits: d });
  const amount = (k, v) =>
    v == null
      ? null
      : masses.includes(k) ||
          counts.includes(k) ||
          rates.includes(k) ||
          k === "litres"
        ? v
        : v / 100;
  const val = (k, v, short = false) => {
    if (v == null) return "—";
    const x = amount(k, v);
    return (
      (short && Math.abs(x) >= 100000
        ? new Intl.NumberFormat("en", {
            notation: "compact",
            maximumFractionDigits: 2,
          }).format(x)
        : num(x, 2)) + (unit(k) === "%" ? "%" : unit(k) ? " " + unit(k) : "")
    );
  };
  function change(k, x, y) {
    if (x == null || y == null) return "No comparison";
    if (!rates.includes(k) && y <= 0)
      return y === x ? "Unchanged" : "Prior " + val(k, y, true);
    const diff = rates.includes(k) ? x - y : (100 * (x - y)) / y;
    return (
      (diff > 0 ? "+" : "") + num(diff, 2) + (rates.includes(k) ? " pp" : "%")
    );
  }
  const options = (list, x) =>
    list
      .map(
        ([k, n]) =>
          `<option value="${k}" ${String(k) === String(x) ? "selected" : ""}>${esc(n)}</option>`,
      )
      .join("");
  const select = (label, k, list, x) =>
    `<label>${label}<select aria-label="${label}" onchange="reporting.set('${k}',this.value)">${options(list, x)}</select></label>`;
  const btn = (label, cmd, cls = "") =>
    `<button type="button" class="${cls}" onclick="reporting.${cmd}">${label}</button>`;
  const card = (name, content, detail = "") =>
    `<section class="biCard"><h2>${name}</h2>${detail ? `<p>${detail}</p>` : ""}${content}</section>`;
  async function load(start, end, group = false) {
    const token = ++seq;
    const params = new URLSearchParams({ branch, reports: true, group });
    if (start) params.set("start", start);
    if (end) params.set("end", end);
    $("main").innerHTML = '<p role="status">Preparing reports…</p>';
    try {
      const res = await fetch("/api?" + params, { cache: "no-store" });
      const body = await res.text();
      if (token !== seq || page !== 12 || !session) return;
      if (res.status === 401) return loginScreen(body);
      if (!res.ok) throw Error(body);
      data = JSON.parse(body);
      data.group = group;
      focus = 0;
      offset = 0;
      draw();
    } catch (err) {
      if (token === seq && page === 12)
        $("main").innerHTML =
          `<h1>Report unavailable</h1><p>${esc(err.message)}</p>${btn("Return to current branch", "load()")}`;
    }
  }
  function open() {
    load(data?.start, data?.end, data?.group);
  }
  function apply(e) {
    e.preventDefault();
    const form = new FormData(e.target);
    load(form.get("start"), form.get("end"), form.get("scope") === "all");
  }
  function preset(n) {
    const d = data.today;
    load(
      n === "year"
        ? d.slice(0, 4) + "-01-01"
        : n === "month"
          ? d.slice(0, 7) + "-01"
          : shift(d, 1 - n),
      d,
      $("biScope").value === "all",
    );
  }
  function set(k, v) {
    offset = 0;
    if (k === "source") source = v;
    if (k === "view") view = +v;
    if (k === "focus") focus = +v;
    if (k === "metric") metric = v;
    if (k === "rank") rank = v;
    if (k === "grouping") grouping = v;
    if (k === "mode") mode = v;
    if (k === "format") format = v;
    if (k === "offset") offset = +v;
    draw();
  }
  const tabs = [
    "Overview",
    "Branches",
    "Financial analysis",
    "Waste recovery",
    "Explorer",
    "Source records",
  ];
  function controls() {
    return `<div class="heading"><div><h1>Management reports</h1><p>Updated ${esc(new Date(data.generated).toLocaleString("en-GB", { timeZone: "Europe/Bucharest" }))} · Bucharest</p></div><div class="biRow">${btn(icon("printer") + " Print", "print()") + btn(icon("download") + " Export CSV", "csv()", "primary")}</div></div>
 <form class="biRow biFilters" onsubmit="reporting.apply(event)">
 <label>Coverage<select name="scope" id="biScope">${options([["one", session.active.name], ...(!session.active.demo ? [["all", "All eligible branches"]] : [])], data.group ? "all" : "one")}</select></label>
 <label>From<input name="start" type="date" required value="${data.start}" max="${data.today}"></label>
 <label>Through<input name="end" type="date" required value="${data.end}" max="${data.today}"></label>
 <button class="primary">Apply</button>
 ${btn("30 days", "preset(30)") + btn("90 days", "preset(90)") + btn("Month", "preset('month')") + btn("Year", "preset('year')")}
 </form>
 <div class="biTabs">${tabs.map((t, i) => btn(t, `set('view',${i})`, i === view ? "chosen" : "")).join("")}</div>`;
  }
  function grouped(rows, first, last, by) {
    const buckets = new Map();
    for (let d = first; d <= last; d = shift(d, 1)) {
      const key =
        by === "day"
          ? d
          : by === "week"
            ? shift(d, -((new Date(d).getUTCDay() + 6) % 7))
            : d.slice(0, 7);
      if (!buckets.has(key))
        buckets.set(key, { label: key, from: d, rows: [] });
      buckets.get(key).to = d;
    }
    for (const r of rows) {
      const key =
        by === "day"
          ? r.day
          : by === "week"
            ? shift(r.day, -((new Date(r.day).getUTCDay() + 6) % 7))
            : r.day.slice(0, 7);
      buckets.get(key).rows.push(r);
    }
    return Array.from(buckets.values(), (b) => ({ ...b, t: total(b.rows) }));
  }
  function trend(current, prior) {
    const n = span(data.start, data.end),
      size = Math.ceil(n / 12),
      bars = [];
    for (let i = 0; i < n; i += size) {
      const series = [data.start, data.prior].map((day, j) => {
        const a = shift(day, i),
          b = shift(day, Math.min(n, i + size) - 1);
        return {
          a,
          b,
          x: total(
            (j ? prior : current).filter((r) => r.day >= a && r.day <= b),
          )[metric],
        };
      });
      bars.push(series);
    }
    const vals = bars
      .flat()
      .map((o) => o.x)
      .filter((x) => x != null);
    const hi = Math.max(0, ...vals),
      lo = Math.min(0, ...vals),
      width = 612,
      step = width / bars.length;
    const y = (x) => 162 - ((x - lo) * 140) / (hi - lo || 1);
    const chart = `<svg class="biPlot" viewBox="-54 0 694 205" role="img" aria-label="${names[metric]} by interval">
 ${[0, 0.5, 1].map((j) => `<path d="M14 ${22 + j * 70}h612" stroke="#e7eeeb"/>${hi !== lo || j === 1 ? `<text x="6" y="${26 + j * 70}" style="text-anchor:end">${new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(amount(metric, hi - (hi - lo) * j))}</text>` : ""}`).join("")}
 <path d="M14 ${y(0)}h612" stroke="#92a59e"/>
 ${bars
   .map((pair, i) => {
     const x = 14 + (i + 0.5) * step,
       w = Math.min(30, step * 0.34);
     return (
       pair
         .map(
           ({ a, b, x: v }, j) =>
             `<g><title>${a} – ${b} · ${val(metric, v)}</title>${v == null ? `<text x="${x + ((j ? 1 : -1) * w) / 2}" y="${y(0) - 3}">–</text>` : `<rect rx="2" x="${x + (j ? 2 : -w)}" y="${Math.min(y(v), y(0))}" width="${w}" height="${Math.abs(y(0) - y(v))}" fill="${j ? "#a9c2db" : "#11775c"}"/>`}</g>`,
         )
         .join("") + `<text x="${x}" y="188">${pair[0].a.slice(5)}</text>`
     );
   })
   .join("")}</svg>`;
    return card(
      names[metric] + " trend",
      `<div class="biRow"><strong>${val(metric, total(current)[metric])}</strong><span>Prior ${val(metric, total(prior)[metric])}</span></div>${chart}<div class="biRow"><i></i>Current <i style="background:#a9c2db"></i>Prior · ${size}-day intervals · MM-DD</div>`,
      "Hover over a bar for dates and values. Dashes indicate unavailable rates.",
    );
  }
  function composition(t) {
    if (!t.processed)
      return card(
        "Sorting outputs",
        "<p>No sorted batches in this period.</p>",
      );
    const palette = [
      "#13765e",
      "#5bb397",
      "#a2cc53",
      "#5a84ad",
      "#dc9046",
      "#a19caa",
    ];
    return card(
      "Sorting outputs",
      `<div class="biMix">${mix.map((k, i) => `<span style="width:${(100 * t[k]) / t.processed}%;background:${palette[i]}"></span>`).join("")}</div>${mix.map((k, i) => `<div class="biLine"><i style="background:${palette[i]}"></i>${names[k]}<b>${val(k, t[k])}</b><span>${num((100 * t[k]) / t.processed, 1)}%</span></div>`).join("")}`,
      val("processed", t.processed) + " sorted · shares of input",
    );
  }
  const raw = (k, v) => (v == null ? "" : Number(amount(k, v).toFixed(4)));
  function comparison(keys, t, p) {
    const head = ["Measure", "Current", "Previous", "Change"];
    exportRows = [
      [
        "Measure",
        "Unit",
        data.start + " / " + data.end,
        data.prior + " / " + shift(data.start, -1),
        "Change",
      ],
      ...keys.map((k) => [
        names[k],
        unit(k),
        raw(k, t[k]),
        raw(k, p[k]),
        change(k, t[k], p[k]),
      ]),
    ];
    return finTable(
      head,
      keys.map((k) => [
        names[k],
        val(k, t[k]),
        val(k, p[k]),
        change(k, t[k], p[k]),
      ]),
    );
  }
  function kpis(t, p) {
    return `<div class="biKpi">${["processed", "yield", "revenue", "profit"].map((k) => btn(`<span>${names[k]}</span><strong title="${val(k, t[k])}">${val(k, t[k], true)}</strong><small>${change(k, t[k], p[k])} · vs prior</small>`, `set('metric','${k}')`, metric === k ? "chosen" : "")).join("")}</div>`;
  }
  function age(rows) {
    const by = (payable, i) =>
      rows
        .filter((a) => a.payable === payable && (i === 5 || a.bucket === i))
        .reduce((s, a) => s + a.amount, 0);
    const labels = [
      "Not overdue",
      "1–30 days",
      "31–60 days",
      "61–90 days",
      "Over 90 days",
      "Total",
    ];
    const cols = ["Invoice age", "Receivable", "Payable"];
    exportRows.push(
      [],
      cols.map((h, i) => (i ? h + " " + unit("sales") : h)),
    );
    const body = labels.map((l, i) => {
      const x = by(false, i),
        y = by(true, i);
      exportRows.push([l, x / 100, y / 100]);
      return [l, val("sales", x), val("sales", y)];
    });
    return card(
      "Open invoices",
      finTable(cols, body),
      "As of " +
        data.end +
        " · days past due · includes tax, corrections and payments through this date.",
    );
  }
  function branchTable(sites, current, prior) {
    const keys = [
      "inbound",
      "processed",
      "yield",
      "outbound",
      "revenue",
      "profit",
      "margin",
    ];
    if (!keys.includes(rank)) keys.unshift(rank);
    const groups = sites
      .map((s) => ({
        s,
        t: total(current.filter((r) => r.branch === s.id)),
        p: total(prior.filter((r) => r.branch === s.id)),
      }))
      .sort((a, b) => (b.t[rank] ?? -Infinity) - (a.t[rank] ?? -Infinity));
    const head = [
      "Branch",
      ...keys.map((k) => names[k]),
      "Prior " + names[rank],
      "Change",
    ];
    exportRows = [
      [
        "Branch",
        ...keys.map((k) => names[k] + " " + unit(k)),
        "Prior " + names[rank] + " " + unit(rank),
        "Change",
      ],
      ...groups.map(({ s, t, p }) => [
        s.name,
        ...keys.map((k) => raw(k, t[k])),
        raw(rank, p[rank]),
        change(rank, t[rank], p[rank]),
      ]),
    ];
    const max = Math.max(0, ...groups.map(({ t }) => Math.abs(t[rank] || 0)));
    return card(
      "Branch performance",
      `<div class="biRow">${select("Rank by", "rank", Object.entries(names), rank)}${data.group || session.active.demo ? "" : btn("Compare eligible branches", "all()", "primary")}</div>` +
        finTable(
          head,
          groups.map(({ s, t, p }) => [
            btn(esc(s.name), `inspect(${s.id})`, "biLink"),
            ...keys.map((k) =>
              k === rank
                ? `<b>${val(k, t[k])}</b><div class="biBar" style="width:${max ? (100 * Math.abs(t[k] || 0)) / max : 0}%;background:${t[k] < 0 ? "#c9753c" : "#14785d"}"></div>`
                : val(k, t[k]),
            ),
            val(rank, p[rank]),
            change(rank, t[rank], p[rank]),
          ]),
        ),
      "Highest value first. Bars show magnitude. Select a branch to inspect its metrics.",
    );
  }
  function explorerTable(head, rows) {
    if (head.length <= 10) return finTable(head, rows);
    // Repeat branch and date columns across print sections.
    const sections = [];
    for (let i = 3; i < head.length; i += 6) {
      const block = (row) => row.slice(0, 3).concat(row.slice(i, i + 6));
      sections.push(finTable(block(head), rows.map(block)));
    }
    return `<div class="biScreen">${finTable(head, rows)}</div><div class="biPaper">${sections.join("")}</div>`;
  }
  function explorer(sites, current) {
    const list = Object.keys(names);
    const keys =
      format === "all"
        ? list
        : format === "money"
          ? list.slice(list.indexOf("revenue"))
          : format === "waste"
            ? list.slice(0, list.indexOf("revenue"))
            : [metric];
    const build = (s, rs) =>
      grouped(rs, data.start, data.end, grouping).map((b) => [
        s,
        b.from,
        b.to,
        ...keys.map((k) => raw(k, b.t[k])),
      ]);
    const rows =
      mode === "branch"
        ? sites.flatMap((s) =>
            build(
              s.name,
              current.filter((r) => r.branch === s.id),
            ),
          )
        : build("Combined", current);
    const head = [
      "Branch",
      "From",
      "Through",
      ...keys.map((k) => names[k] + " " + unit(k)),
    ];
    exportRows = [head, ...rows];
    const controls =
      select(
        "Time",
        "grouping",
        [
          ["month", "Month"],
          ["week", "Week from Monday"],
          ["day", "Day"],
        ],
        grouping,
      ) +
      select(
        "Breakdown",
        "mode",
        [
          ["branch", "By branch"],
          ["total", "Combined"],
        ],
        mode,
      ) +
      select(
        "Metrics",
        "format",
        [
          ["all", "All measures"],
          ["waste", "Waste"],
          ["money", "Finance & fleet"],
          ["single", "Single measure"],
        ],
        format,
      ) +
      (format === "single"
        ? select("Measure", "metric", Object.entries(names), metric)
        : "");
    return card(
      "Report explorer",
      `<div class="biRow">${controls}</div>` +
        explorerTable(
          head,
          rows
            .slice(offset, offset + 40)
            .map((row) =>
              row.map((x, i) => (i < 3 ? esc(x) : x === "" ? "—" : num(x, 4))),
            ),
        ) +
        `<div class="biRow">${offset ? btn("Previous", `set('offset',${offset - 40})`) : ""}Rows ${offset + 1}–${Math.min(offset + 40, rows.length)} of ${rows.length} ${offset + 40 < rows.length ? btn("Next", `set('offset',${offset + 40})`) : ""}</div>`,
      "CSV includes all rows. Print includes the visible page. Boundary periods are partial. Empty rates have no valid denominator.",
    );
  }
  function insights(sites, current, prior, aging) {
    const stats = sites.map((s) => {
      const t = total(current.filter((r) => r.branch === s.id)),
        p = total(prior.filter((r) => r.branch === s.id));
      const overdue = aging
        .filter((r) => !r.payable && r.branch === s.id && r.bucket > 0)
        .reduce((n, r) => n + r.amount, 0);
      return { s, overdue, loss: t.loss, change: t.profit - p.profit };
    });
    const items = [];
    for (const [key, label, k, tab] of [
      ["overdue", "Overdue receivables", "sales", 2],
      ["loss", "Process loss", "loss", 3],
      ["change", "Change in operating result", "profit", 2],
    ]) {
      const top = stats.reduce((a, b) =>
        Math.abs(b[key]) > Math.abs(a[key]) ? b : a,
      );
      if (top[key])
        items.push(
          btn(
            `${label} · ${esc(top.s.name)} · ${val(k, top[key])} ↗`,
            `inspect(${top.s.id},${tab})`,
          ),
        );
    }
    return items.length
      ? `<div class="biRow biFindings"><b>${sites.length > 1 ? "Largest amounts by branch" : "Review"}</b>${items.join("")}</div>`
      : "";
  }
  function draw() {
    const sites = data.sites.filter((s) => !focus || s.id === focus);
    const rows = data.daily.filter((r) => !focus || r.branch === focus);
    const current = rows.filter((r) => r.day >= data.start),
      prior = rows.filter((r) => r.day < data.start);
    const t = total(current),
      p = total(prior);
    const scope =
      sites.length === 1 ? sites[0].name : sites.length + " branches";
    const ageRows = data.aging.filter((a) => !focus || a.branch === focus);
    const missing = sites.filter((s) => !s.configured).length;
    const alerts = [
      !current.length
        ? "No period activity recorded. Check the range and source entries."
        : "",
      missing
        ? missing +
          (missing === 1 ? " branch uses" : " branches use") +
          " the RON default without a finance profile."
        : "",
      data.excluded
        ? data.excluded +
          (data.excluded === 1 ? " branch" : " branches") +
          " excluded for currency differences."
        : "",
      t.legacySort + t.legacyShip + p.legacySort + p.legacyShip
        ? "Imported sorting and dispatch dates use the receipt date."
        : "",
      t.processed !== t.recovered + t.loss + t.residue
        ? "Sorting mass does not reconcile. Review batch records."
        : "",
    ].filter(Boolean);
    let body = "";
    if (view === 0) {
      body =
        kpis(t, p) +
        insights(sites, current, prior, ageRows) +
        `<div class="biRow">${select("Trend", "metric", Object.entries(names), metric)}</div><div class="biGrid">${trend(current, prior) + composition(t)}</div>` +
        card(
          "Performance summary",
          comparison(
            [
              "inbound",
              "processed",
              "recovered",
              "yield",
              "outbound",
              "revenue",
              "cost",
              "profit",
              "margin",
            ],
            t,
            p,
          ),
          "Compared with the preceding " +
            span(data.start, data.end) +
            " days.",
        );
    } else if (view === 1) body = branchTable(sites, current, prior);
    else if (view === 2) {
      body = `<div class="biGrid">${card("Operating statement", comparison(["sales", "collections", "revenue", "bills", "fuel", "service", "payroll", "cost", "profit", "margin", "perTon", "receipts", "payments"], t, p), "Amounts exclude indirect tax except receipts and payments.")}<div>${age(ageRows)}${card("Cost mix", ["bills", "fuel", "service", "payroll"].map((k) => `<div class="biLine">${names[k]}<b>${val(k, t[k])}</b></div><div class="biBar" style="width:${t.cost > 0 ? Math.max(0, Math.min(100, (t[k] * 100) / t.cost)) : 0}%"></div>`).join(""))}</div></div>`;
    } else if (view === 3) {
      body = `<div class="biGrid">${card("Material balance", comparison(["loads", "inbound", "batches", "processed", ...mix, "recovered", "yield", "shipments", "outbound", "sentResidue"], t, p), "Receipts, sorting and dispatch are independent events.")}<div>${composition(t)}${card("Mass reconciliation", `<strong>${val("processed", t.processed - t.recovered - t.residue - t.loss)} difference</strong><p>Processed input less recovered output, physical residue and process loss.</p>`)}</div></div>`;
    } else if (view === 4) body = explorer(sites, current);
    else {
      exportRows = null;
      body =
        sites.length === 1
          ? '<div id="biRecords" role="status">Reading source records…</div>'
          : card(
              "Source records",
              "<p>Select a single branch in Focus to inspect its activity.</p>",
            );
    }
    const subtitle = `${data.sites[0].demo ? "Demo · " : ""}${esc(scope)} · ${unit("sales")} · ${data.start} – ${data.end} · Prior ${data.prior} – ${shift(data.start, -1)}`;
    $("main").innerHTML =
      `<div class="bi">${controls()}<div class="biRow biScope"><b>${subtitle}</b>${data.sites.length > 1 ? select("Focus", "focus", [[0, "All eligible branches"], ...data.sites.map((s) => [s.id, s.name])], focus) : ""}</div>
 ${alerts.length ? `<p class="biNote">${alerts.join(" ")}</p>` : ""}${body}
 <details class="biCard"><summary>Definitions and sources</summary><p>Inbound uses net ticket weight on the recorded receipt date. Processed weight uses the batch sorting date. Recovery is paper, plastic, organic and metal divided by total sorted input across the selection. Baling adds no mass. This measures sorting yield, not verified downstream recycling. Dispatch uses shipped weight. Sorting and shipment timestamps use Bucharest time.</p>
 <p>Operating result follows Finance. Sales and collection invoices include signed adjustments by issue date, less vendor bills, recorded fuel, completed maintenance and posted payroll including employer contributions. Check fleet costs for duplicate bills. Inventory adjustments, closing entries and intercompany eliminations are excluded. Margin divides operating result by positive revenue. Cost per tonne divides period costs by processed tonnes.</p>
 <p>Period cash activity covers customer and vendor settlements with reversals. Open invoices are reconstructed through the end date. Percentage point changes apply to rates. Other changes use positive prior values. Zero means no recorded amount. A dash means a rate is unavailable. Figures through today may be partial. Apply refreshes the snapshot.</p></details></div>`;
    if (view === 5 && sites.length === 1) records(sites[0]);
  }
  async function records(site) {
    const el = $("biRecords");
    const params = new URLSearchParams({
      reports: true,
      branch: site.id,
      source,
      offset,
      start: data.start,
      end: data.end,
    });
    try {
      const res = await fetch("/api?" + params, { cache: "no-store" });
      const body = await res.text();
      if (!el.isConnected) return;
      if (res.status === 401) return loginScreen(body);
      if (!res.ok) throw Error(body);
      const result = JSON.parse(body),
        rows = result.slice(0, 40);
      exportRows = [
        ["Source page", 1 + offset / 40, source],
        ["Day", "Type", "Reference", "Measure", "Quantity", "Unit"],
        ...rows.map((r) => [
          r.day,
          r.kind,
          r.reference,
          names[r.measure],
          raw(r.measure, r.quantity),
          unit(r.measure),
        ]),
      ];
      el.innerHTML = card(
        "Source records",
        `<div class="biRow">${select(
          "Record type",
          "source",
          [
            "All",
            "Receipt",
            "Sorting",
            "Dispatch",
            "Invoice",
            "Adjustment",
            "Settlement",
            "Fleet",
            "Payroll",
          ].map((k) => [k, k]),
          source,
        )}</div>` +
          finTable(
            ["Day", "Type", "Reference", "Measure", "Value"],
            rows.map((r) => [
              esc(r.day),
              esc(r.kind),
              esc(r.reference),
              names[r.measure],
              val(r.measure, r.quantity),
            ]),
          ) +
          `<div class="biRow">${offset ? btn("Previous", `set('offset',${offset - 40})`) : ""}Page ${offset / 40 + 1} ${result.length > 40 ? btn("Next", `set('offset',${offset + 40})`) : ""}</div>`,
        "Live references for the selected period. Sorting includes both input and output measures. CSV and print cover this page.",
      );
    } catch (e) {
      if (el.isConnected) el.textContent = e.message;
    }
  }
  function csv() {
    if (!exportRows) return notice("Select a branch and wait for its records");
    saveCSV(
      [
        [
          "Greenpack",
          tabs[view],
          data.start,
          data.end,
          "Prior",
          data.prior,
          shift(data.start, -1),
        ],
        ["Generated", data.generated],
        [
          "Branches",
          ...data.sites
            .filter((s) => !focus || s.id === focus)
            .map((s) => s.name),
        ],
        [],
        ...exportRows,
      ],
      tabs[view] + "-" + data.end,
    );
  }
  return {
    total,
    grouped,
    allowed,
    reset,
    open,
    load,
    apply,
    preset,
    set,
    csv,
    print: () => window.print(),
    all: () => load(data.start, data.end, true),
    inspect: (id, tab = 0) => {
      focus = id;
      set("view", tab);
    },
  };
})();
