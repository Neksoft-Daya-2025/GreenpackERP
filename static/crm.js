const crm = (() => {
  let tab = 0,
    focus = 0;
  function reset() {
    tab = 0;
    focus = 0;
  }
  const state = () => session.crm;
  const button = (s, fn, cls = "link") => actionButton(s, "crm." + fn, cls);
  const act = (s, k, p = 0, id = 0, cls) =>
    button(s, `form('${k}',${p},${id})`, cls);
  const group = (...parts) => `<div class="biRow">${parts.join("")}</div>`;
  const client = (p) => state().clients.find((c) => c.party === p);
  const cname = (p) => esc(client(p).name);
  const contract = (id) => state().contracts.find((c) => c.id === id);
  const when = (s) => esc(s.slice(0, 16).replace("T", " "));
  const filter = (rows) => rows.filter((r) => !focus || focus === r.party);
  const table = (columns, rows) =>
    `<section class="biCard">${finTable(columns, rows)}</section>`;
  const full = (s) => `<div class="crmText">${esc(s)}</div>`;
  const card = (name, n, index) =>
    button(
      `<span>${name}</span><strong>${n}</strong>`,
      `go(${index})`,
      tab === index ? "chosen" : "",
    );
  function go(i, p = focus) {
    tab = i;
    focus = p;
    render();
  }
  function render() {
    const c = state(),
      m = c.manage,
      f = c.finance;
    if (!f) tab = 2;
    const accounts = filter(c.clients),
      contracts = filter(c.contracts),
      req = filter(c.requests),
      tickets = filter(c.cases),
      pay = filter(c.transfers);
    const directory = f
      ? books().parties.filter(
          (t) => t.type !== "Vendor" && (!focus || t.id === focus),
        )
      : [];
    const balances = new Map();
    if (f)
      for (const d of books().docs.filter(trade))
        balances.set(d.party, (balances.get(d.party) || 0) + dueNow(d));
    let body = "";
    if (tab === 0)
      body =
        group(
          m
            ? actionButton("New customer", "partyForm()", "border") +
                act("Enable portal", "enrol", 0, 0, "primary")
            : "",
          !books().profile && m
            ? actionButton("Set up Finance", "partyForm(0,true)", "border")
            : "",
        ) +
        '<label>Find customer<input type="search" placeholder="Name, tax number or contact" oninput="crm.find(this.value)"></label>' +
        table(
          ["Customer", "Contact", "Portal", "Outstanding", "Actions"],
          directory.map((t) => {
            const r = client(t.id);
            return [
              (r ? button(cname(r.party), `go(1,${r.party})`) : esc(t.name)) +
                "<br>" +
                esc(t.cui || t.state),
              r
                ? esc(r.contact) + " · " + esc(r.phone) + "<br>" + esc(r.email)
                : "—",
              !r
                ? "No access"
                : r.enabled
                  ? r.temporary
                    ? "Activation pending"
                    : "Active"
                  : "Disabled",
              formatRon(balances.get(t.id) || 0),
              (r
                ? act("Manage", "profile", r.party) +
                  act("Staff note", "note", r.party)
                : (m ? act("Enable portal", "enrol", t.id) : "") +
                  actionButton("Edit", `partyForm(${t.id})`)) +
                actionButton("Statement", `statement(${t.id})`),
            ];
          }),
        ) +
        "<p>Create or select a customer in Finance, then enable their account. Access includes all posted sales and collection invoices for that party.</p>";
    if (tab === 1)
      body =
        (m
          ? group(act("Offer contract", "contract", focus, 0, "primary"))
          : "") +
        table(
          [
            "Contract",
            "Customer",
            "Service",
            "Dates",
            "Rate / t",
            "Status",
            "",
          ],
          contracts.map((k) => [
            esc(k.reference),
            cname(k.party),
            esc(k.material) + "<br>" + esc(k.site),
            k.starts + " – " + k.ends,
            k.rate + " " + c.currency,
            k.ended
              ? "Ended"
              : k.ends < c.today
                ? "Expired"
                : !k.accepted
                  ? "Awaiting acceptance"
                  : k.starts > c.today
                    ? "Upcoming"
                    : "Active",
            act("View", "terms", k.party, k.id),
          ]),
        );
    if (tab === 2)
      body = table(
        [
          "Request",
          "Customer",
          "Pickup · Bucharest",
          "Service",
          "Progress",
          "Actions",
        ],
        req.map((r) => {
          const k = contract(r.contract);
          return [
            "#" + r.id + " · " + esc(k.reference),
            cname(r.party),
            when(r.requested) + "<br>" + esc(k.site),
            esc(k.material) + " · " + r.kg + " kg",
            r.load_id ? "GP-" + r.load_id + " · " + steps[r.stage] : r.status,
            act("Details", "request", r.party, r.id) +
              (r.status === "Pending" && c.dispatch
                ? act("Assign truck", "accept", r.party, r.id) +
                  act("Decline", "decline", r.party, r.id)
                : "") +
              (f && r.stage >= 6 ? collectionAction(r.load_id) : ""),
          ];
        }),
      );
    if (tab === 3)
      body = table(
        ["Customer", "Invoice", "Transfer", "Reported amount", "Review"],
        pay.map((r) => [
          cname(r.party),
          esc(r.number),
          esc(r.reference) + " · " + r.day,
          formatRon(r.amount),
          r.reversed
            ? "Reversed"
            : r.payment
              ? "Matched #" + r.payment
              : r.declined
                ? "Rejected · " + esc(r.declined)
                : act("Match credit", "verify", r.party, r.id) +
                  act("Reject", "reject", r.party, r.id),
        ]),
      );
    if (tab === 4)
      body = table(
        ["Complaint", "Customer", "Subject", "Source", "Follow-up", "Status", ""],
        tickets.map((t) => [
          "#" + t.id,
          cname(t.party),
          esc(t.subject),
          esc(t.source || "Portal"),
          esc(t.follow_up || "—"),
          t.status,
          act("Conversation", "reply", t.party, t.id),
        ]),
      );
    if (tab === 5)
      body = table(
        ["Date · UTC", "Customer", "Author", "Activity"],
        filter(c.history).map((h) => [
          when(new Date(h.created).toISOString()),
          cname(h.party),
          esc(h.author),
          full(h.details),
        ]),
      );
    $("main").innerHTML =
      `<div class="bi crm"><div class="heading"><div><h1>Customer relationships</h1><p>Contracts, service requests and account support</p></div><div class="biRow"><a class="link" href="/portal" target="_blank" rel="noopener">Customer portal ↗</a>${button("Refresh", "refresh()", "border")}</div></div>
 <div class="biRow"><label>Customer <select aria-label="CRM customer" onchange="crm.go(${tab},+this.value)">${opt(0, "All customers", !focus) + c.clients.map((a) => opt(a.party, a.name, focus === a.party)).join("")}</select></label></div>
 ${
   f
     ? `<div class="biKpi">${card("Portal accounts", accounts.length, 0) + card("Pending pickups", req.filter((r) => r.status === "Pending").length, 2) + card("Transfers to review", pay.filter((r) => !r.payment && !r.declined).length, 3) + card("Active complaints", tickets.filter((t) => ["Open", "Investigating"].includes(t.status)).length, 4)}</div>
 <div class="biTabs">${["Customers", "Contracts", "Collections", "Payments", "Complaints", "History"].map((s, i) => button(s, "go(" + i + ")", tab === i ? "chosen" : "")).join("")}</div>`
     : "<h2>Collection requests</h2>"
 }
 ${tab === 4 && session.costings ? act("Record complaint", "intake", focus, 0, "primary") : ""}${body}</div>`;
  }
  function form(k, p, id) {
    const c = state(),
      a = client(p);
    const submit = (title, body, caption, transform = (x) => x) =>
      show(title, body, caption, (v) => ({
        action: "crm_" + k,
        party: p,
        id,
        ...transform(v),
      }));
    const pwd =
      '<label>Temporary password<input type="password" name="password" required minlength="12" maxlength="256" autocomplete="new-password"></label><p>Send privately after verifying identity. The customer must change this password at first login.</p>';
    const contact =
      field("contact", "Contact", "text", esc(a?.contact || "")) +
      field("phone", "Phone", "tel", esc(a?.phone || ""));
    const email = field("email", "Portal email", "email", esc(a?.email || ""));
    const long = (label) =>
      `<label>${label}<textarea required name="body" rows="4" maxlength="2000"></textarea></label>`;
    if (k === "intake") {
      if (!c.clients.length) return show("Record complaint", "<p>Enable a customer account in CRM first.</p>");
      const bales=(session.data.processing?.units || []).filter(u=>!u.batch);
      return submit("Record customer complaint",
        choose("party","Customer",c.clients.map(x=>opt(x.party,x.name,x.party===p)).join("")) +
        choose("source","Received via",["Email","Phone","Written"].map(x=>opt(x,x)).join("")) +
        field("subject","Subject") + field("reference","Contact / source reference") +
        choose("unit","Related bale (optional)",opt(0,"Unknown") + bales.map(u=>opt(u.id,"BL-"+u.id+" · "+u.grade)).join("")) +
        field("follow_up","Follow-up date","date",dateKey()) + long("Complaint details"),
        "Record complaint", v=>({...v,party:+v.party,unit:+v.unit || null}));
    }
    if (k === "enrol") {
      const eligible = books().parties.filter(
        (r) => r.type !== "Vendor" && !client(r.id),
      );
      if (!eligible.length || !books().profile)
        return show(
          "Enable portal",
          "<p>Set up the branch profile and create a customer in Finance first.</p>",
        );
      return submit(
        "Enable portal",
        choose(
          "party",
          "Verified customer",
          eligible
            .map((r) => opt(r.id, r.name + " · " + r.cui, r.id === p))
            .join(""),
        ) +
          contact +
          email +
          pwd +
          '<label class="checkstock"><input type="checkbox" required>I verified the recipient and all invoices on this account.</label>',
        "Enable access",
        (v) => ({ ...v, party: +v.party }),
      );
    }
    if (k === "profile")
      return c.manage
        ? submit(
            cname(p),
            contact +
              group(
                act("Reset access", "reset", p),
                a.enabled ? act("Disable", "disable", p) : "",
                actionButton("Legal details", `partyForm(${p})`),
              ),
            "Update contact",
          )
        : show(cname(p), full(a.contact + " · " + a.phone + " · " + a.email));
    if (k === "reset")
      return submit(
        "Reset portal access",
        email + pwd,
        "Revoke sessions and enable access",
      );
    if (k === "disable")
      return submit(
        "Disable portal",
        full(a.name + " · All portal sessions will end."),
        "Disable access",
      );
    if (k === "note")
      return submit("Staff note", long("Private CRM note"), "Add note");
    if (k === "contract") {
      if (!c.clients.length)
        return show("Offer contract", "<p>Enable a customer first.</p>");
      return submit(
        "Offer contract",
        choose(
          "party",
          "Customer",
          c.clients.map((r) => opt(r.party, r.name, p === r.party)).join(""),
        ) +
          field("reference", "Contract reference") +
          `<div class="outgrid">${field("starts", "Start", "date", c.today) + field("ends", "End", "date")}</div>` +
          field("site", "Collection address") +
          field("material", "Waste stream and code") +
          field("rate", c.currency + " per tonne before tax", "number") +
          long("Terms visible to customer"),
        "Send to portal",
        (v) => ({ ...v, party: +v.party, terms: v.body }),
      );
    }
    if (k === "terms") {
      const t = contract(id);
      return show(
        esc(t.reference),
        full(t.terms) +
          (t.accepted
            ? full("Accepted " + new Date(t.accepted).toLocaleString())
            : "") +
          (t.ended
            ? full("Ended · " + t.ended)
            : c.manage
              ? act("End contract", "end", p, id)
              : ""),
      );
    }
    if (["end", "decline", "reject"].includes(k))
      return submit(
        k === "end"
          ? "End contract and decline pending requests"
          : "Record decision",
        field("reason", "Reason visible to customer"),
        "Confirm",
      );
    if (k === "request" || k === "accept") {
      const r = c.requests.find((r) => r.id === id);
      const summary = full(
        a.name +
          " · " +
          when(r.requested) +
          " · " +
          r.kg +
          " kg\n" +
          r.note +
          (r.reply ? "\n" + r.reply : ""),
      );
      if (k === "request") return show("Request #" + id, summary);
      const trucks = fleet.filter((t) => t.capacity >= r.kg && !assigned(t));
      if (!trucks.length)
        return show(
          "Assign truck",
          summary + "<p>No free truck has enough capacity.</p>",
        );
      return submit(
        "Confirm collection",
        summary +
          choose(
            "plate",
            "Available truck",
            trucks
              .map((t) => opt(t.plate, t.plate + " · " + t.capacity + " kg"))
              .join(""),
          ),
        "Create booking",
      );
    }
    if (k === "verify") {
      const t = c.transfers.find((r) => r.id === id),
        available = books().bank.filter(
          (r) =>
            !r.payment &&
            r.amount === t.amount &&
            r.day >= t.day &&
            r.day <= c.today,
        );
      if (!available.length)
        return show(
          "No matching credit",
          "<p>Import the bank statement in Finance and verify the transaction.</p>",
        );
      return submit(
        "Verify bank credit",
        full(
          a.name +
            " · " +
            t.number +
            " · " +
            formatRon(t.amount) +
            " · " +
            t.reference,
        ) +
          choose(
            "bank",
            "Statement credit",
            available
              .map((l) =>
                opt(l.id, l.day + " · " + l.reference + " · " + l.account),
              )
              .join(""),
          ) +
          '<label class="checkstock"><input type="checkbox" required>I verified the payer and confirmed this payment has not already been posted.</label>',
        "Post and reconcile",
        (v) => ({ bank: +v.bank }),
      );
    }
    if (k === "reply") {
      const t = c.cases.find((t) => t.id === id),
        thread = t.messages
          .map((m) =>
            full(
              (m.staff ? "Staff" : "Customer") +
                " · " +
                m.status +
                " · " +
                new Date(m.at).toLocaleString() +
                "\n" +
                m.text,
            ),
          )
          .join("");
      if (t.status === "Closed") return show(esc(t.subject), thread);
      return submit(
        esc(t.subject),
        `<p>Source · ${esc(t.source || "Portal")} · ${esc(t.reference || "")}</p>` +
          (t.unit ? actionButton("View BL-"+t.unit, "unitDetail("+t.unit+")", "border") : "") +
          thread +
          choose(
            "status",
            "Status",
            opt("Investigating", "Investigating") + opt("Resolved", "Resolved"),
          ) +
          field("follow_up","Follow-up date","date",esc(t.follow_up || dateKey())) +
          long("Reply to customer"),
        "Send reply",
      );
    }
  }
  return {
    find: (value) =>
      document
        .querySelectorAll(".crm tbody tr")
        .forEach(
          (tr) =>
            (tr.hidden = !tr.textContent
              .toLowerCase()
              .includes(value.trim().toLowerCase())),
        ),
    reset,
    render,
    form,
    go,
    refresh: () => sync().catch((e) => notice(e.message)),
  };
})();
