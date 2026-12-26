const personnel = () => session.hr;
let hrTab = 0,
  hrMonth = "",
  hrPerson = 0;
function resetHR() {
  hrTab = 0;
  hrMonth = "";
  hrPerson = 0;
}
const staffBy = (id) => personnel().people.find((p) => p.id === id);
const hrLast = () =>
  new Date(Date.UTC(+hrMonth.slice(0, 4), +hrMonth.slice(5), 0))
    .toISOString()
    .slice(0, 10);
const hrFirst = () => hrMonth + "-01";
const periodStaff = () =>
  personnel().people.filter(
    (p) => p.hired <= hrLast() && (!p.last_day || p.last_day >= hrFirst()),
  );
const hrTerms = (id, d = hrLast()) =>
  personnel().terms.find((t) => t.employee === id && t.effective <= d);
const hrCash = (n) =>
  (n / 100).toLocaleString("ro-RO", { style: "currency", currency: "RON" });
const hrHours = (m) => +(m / 60).toFixed(2) + " h";
const hrName = (id) =>
  actionButton(esc(staffBy(id).name), "personCard(" + id + ")");
const hrTabs = [
  "Overview",
  "Employees",
  "Shifts",
  "Attendance",
  "Leave",
  "Payroll",
  "Labour checks",
  "History",
];
const hrPick = () =>
  choose(
    "employee",
    "Employee",
    personnel()
      .people.map((p) =>
        opt(p.id, p.name + " · " + p.staff_no, p.id === hrPerson),
      )
      .join(""),
  );
const hrCheck = (name, text, required = false) =>
  `<label class="checkstock"><input type="checkbox" name="${name}" ${required ? "required" : ""}> ${text}</label>`;
const hrAmt = (key, label, value = 0) =>
  `<label>${label}<input name="${key}" required type="number" step=".01" min="0" max="100000000" value="${value}"></label>`;
const hrFiltered = (r) => !hrPerson || r.employee === hrPerson;
const hrEntries = (kind) =>
  personnel().time.filter(
    (t) => t.kind === kind && t.starts.startsWith(hrMonth) && hrFiltered(t),
  );
const hrRun = () => personnel().runs.find((r) => r.period === hrFirst());
const hrWindow = (d) => d >= hrFirst() && d <= hrLast();
const hrPeriodLeave = () =>
  personnel().leave.filter(
    (l) => l.starts <= hrLast() && l.ends >= hrFirst() && hrFiltered(l),
  );
function hrOpen(i) {
  hrTab = i;
  modal.close();
  render();
}
function hrHome() {
  const h = personnel();
  hrMonth ||= h.today.slice(0, 7);
  const acts = [
    ["New employee", "personForm()"],
    ["New employee", "personForm()"],
    ["Plan shifts", "hrClock(false)"],
    ["Record time", "hrClock(true)"],
    ["Request leave", "leaveRequest()"],
    !hrRun() && periodStaff().length ? ["Prepare payroll", "payForm()"] : null,
  ];
  const act = acts[hrTab];
  return `<div class="heading hrheading"><div><h1>HR & payroll</h1><p>${esc(session.active.name)} · Romania · RON</p></div>
 <div class="controls"><button class="border" onclick="badgeConnection()">Badge connection</button><button class="border" onclick="presenceCSV()">Export badge presence</button><input aria-label="Payroll month" type="month" value="${hrMonth}" min="2020-01" max="2035-12" onchange="if(this.value){hrMonth=this.value;render()}">${h.edit && act ? actionButton(icon("plus") + act[0], act[1], "primary") : ""}</div></div>
 <div class="fleetnav envnav">${hrTabs.map((s, i) => actionButton(s, "hrOpen(" + i + ")", hrTab === i ? "on" : "")).join("")}</div>
 ${[2, 3, 4].includes(hrTab) ? `<div class="hrfilter"><select aria-label="Filter employees" onchange="hrPerson=+this.value;render()">${opt(0, "All employees") + h.people.map((p) => opt(p.id, p.name + " · " + p.staff_no, p.id === hrPerson)).join("")}</select><span>${hrRun() ? eStatus(hrRun().status + " · locked", true) : "Europe/Bucharest"}</span></div>` : ""}
 ${[hrOverview, staffList, () => hrTimes(false), () => hrTimes(true), leaveList, payList, labourPage, hrHistory][hrTab]()}`;
}
function hrOverview() {
  const h = personnel(),
    r = hrRun(),
    people = periodStaff(),
    times = h.time.filter((t) => t.starts.startsWith(hrMonth)),
    pending = h.leave.filter((l) => l.status === "Pending");
  const byDept = [...new Set(people.map((p) => p.department))].map((dept) => {
    const members = people.filter((p) => p.department === dept),
      rows = times.filter((t) => members.some((p) => p.id === t.employee));
    const duration = (kind) =>
      sum(
        rows.filter((t) => t.kind === kind),
        (t) => t.minutes,
      );
    return [
      esc(dept),
      members.length,
      hrHours(duration("Plan")),
      hrHours(duration("Actual")),
    ];
  });
  const checks = hrWarnings();
  return (
    stats([
      ["Employed this month", people.length, "users"],
      [
        "Hours recorded",
        hrHours(
          sum(
            times.filter((t) => t.kind === "Actual"),
            (t) => t.minutes,
          ),
        ),
        "calendar-days",
      ],
      ["Leave requests", pending.length, "clipboard-list"],
      ["Net payroll", r ? hrCash(r.net) : "—", "wallet"],
    ]) +
    (!h.people.length
      ? `<section class="finintro"><div><h2>Start your employee register</h2><p>Enter the signed contract, gross monthly salary and safety review dates. Keep medical details and identity documents outside Greenpack.</p></div></section>`
      : "") +
    envCard(
      "Workforce by department",
      finTable(
        ["Department", "Employees", "Planned", "Worked"],
        byDept,
        "No contracts in this month",
      ),
      envBtn(r ? "Payroll · " + r.status : "Open payroll", "hrOpen(5)"),
    ) +
    envCard(
      "Review queue",
      finTable(
        ["Employee", "Check", "Date"],
        [
          ...pending.map((l) => [
            hrName(l.employee),
            actionButton(
              "Leave request",
              "hrMonth='" + l.starts.slice(0, 7) + "';hrPerson=0;hrOpen(4)",
            ),
            l.starts,
          ]),
          ...checks.slice(0, 8).map((c) => [hrName(c[0]), esc(c[1]), c[2]]),
        ],
        "No open items detected",
      ),
      envBtn("Labour checks · " + checks.length, "hrOpen(6)"),
    )
  );
}
function staffList() {
  return envCard(
    "Employee register",
    finTable(
      ["ID", "Name", "Department", "Position", "Start", "Last day", "Status"],
      personnel().people.map((p) => [
        esc(p.staff_no),
        hrName(p.id),
        esc(p.department),
        esc(p.job),
        p.hired,
        p.last_day || "—",
        p.last_day && p.last_day < personnel().today
          ? "Ended"
          : p.hired > personnel().today
            ? "Upcoming"
            : eStatus("Employed"),
      ]),
    ),
  );
}
function personForm(id = 0) {
  const p = staffBy(id) || {},
    f = (k, l, t = "text") => field(k, l, t, esc(p[k] || ""));
  show(
    id ? "Update personnel file" : "New employee",
    `<div class="envform">${!id ? field("staff", "Employee number") : ""}${f("name", "Full name") + f("department", "Department / cost centre") + f("job", "Position")}
 ${!id ? field("cor", "COR occupation code · 6 digits") + field("contract", "Employment contract number") + `<div class="outgrid">${field("hired", "First day", "date", personnel().today)}<label>Last day if fixed term<input type="date" name="end"></label></div>` + field("annual", "Annual leave days", "number", 20, 20) + field("hours", "Contracted hours / day", "number", 8) + cash("salary", "Monthly gross (RON)") : ""}
 <label>REGES-ONLINE transmission reference<input name="reges" maxlength="120" value="${esc(p.reges || "")}" ${id ? "required" : ""}></label>
 ${f("medical", "Occupational fitness review due", "date") + f("safety", "SSM training review due", "date")}</div><p>Use references only. Do not include a diagnosis, CNP or bank details.</p>`,
    id ? "Update file" : "Register employee",
    (v) => ({
      ...v,
      employee: id || null,
      action: id ? "hr_profile" : "hr_hire",
      salary: id ? undefined : toBani(v.salary),
    }),
  );
}
function personCard(id) {
  const h = personnel(),
    p = staffBy(id);
  show(
    esc(p.name),
    pairs([
      ["Employee", p.staff_no],
      ["Department", p.department],
      ["Role", p.job + " · COR " + p.cor],
      ["Contract", p.contract],
      ["Period", p.hired + " – " + (p.last_day || "Open")],
      ["Annual leave", p.annual + " working days"],
      ["REGES", p.reges || "Unconfirmed"],
      ["Medical review", p.medical],
      ["SSM review", p.safety],
    ]) +
      finTable(
        ["Effective", "Hours/day", "Monthly gross", "Reference"],
        h.terms
          .filter((t) => t.employee === id)
          .map((t) => [
            t.effective,
            t.hours,
            hrCash(t.salary),
            esc(t.reference),
          ]),
      ) +
      (h.edit
        ? `<div class="controls finquick">${envBtn("Edit file", "personForm(" + id + ")") + envBtn("Amend terms", "termForm(" + id + ")") + envBtn("End contract", "endContract(" + id + ")")}</div>`
        : ""),
  );
}
function termForm(id) {
  show(
    "New contract terms",
    field("effective", "First day of month", "date") +
      field("hours", "Hours per day", "number", 8) +
      cash("salary", "Monthly gross (RON)") +
      field("reference", "Signed amendment reference"),
    "Save terms",
    (v) => ({
      ...v,
      employee: id,
      action: "hr_terms",
      salary: toBani(v.salary),
    }),
  );
}
function endContract(id) {
  show(
    "End contract",
    field("end", "Last employed day", "date") +
      field("reference", "Termination document reference") +
      "<p>Remove later shifts and resolve future leave before ending the contract. Complete REGES formalities separately.</p>",
    "Record end",
    (v) => ({ ...v, employee: id, action: "hr_end" }),
  );
}
function hrClock(actual) {
  if (!personnel().people.length)
    return show("Register an employee first", envBtn("Employees", "hrOpen(1)"));
  const d = hrWindow(personnel().today) ? personnel().today : hrFirst();
  show(
    actual ? "Record verified attendance" : "Plan shifts",
    hrPick() +
      `<div class="outgrid">${field("start", "From date", "date", d) + field("end", "Through date", "date", d) + field("from", "Start", "time", "08:00") + field("to", "Finish", "time", "16:30")}</div>` +
      field("pause", "Unpaid break · minutes", "number", 30, 0) +
      choose(
        "repeat",
        "Days",
        opt("all", "Every selected date") +
          opt("work", "Weekdays except public holidays"),
      ) +
      field(
        "note",
        actual ? "Time record reference" : "Shift name / location",
      ) +
      `<p>An earlier finish means the following day. Split actual time at month boundaries. Repeated entries use the same times and break.</p>` +
      (actual
        ? hrCheck(
            "verified",
            "I checked every recorded day against actual attendance",
            true,
          )
        : ""),
    actual ? "Save attendance" : "Plan shifts",
    (v) => ({
      ...v,
      employee: +v.employee,
      action: "hr_time",
      kind: actual ? "Actual" : "Plan",
      weekdays: v.repeat === "work",
    }),
  );
}
function hrTimes(actual) {
  const kind = actual ? "Actual" : "Plan",
    rows = hrEntries(kind);
  return envCard(
    (actual ? "Attendance" : "Shift plan") +
      " · " +
      hrHours(sum(rows, (t) => t.minutes)),
    finTable(
      [
        "Date",
        "Employee",
        "Start",
        "Finish",
        "Break",
        "Hours",
        "Night est.",
        "Reference",
        "",
      ],
      rows.map((t) => [
        t.starts.slice(0, 10),
        hrName(t.employee),
        t.starts.slice(11, 16),
        t.ends.slice(11, 16) +
          (t.ends.slice(0, 10) !== t.starts.slice(0, 10) ? " +1" : ""),
        t.pause + " min",
        hrHours(t.minutes),
        hrHours(t.night),
        esc(t.note),
        personnel().edit && !hrRun()
          ? actionButton("Void", "voidTime(" + t.id + ")")
          : "",
      ]),
    ),
    envBtn("CSV", "timeCSV(" + actual + ")"),
  );
}
function timeCSV(actual) {
  const kind = actual ? "Actual" : "Plan";
  saveCSV(
    [
      [
        "Staff",
        "Name",
        "Start",
        "Finish",
        "Break min",
        "Worked min",
        "Night estimate min",
        "Reference",
      ],
      ...hrEntries(kind).map((t) => [
        staffBy(t.employee).staff_no,
        staffBy(t.employee).name,
        t.starts,
        t.ends,
        t.pause,
        t.minutes,
        t.night,
        t.note,
      ]),
    ],
    kind + "-" + hrMonth,
  );
}
function voidTime(id) {
  show("Void entry", field("reason", "Reason for correction"), "Void", (v) => ({
    ...v,
    id,
    action: "hr_cancel",
  }));
}
function leaveRequest() {
  if (!personnel().people.length) return hrOpen(1);
  show(
    "Request leave",
    hrPick() +
      choose(
        "kind",
        "Leave category",
        ["Annual", "Unpaid", "Medical", "Compensatory", "Other paid"]
          .map((s) => opt(s, s))
          .join(""),
      ) +
      field("start", "First day", "date") +
      field("end", "Last day", "date") +
      field("reference", "Request reference") +
      "<p>Whole working days, Monday to Friday excluding Romanian public holidays. Split requests at year end. Remove overlapping planned shifts first.</p>",
    "Submit request",
    (v) => ({ ...v, employee: +v.employee, action: "hr_leave" }),
  );
}
function decideLeave(id, status) {
  show(
    status + " · leave",
    field("reference", "Decision reference"),
    "Record decision",
    (v) => ({ ...v, id, status, action: "hr_decide" }),
  );
}
function allowanceForm(id) {
  const year = +hrMonth.slice(0, 4),
    a = personnel().allowances.find(
      (x) => x.employee === id && x.year === year,
    );
  show(
    "Annual entitlement · " + year,
    field(
      "granted",
      "Verified days for this year",
      "number",
      a?.granted ?? staffBy(id).annual,
      0,
    ) +
      field("carry", "Eligible carried days", "number", a?.carry || 0, 0) +
      field("reference", "Supporting calculation reference") +
      "<p>Review proration and expiry before updating the available balance.</p>",
    "Save allowance",
    (v) => ({ ...v, action: "hr_allowance", employee: id, year }),
  );
}
function leaveList() {
  const h = personnel(),
    year = hrMonth.slice(0, 4);
  return (
    envCard(
      "Leave requests",
      finTable(
        [
          "Employee",
          "Category",
          "Dates",
          "Days",
          "Reference",
          "Status",
          "Decision",
        ],
        hrPeriodLeave().map((l) => [
          hrName(l.employee),
          l.kind,
          l.starts + " – " + l.ends,
          l.days,
          esc(l.reference),
          eStatus(l.status, l.status === "Pending"),
          (h.edit && !hrRun()
            ? (l.status === "Pending"
                ? ["Approved", "Declined"]
                : l.status === "Approved"
                  ? ["Cancelled"]
                  : []
              )
                .map((s) =>
                  actionButton(
                    {
                      Approved: "Approve",
                      Declined: "Decline",
                      Cancelled: "Cancel",
                    }[s],
                    "decideLeave(" + l.id + ",'" + s + "')",
                  ),
                )
                .join(" ")
            : "") + esc(l.decision || ""),
        ]),
      ),
    ) +
    envCard(
      "Annual balances · " + year,
      `<p>Defaults to the full contractual allowance. Set verified days and carryover for partial years and prior balances.</p>` +
        finTable(
          [
            "Employee",
            "Allowance",
            "Carried",
            "Approved",
            "Pending",
            "Available",
            "",
          ],
          periodStaff()
            .filter((p) => hrFiltered({ employee: p.id }))
            .map((p) => {
              const a = h.allowances.find(
                  (x) => x.employee === p.id && x.year === +year,
                ),
                granted = a?.granted ?? p.annual,
                carry = a?.carry || 0;
              const n = (s) =>
                sum(
                  h.leave.filter(
                    (l) =>
                      l.employee === p.id &&
                      l.kind === "Annual" &&
                      l.starts.startsWith(year) &&
                      l.status === s,
                  ),
                  (l) => l.days,
                );
              return [
                hrName(p.id),
                granted,
                carry,
                n("Approved"),
                n("Pending"),
                granted + carry - n("Approved") - n("Pending"),
                h.edit
                  ? actionButton("Set days", "allowanceForm(" + p.id + ")")
                  : "",
              ];
            }),
        ),
    )
  );
}
function hrWarnings() {
  const h = personnel(),
    alerts = [],
    period = hrFirst(),
    year = +hrMonth.slice(0, 4);
  for (const p of periodStaff()) {
    const flag = (label, date) => alerts.push([p.id, label, date]);
    if (!p.reges) flag("REGES transmission unconfirmed", eDate(p.hired, -1));
    for (const [label, d] of [
      ["Medical fitness", p.medical],
      ["SSM training", p.safety],
      ["Contract end", p.last_day],
    ])
      if (d && eDiff(d, h.today) <= 30) flag(label + " · review", d);
    const t = hrTerms(p.id),
      min = hrMonth < "2026-07" ? 405000 : 432500;
    if (year !== 2026) flag("Tax year needs external calculation", period);
    else if (t.salary * 8 < min * t.hours)
      flag("Below standard minimum for contracted hours", t.effective);
    else if (t.salary * 8 === min * t.hours && eDiff(period, p.hired) >= 730)
      flag("Review duration at minimum salary", p.hired);
    const records = h.time
      .filter((r) => r.employee === p.id)
      .sort((a, b) => a.starts.localeCompare(b.starts));
    for (const kind of ["Plan", "Actual"]) {
      const shifts = records.filter((t) => t.kind === kind),
        weeks = new Map(),
        daily = new Map();
      for (const [i, r] of shifts.entries()) {
        const day = r.starts.slice(0, 10),
          prev = shifts[i - 1],
          monday = eDate(day, -((new Date(day).getUTCDay() + 6) % 7));
        if (monday > hrLast() || eDate(monday, 6) < period) continue;
        const dayMin = (daily.get(day) || 0) + r.minutes;
        daily.set(day, dayMin);
        if (hrWindow(day)) {
          if (prev) {
            const gap =
              (Date.parse(r.starts + "Z") - Date.parse(prev.ends + "Z")) /
              3600000;
            if (gap < (prev.minutes >= 720 ? 24 : 12))
              flag(kind + " · check rest between shifts", day);
          }
          if (dayMin > 720) flag(kind + " · over 12 hours", day);
          if (r.minutes > 360 && !r.pause)
            flag(kind + " · check break record", day);
          if (r.night) flag(kind + " · night work and compensation", day);
          if (
            h.calendar.includes(day) ||
            (h.calendar.includes(r.ends.slice(0, 10)) &&
              r.ends.slice(11, 16) !== "00:00")
          )
            flag(kind + " · holiday work and time off", day);
          if (
            kind === "Plan" &&
            day < h.today &&
            !records.some(
              (x) => x.kind === "Actual" && x.starts.startsWith(day),
            )
          )
            flag("Planned day with no clock record", day);
        }
        const week = weeks.get(monday) || [];
        week.push(r);
        weeks.set(monday, week);
      }
      for (const [day, week] of weeks) {
        const m = sum(week, (t) => t.minutes);
        if (m > t.hours * 300)
          flag(
            kind +
              " · " +
              hrHours(m) +
              " week · " +
              (m > 2880
                ? "review 48-hour average"
                : "check overtime and compensation"),
            day,
          );
        let cursor = Date.parse(day),
          rest = 0;
        for (const r of week) {
          rest = Math.max(rest, Date.parse(r.starts + "Z") - cursor);
          cursor = Date.parse(r.ends + "Z");
        }
        rest = Math.max(rest, Date.parse(eDate(day, 7)) - cursor);
        if (rest < 48 * 3600000 && week.length >= 6)
          flag(kind + " · verify 48-hour weekly rest across weeks", day);
      }
    }
  }
  return alerts;
}
function labourPage() {
  const h = personnel(),
    checks = hrWarnings();
  return (
    envCard(
      "Labour checks",
      `<p>Review prompts for the selected month. Weekly totals use the shift start date. Check applicable averaging periods, shift exceptions, breaks, public holidays and compensatory leave with HR.</p>` +
        finTable(
          ["Employee", "Review", "Date"],
          checks.map(([id, label, d]) => [hrName(id), esc(label), d]),
          "No alerts under the configured checks",
        ),
      envBtn("CSV", "hrCheckCSV()"),
    ) +
    envCard(
      "Filing and safety calendar",
      `<p>Record the REGES-ONLINE transmission reference in the personnel file. Track training and fitness reviews without storing medical details. Employment changes must be reported externally.</p><p>Standard calendar · ${h.calendar.filter((d) => d.startsWith(hrMonth.slice(0, 4))).join(" · ")}</p><p><a href="https://reges.inspectiamuncii.ro/" target="_blank" rel="noopener">REGES-ONLINE ↗</a> · <a href="https://static.anaf.ro/static/10/Anaf/Declaratii_R/112.html" target="_blank" rel="noopener">ANAF D112 ↗</a></p>`,
    )
  );
}
function hrCheckCSV() {
  saveCSV(
    [
      ["Staff", "Review", "Date"],
      ...hrWarnings().map(([id, s, d]) => [staffBy(id).staff_no, s, d]),
    ],
    "Labour-checks-" + hrMonth,
  );
}
function hrHistory() {
  return envCard(
    "Restricted activity · latest 200",
    finTable(
      ["Recorded", "Operator", "Action", "Detail"],
      personnel().log.map((l) => [
        formatTime(l.at),
        esc(l.name),
        esc(l.action),
        esc(l.detail),
      ]),
    ),
  );
}
function payInputs(id, external) {
  const k = (key) => key + "_" + id;
  if (external)
    return `<p>Include all pay and tax adjustments. Gross less CAS, CASS and income tax must equal net. Use a reviewed computation for nonstandard cases.</p><div class="outgrid">${[
      ["gross", "Gross"],
      ["cas", "CAS"],
      ["cass", "CASS"],
      ["tax", "Income tax"],
      ["net", "Net"],
      ["employer", "Employer charges"],
    ]
      .map(([key, label]) => hrAmt(k(key), label))
      .join(
        "",
      )}</div>${field(k("review"), "Specialist calculation reference")}`;
  return `<div class="outgrid">${hrAmt(k("bonus"), "Taxable additions") + hrAmt(k("leavePay"), "Annual leave indemnity") + field(k("dependants"), "Eligible dependants", "number", 0, 0) + field(k("children"), "Eligible school children", "number", 0, 0)}</div>
 ${hrCheck(k("primary"), "Primary workplace · apply personal deduction") + hrCheck(k("young"), "Eligible for additional youth deduction") + hrCheck(k("relief"), "All minimum-wage relief conditions verified") + hrCheck(k("premium"), "Cash premiums due for all flagged hours. Time off and exceptions reviewed.")}`;
}
function payForm() {
  const people = periodStaff(),
    h = personnel();
  show(
    "Prepare payroll · " + hrMonth,
    `<div class="hrpay"><p>Enter amounts in RON. Standard calculation covers 2026 monthly contracts under normal working conditions. Review holiday, night and overtime treatment. For annual leave enter the verified indemnity, including applicable permanent supplements.</p>
 ${people
   .map((p) => {
     const t = hrTerms(p.id),
       m = sum(
         h.time.filter(
           (r) =>
             r.kind === "Actual" &&
             r.employee === p.id &&
             r.starts.startsWith(hrMonth),
         ),
         (r) => r.minutes,
       );
     const leave = h.leave
       .filter(
         (l) =>
           l.employee === p.id &&
           l.status === "Approved" &&
           l.starts <= hrLast() &&
           l.ends >= hrFirst(),
       )
       .map((l) => l.kind);
     const ext = !hrMonth.startsWith("2026") || leave.includes("Medical");
     return `<fieldset><legend>${esc(p.name)} · #${p.id}</legend><p>${hrCash(t.salary)} monthly · ${hrHours(m)} recorded · ${leave.join(", ") || "No approved leave"}</p><label>Calculation<select name="method_${p.id}" onchange="$('inputs_${p.id}').innerHTML=payInputs(${p.id},this.value==='external')">${opt("standard", "Standard 2026", !ext) + opt("external", "Reviewed external calculation", ext)}</select></label><div class="envform" id="inputs_${p.id}">${payInputs(p.id, ext)}</div></fieldset>`;
   })
   .join("")}
 ${hrCheck("reviewed", "I checked employee details, hours, leave, deductions and premiums. This draft will lock the month.", true)}</div>`,
    "Calculate draft",
    (v) => {
      const inputs = {};
      for (const p of people) {
        const get = (k) => v[k + "_" + p.id],
          external = get("method") === "external";
        const line = { external };
        if (external) {
          for (const k of ["gross", "cas", "cass", "tax", "net", "employer"])
            line[k] = toBani(get(k));
          line.review = get("review");
        } else {
          for (const k of ["bonus", "leavePay"]) line[k] = toBani(get(k));
          for (const k of ["dependants", "children"]) line[k] = get(k);
          for (const k of ["primary", "young", "relief", "premium"])
            line[k] = !!get(k);
        }
        inputs[p.id] = line;
      }
      return {
        action: "hr_prepare",
        period: hrFirst(),
        reviewed: !!v.reviewed,
        inputs,
      };
    },
  );
}
const runBy = (id) => personnel().runs.find((r) => r.id === id);
function payList() {
  const h = personnel(),
    r = hrRun();
  return (
    (r
      ? stats([
          ["Gross", hrCash(r.gross), "wallet"],
          ["Net", hrCash(r.net), "users"],
          [
            "Tax and contributions",
            hrCash(r.gross - r.net + r.employer),
            "receipt-text",
          ],
          ["Employer cost", hrCash(r.gross + r.employer), "factory"],
        ]) +
        envCard(
          "Payroll · " + hrMonth + " · " + r.status,
          `<p>${esc(r.report.firm.name)} · CUI ${esc(r.report.firm.cui)} · Select an employee for the payslip. CSV files contain confidential information.</p>` +
            finTable(
              [
                "Employee",
                "Gross",
                "CAS",
                "CASS",
                "Income tax",
                "Net",
                "Employer charges",
              ],
              r.report.lines.map((l) => [
                actionButton(
                  esc(l.employee.name),
                  "payslip(" + r.id + "," + l.employee.id + ")",
                ),
                ...[l.gross, l.cas, l.cass, l.tax, l.net, l.employer].map(
                  hrCash,
                ),
              ]),
            ) +
            (r.status === "Draft"
              ? `<div class="controls finquick">${envBtn("Void draft", "voidRun(" + r.id + ")")}${h.approve ? envBtn("Review & post", "postRun(" + r.id + ")") : ""}</div><p>Posting requires a different Payroll user or administrator and a completed month. Void a draft to correct its inputs.</p>`
              : `<p>Record externally completed full settlements and ANAF acceptance. No transfers or filings are sent by Greenpack.</p>${finTable(
                  ["Item", "Amount", "Evidence"],
                  ["Salaries", "Taxes", "D112"].map((k) => {
                    const proof = r.proofs.find((p) => p.kind === k);
                    return [
                      k,
                      k === "D112"
                        ? "—"
                        : hrCash(
                            k === "Salaries"
                              ? r.net
                              : r.gross - r.net + r.employer,
                          ),
                      proof
                        ? esc(proof.reference) + " · " + proof.day
                        : h.approve
                          ? actionButton(
                              "Record",
                              "payProof(" + r.id + ",'" + k + "')",
                            )
                          : "Pending",
                    ];
                  }),
                )}`),
          envBtn("Payroll CSV", "payCSV(" + r.id + ")") +
            envBtn("D112 worksheet", "payCSV(" + r.id + ",true)"),
        )
      : envCard(
          "Payroll · " + hrMonth,
          `<p>${periodStaff().length} employees in this period. Complete attendance and leave decisions first. A manager must configure the Romanian company profile in Finance. HR prepares the draft and a separate Payroll user or administrator posts it.</p>`,
        )) +
    envCard(
      "Payroll periods",
      finTable(
        ["Month", "Status", "People", "Net", "D112"],
        h.runs.map((r) => [
          actionButton(
            r.period.slice(0, 7),
            "hrMonth='" + r.period.slice(0, 7) + "';render()",
          ),
          eStatus(r.status, r.status === "Draft"),
          r.report.lines.length,
          hrCash(r.net),
          r.proofs.some((p) => p.kind === "D112") ? "Recorded" : "Pending",
        ]),
      ),
    )
  );
}
function voidRun(id) {
  show(
    "Void payroll draft",
    field("reason", "Reason for reopening the period"),
    "Void draft",
    (v) => ({ ...v, id, action: "hr_void" }),
  );
}
function postRun(id) {
  const r = runBy(id);
  show(
    "Post payroll · " + hrMonth,
    `<p>${r.report.lines.length} payslips · net ${hrCash(r.net)} · employer cost ${hrCash(r.gross + r.employer)}. This permanently locks the month and posts branch totals to Finance.</p>` +
      hrCheck(
        "confirmed",
        "I independently reviewed the payroll and supporting evidence",
        true,
      ),
    "Post payroll",
    (v) => ({ id, action: "hr_post", confirmed: !!v.confirmed }),
  );
}
function payProof(id, kind) {
  show(
    "Record " + kind,
    field("day", "Date", "date", personnel().today) +
      field(
        "reference",
        kind === "D112"
          ? "Accepted ANAF receipt reference"
          : "Full bank settlement reference",
      ) +
      hrCheck("proof", "Verified externally. This entry is permanent.", true),
    "Record",
    (v) => ({ ...v, id, kind, action: "hr_proof" }),
  );
}
function payslip(id, e) {
  const r = runBy(id),
    l = r.report.lines.find((x) => x.employee.id === e),
    p = l.employee,
    f = r.report.firm,
    c = l.calculation;
  show(
    "Payslip · " + esc(p.name),
    `<article class="invoice"><div class="invtitle"><div><h2>Fluturaș de salariu</h2>${esc(f.name)} · CUI ${esc(f.cui)}</div><b>${r.period.slice(0, 7)} · ${r.status === "Draft" ? "PROIECT" : "Înregistrat"}</b></div><p>${esc(p.name)} · ${esc(p.staff_no)} · CIM ${esc(p.contract)}<br>${esc(p.job)} · ${esc(p.department)}</p>
 <p>Lucrat ${hrHours(l.worked)} · Concediu de odihnă ${hrHours(l.annual)} · Medical ${hrHours(l.medical)} · Fără plată ${hrHours(l.unpaid)}</p>
 ${finTable(
   ["Element", "RON"],
   [
     ["Salariu contractual", l.terms.salary],
     ...(c
       ? [
           ["Bază realizată, inclusiv concediu", c.base],
           ["Din care indemnizație de concediu", c.indemnity],
           ["Sporuri", c.premiums],
           ["Alte venituri", l.bonus],
           ["Sumă netaxabilă", c.relief],
           ["Deducere personală", c.deduction],
         ]
       : []),
     ["Venit brut", l.gross],
     ["CAS", -l.cas],
     ["CASS", -l.cass],
     ["Impozit", -l.tax],
     ["Salariu net", l.net],
     ["Contribuții angajator", l.employer],
   ].map(([s, n]) => [s, hrCash(n)]),
 )}
 ${l.external ? "<p>Calcul extern · " + esc(l.review) + "</p>" : ""}</article>` +
      envBtn("Print / PDF", "window.print()"),
  );
}
function payCSV(id, d112 = false) {
  const r = runBy(id);
  const head = [
    "Month",
    "Company CUI",
    "Employee ID",
    "Name",
    "Contract",
    "COR",
    "Worked minutes",
    "Annual leave minutes",
    "Medical minutes",
    "Unpaid minutes",
    "Gross",
    "CAS",
    "CASS",
    "Income tax",
    "Employer",
    "Net",
    "Relief",
    "Personal deduction",
    "Calculation",
    "Status",
  ];
  const rows = r.report.lines.map((l) => [
    r.period.slice(0, 7),
    r.report.firm.cui,
    l.employee.staff_no,
    l.employee.name,
    l.employee.contract,
    l.employee.cor,
    l.worked,
    l.annual,
    l.medical,
    l.unpaid,
    ...[l.gross, l.cas, l.cass, l.tax, l.employer, l.net].map((n) => n / 100),
    l.external ? "" : l.calculation.relief / 100,
    l.external ? "" : l.calculation.deduction / 100,
    l.review || r.report.rules,
    r.status,
  ]);
  if (d112) {
    head.push("Tax and social liabilities", "Employer cost");
    rows.forEach((row, i) => {
      const l = r.report.lines[i];
      row.push(
        (l.gross - l.net + l.employer) / 100,
        (l.gross + l.employer) / 100,
      );
    });
  }
  saveCSV([head, ...rows], (d112 ? "D112-review-" : "Payroll-") + hrMonth);
}

async function presenceCSV() {
  const month=hrMonth, scope=branch;
  const end=new Date(Date.UTC(+month.slice(0,4),+month.slice(5,7),0)).toISOString().slice(0,10);
  try {
    const r=await fetch("/api?branch="+scope+"&presence=true&start="+month+"-01&end="+end,{cache:"no-store"});
    if(!r.ok) throw Error();
    const rows=await r.json();
    const safe=x=>typeof x==="string" && /^[=+@-]/.test(x) ? "'"+x : x;
    saveCSV([["Staff number","Employee","Arrival (Bucharest)","Departure (Bucharest)","Minutes","Status"],
      ...rows.map(a=>[safe(a.staff_no),safe(a.name),a.arrived,a.departed||"",a.minutes??"",a.departed ? "Closed" : "Open"])],"Presence-"+month);
  } catch {notice("Presence export unavailable");}
}

async function badgeConnection() {
  try {
    const r=await fetch("/api?branch="+branch+"&badge_status=true",{cache:"no-store"});
    if(!r.ok) throw Error();
    const d=await r.json();
    const key=Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,"0")).join("");
    show("Badge connection",`<p>Connection: ${d.enabled ? "Enabled" : "Disabled"} · Last event: ${esc(d.last_event||"None")}</p>
      <p>Copy the key to the access-control gateway before pairing. Pairing rotates the key.</p>
      <label>Gateway key<input readonly value="${key}"></label>
      <label>Action<select name="mode">${opt("pair","Pair / rotate")}${opt("disable","Disable")}</select></label>`,
      "Save connection",v=>({action:v.mode==="disable" ? "badge_disable" : "badge_pair",key}));
  } catch {notice("Badge connection status unavailable");}
}
