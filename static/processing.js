// Processing views use one branch snapshot, including the source allocation of every bale.
let stockTab = 0,
  stockQuery = "",
  materialFilter = -1,
  qualityFilter = "",
  reportFrom = "",
  reportTo = "";
const inventory = () => session.data.processing;
const editable = () => session.advance[4];
const canRelease = () =>
  ["Administrator", "Manager"].includes(session.active.role);
const kg = (n) =>
  Number(n).toLocaleString("ro-RO") + " kg";
const pct = (n, d) => (d ? ((n * 100) / d).toFixed(1) + "%" : "—");
const unitCode = (u) => (u.batch ? "LT-" : "BL-") + u.id;
function indexStock(data) {
  const p = data.processing;
  p.byUnit = new Map(p.units.map((u) => [u.id, u]));
  p.byBatch = new Map(p.batches.map((b) => [b.load_id, b]));
  p.byLoad = new Map(data.loads.map((l) => [l.id, l]));
  p.byBale = new Map();
  for (const i of p.inputs) {
    if (!p.byBale.has(i.bale)) p.byBale.set(i.bale, []);
    p.byBale.get(i.bale).push({ ...i, batch: p.byUnit.get(i.source).batch });
  }
}
const lot = (id) => inventory().byUnit.get(id);
const batch = (id) => inventory().byBatch.get(id);
const loadFor = (id) => inventory().byLoad.get(id);
const labelMat = (i) =>
  `<span class="mat"><i style="background:${colors[i]}"></i>${materials[i]}</span>`;
const traceLink = (id) => actionButton("BT-" + id, "batchDetail(" + id + ")");
const stockLink = (u) => actionButton(unitCode(u), "unitDetail(" + u.id + ")");
const shipLink = (id) => actionButton("DS-" + id, "shipmentDetail(" + id + ")");
const formatTime = (t) =>
  t
    ? new Date(t).toLocaleString("ro-RO", {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "Imported";
const pairs = (rows) =>
  `<dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join("")}</dl>`;
const composition = (u) =>
  u.batch
    ? [{ batch: u.batch, source: u.id, kg: u.kg }]
    : inventory().byBale.get(u.id);
const viaBatch = (u, id) =>
  u.batch ? u.batch === id : composition(u).some((i) => i.batch === id);
function stockReset(i = 0) {
  stockTab = i;
  stockQuery = "";
  materialFilter = -1;
  qualityFilter = "";
  reportFrom = "";
  reportTo = "";
}
function openInventory(i = 0) {
  stockReset(i);
  modal.close();
  if (page !== 5) go(5);
  else render();
}
function stats(values) {
  return `<div class="metrics stockstats">${values.map(([name, value, image], i) => `<section class="metric m${i}"><div><i>${icon(image)}</i>${name}</div><strong>${value}</strong></section>`).join("")}</div>`;
}
function sortQueue() {
  const pending = loads.filter((l) => l.stage === 4);
  return `<div class="heading"><div><h1>Sorting & recovery</h1><p>Inspect incoming material and record the weight of each output.</p></div>${actionButton("View batches " + icon("arrow-right"), "openInventory(1)", "border")}</div>
 ${stats([
   ["Waiting to sort", pending.length, "clipboard-list"],
   ["Incoming weight", kg(sum(pending, net)), "scale"],
   ["Batches sorted", inventory().batches.length, "boxes"],
   [
     "Quality hold",
     kg(
       sum(
         inventory().units.filter((u) => u.hold),
         (u) => u.remaining,
       ),
     ),
     "container",
   ],
 ])}
 <h2 class="queue-title">Weighed loads</h2>${work()}`;
}
function outputRow(m = 0) {
  const row = document.createElement("div");
  row.className = "outputrow";
  row.innerHTML = `<div class="outgrid">${choose("material", "Material", materials.map((s, i) => opt(i, s, i === m)).join(""))}
 <label>Grade / stream<input required maxlength="70" name="grade" list="grades" value="Standard"></label>
 <label>Storage bin<input required maxlength="70" name="bin" list="bins" value="${m === 4 ? "Residue bay" : "Receiving"}"></label>
 <label>Weight (kg)<input type="number" min="1" max="1000000" step="1" name="mass" required></label></div>
 <div class="stockactions"><label class="checkstock"><input type="checkbox" name="held" onchange="toggleReason(this)">Quality hold</label>
 ${actionButton("Remove", "this.closest('.outputrow').remove();balanceSort()")}</div>
 <input hidden name="reason" maxlength="120" placeholder="Why is this material on hold?" aria-label="Hold reason">`;
  $("outputs").append(row);
  balanceSort();
}
function toggleReason(input) {
  const reason = input.closest(".outputrow").querySelector("[name=reason]");
  reason.hidden = !input.checked;
  reason.required = input.checked;
}
function lists() {
  return ["grade", "bin"]
    .map(
      (k) =>
        `<datalist id="${k}s">${[...new Set(inventory().units.map((u) => u[k]))].map((x) => opt(x, x)).join("")}</datalist>`,
    )
    .join("");
}
function balanceSort() {
  const form = modal.querySelector("form");
  const mass = sum([...form.querySelectorAll("[name=mass]")], (i) => +i.value);
  const loss = +form.elements.loss.value;
  const left = +$("outputs").dataset.net - mass - loss;
  $("balance").innerHTML =
    `<b>${kg(mass)} sorted</b><b class="${left ? "warn" : ""}">${left < 0 ? kg(-left) + " excess" : kg(left) + " remaining"}</b>`;
  form.elements.loss_reason.required = loss > 0;
  form.elements.loss_reason.parentElement.hidden = loss === 0;
}
function sortForm(l) {
  show(
    "Sort GP-" + l.id,
    `<p>${esc(l.customer)} · ${l.plate} · <b>${kg(net(l))} net</b></p>
 <div class="sortprint">${pairs([
   ["Customer", l.customer],
   ["Vehicle", l.plate],
   ["Driver", l.driver_name],
   ["Weighed", l.received.replace("T", " ")],
   ["Gross", kg(l.gross)],
   ["Gross source", l.gross_source || "Legacy"],
   ["Tare", kg(l.tare)],
   ["Tare source", l.tare_source || "Legacy"],
   ["Net", kg(net(l))],
 ])}</div>
 ${actionButton(icon("printer") + " Print weighbridge ticket", "window.print()", "ticket")}
 ${field("inspection", "Inspection result / shift notes")}
 ${lists()}<div id="outputs" data-net="${net(l)}"></div>
 ${actionButton(icon("plus") + " Add output", "outputRow()", "border")}
 ${field("loss", "Process loss (kg)", "number", 0, 0)}${field("loss_reason", "Reason for process loss")}
 <div id="balance" class="stockbalance"></div>`,
    "Complete sorting",
    (v) => ({
      action: "advance",
      id: l.id,
      stage: 4,
      inspection: v.inspection,
      loss: v.loss,
      loss_reason: v.loss_reason,
      outputs: [...$("outputs").children].map((row) => {
        const value = (k) => row.querySelector('[name="' + k + '"]').value;
        return {
          material: +value("material"),
          grade: value("grade"),
          kg: +value("mass"),
          bin: value("bin"),
          held: row.querySelector("[name=held]").checked,
          reason: value("reason"),
        };
      }),
    }),
  );
  outputRow();
  modal.querySelector("form").oninput = balanceSort;
}
const stockTabs = [
  "Stock",
  "Batches",
  "Bales",
  "Dispatches",
  "Recovery",
  "Stock counts",
];
function inventoryHome() {
  const a = inventory(),
    active = a.units.filter((u) => u.remaining),
    onHand = sum(active, (u) => u.remaining),
    held = sum(
      active.filter((u) => u.hold),
      (u) => u.remaining,
    );
  const byMaterial = materials.map((m, i) =>
    sum(
      active.filter((u) => u.material === i),
      (u) => u.remaining,
    ),
  );
  const buttons = editable()
    ? actionButton(
        icon("boxes") + " Create bale",
        "pickStock(true)",
        "border",
      ) +
      actionButton(
        icon("truck") + " New dispatch",
        "pickStock(false)",
        "primary",
      )
    : "";
 return `<div class="heading"><div><h1>Inventory & dispatch</h1><p>${esc(session.active.name)} · Track recovered materials from sorting to delivery.</p></div><div class="controls">${buttons}</div></div>
 <section class="list"><form class="tools" onsubmit="scanBale(event)"><label>Scan or enter bale ID<input name="code" required placeholder="BL-123 or scan QR" autocomplete="off"></label><button class="primary">Find bale</button></form></section>
 <div class="fleetnav">${stockTabs.map((t, i) => actionButton(t, "openInventory(" + i + ")", i === stockTab ? "on" : "")).join("")}</div>
 ${
   stockTab === 4
     ? recovery()
     : `${stats([
         ["On hand", kg(onHand), "warehouse"],
         ["Available", kg(onHand - held), "package-check"],
         ["Bales in stock", active.filter((u) => !u.batch).length, "boxes"],
         ["Quality hold", kg(held), "container"],
       ])}
 ${!stockTab ? `<section class="stockmix"><h2>Stock by material <small>Includes held stock</small></h2><div class="massbar">${byMaterial.map((n, i) => `<i style="width:${(n * 100) / (onHand || 1)}%;background:${colors[i]}"></i>`).join("")}</div><div class="masskey">${byMaterial.map((n, i) => `<div>${labelMat(i)}<b>${kg(n)}</b></div>`).join("")}</div></section>` : ""}
 <section class="list stocklist"><div class="tools"><input id="stockquery" aria-label="Find inventory" placeholder="${["Find lot, bale, grade or bin", "Find batch, load or customer", "Find bale, batch or grade", "Find dispatch, manifest or buyer", "", "Find stock ID, bin or operator"][stockTab]}" value="${esc(stockQuery)}" oninput="stockQuery=this.value;refreshInventory()">
 ${
   [0, 2].includes(stockTab)
     ? `<select aria-label="Material" onchange="materialFilter=+this.value;refreshInventory()">${opt(-1, "All materials") + materials.map((m, i) => opt(i, m, materialFilter === i)).join("")}</select>
 <select aria-label="Stock status" onchange="qualityFilter=this.value;refreshInventory()">${opt("", "All statuses") + ["Available", "Held", ...(stockTab === 2 ? ["Shipped"] : [])].map((t) => opt(t, t, qualityFilter === t)).join("")}</select>`
     : ""
 }
 ${actionButton(icon("download") + " CSV", "stockExport()") + actionButton(icon("history") + " Refresh", "sync().catch(e=>notice(e.message))")}</div>
 <div id="inventoryrows">${stockResults()}</div></section>`
 }`;
}
function refreshInventory() {
  $("inventoryrows").innerHTML = stockResults();
}
const unitState = (u) =>
  !u.remaining ? "Shipped" : u.hold ? "Held" : "Available";
const statusTag = (s) =>
  `<span class="badge ${s === "Held" ? "s2" : s === "Shipped" || s === "Dispatched" ? "s1" : "s7"}">${s}</span>`;
function stockResults(csv = false) {
  const a = inventory(),
    q = stockQuery.toLowerCase().trim();
  const matches = (...texts) => texts.join(" ").toLowerCase().includes(q);
  let head, rows;
  if (stockTab === 5) {
    head = [
      "Stock ID",
      "Bin",
      "Expected (kg)",
      "Counted (kg)",
      "Variance (kg)",
      "Operator",
      "Count date",
    ];
    rows = a.history
      .filter(
        (h) =>
          h.counted != null &&
          matches(unitCode(lot(h.unit)), h.bin, h.operator, h.description),
      )
      .map((h) => [
        csv ? unitCode(lot(h.unit)) : stockLink(lot(h.unit)),
        csv ? h.bin : esc(h.bin),
        h.expected,
        h.counted,
        h.counted - h.expected,
        csv ? h.operator : esc(h.operator),
        formatTime(h.recorded),
      ]);
  } else if (stockTab === 1) {
    head = [
      "Batch",
      "Customer",
      "Sorted",
      "Input",
      "Recovery",
      "On hand",
      "Status",
    ];
    const balance = new Map();
    for (const u of a.units.filter((u) => u.remaining))
      for (const c of composition(u))
        balance.set(
          c.batch,
          (balance.get(c.batch) || 0) + (u.batch ? u.remaining : c.kg),
        );
    rows = a.batches
      .filter((b) =>
        matches(
          "BT-" + b.load_id,
          "GP-" + b.load_id,
          loadFor(b.load_id).customer,
          b.inspection,
        ),
      )
      .map((b) => {
        const id = b.load_id,
          l = loadFor(id),
          left = balance.get(id) || 0;
        return [
          csv ? "BT-" + id : traceLink(id),
          csv ? l.customer : esc(l.customer),
          formatTime(b.sorted_at),
          kg(net(l)),
          pct(recovered(l), net(l)),
          kg(left),
          left ? "In stock" : "Dispatched",
        ];
      });
  } else if (stockTab === 3) {
    head = [
      "Dispatch",
      "Recipient",
      "Manifest",
      "Vehicle",
      "Dispatched",
      "Weight",
      "Delivery",
    ];
    rows = a.shipments
      .filter((d) =>
        matches(
          "DS-" + d.id,
          d.buyer,
          d.destination,
          d.manifest,
          d.vehicle,
          d.receipt,
        ),
      )
      .map((d) => [
        csv ? "DS-" + d.id : shipLink(d.id),
        ...[d.buyer, d.manifest, d.vehicle].map((t) => (csv ? t : esc(t))),
        formatTime(d.shipped),
        kg(sum(d.items, (i) => i.kg)),
        d.receipt ? "Received" : d.legacy_load ? "Imported" : "In transit",
      ]);
  } else {
    head = [
      "Stock ID",
      "Material",
      "Grade",
      "Storage bin",
      "Source batch",
      "Weight",
      "Status",
    ];
    rows = a.units
      .filter(
        (u) =>
          (stockTab === 2 ? !u.batch : u.remaining > 0) &&
          (materialFilter < 0 || u.material === materialFilter) &&
          (!qualityFilter || qualityFilter === unitState(u)) &&
          matches(
            unitCode(u),
            u.grade,
            u.bin,
            materials[u.material],
            ...composition(u).map((c) => "BT-" + c.batch),
          ),
      )
      .map((u) => {
        const codes = [...new Set(composition(u).map((c) => c.batch))];
        return [
          csv ? unitCode(u) : stockLink(u),
          csv ? materials[u.material] : labelMat(u.material),
          csv ? u.grade : esc(u.grade),
          csv ? u.bin : esc(u.bin),
          csv
            ? codes.map((i) => "BT-" + i).join(" / ")
            : codes.length === 1
              ? traceLink(codes[0])
              : actionButton(
                  codes.length + " batches",
                  "unitDetail(" + u.id + ")",
                ),
          kg(stockTab === 2 ? u.kg : u.remaining),
          csv ? unitState(u) : statusTag(unitState(u)),
        ];
      });
  }
  if (csv) {
    const indexes = stockTab === 1 ? [3, 5] : stockTab === 5 ? [] : [5];
    for (const idx of indexes) {
      head[idx] += " (kg)";
      for (const row of rows)
        row[idx] = Number(row[idx].replaceAll(",", "").replace(" kg", ""));
    }
    return [head, ...rows];
  }
  return `<div class="scroll"><table><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>${rows.length ? "" : '<p class="empty">No matching records</p>'}`;
}
function stockExport() {
  saveCSV(stockResults(true), stockTabs[stockTab]);
}
function pickStock(baling, initial = 0) {
  const units = inventory().units.filter(
    (u) => u.remaining && !u.hold && (!baling || (u.batch && u.material !== 4)),
  );
  if (!units.length)
    return notice(
      baling
        ? "No available loose recovered stock"
        : "No available stock to dispatch",
    );
  const first = units.find((u) => u.id === initial) || units[0];
  const options = units
    .map((u) =>
      opt(
        u.id,
        unitCode(u) +
          " · " +
          materials[u.material] +
          " / " +
          u.grade +
          " · " +
          kg(u.remaining) +
          " · " +
          u.bin,
        u.id === first.id,
      ),
    )
    .join("");
  const description = baling
    ? "Combine loose lots of one material and grade. Enter the measured weight of one finished bale."
    : "Ship loose material by weight and bales as whole units. Include a unique manifest or delivery note number.";
  show(
    baling ? "Create bale" : "New dispatch",
    `<p>${description}</p><div id="picklines"></div>
 ${actionButton(icon("plus") + " Add stock item", "addLine()", "border")}
 <div id="picked" class="stockbalance"></div>
 ${baling ? field("kg", "Finished bale (kg)", "number") + field("bin", "Bale storage bin") : field("buyer", "Buyer / receiving facility") + field("destination", "Delivery address") + field("vehicle", "Outbound vehicle registration") + field("manifest", "Manifest / delivery note number")}`,
    baling ? "Create bale" : "Confirm dispatch",
    (v) => {
      const items = readLines();
      if (
        !items.length ||
        new Set(items.map((i) => i.id)).size !== items.length
      )
        throw Error("Select one or more unique items");
      if (baling && sum(items, (i) => i.kg) !== v.kg)
        throw Error("Finished weight must match the selected stock");
      return {
        action: baling ? "bale" : "ship",
        items,
        kg: v.kg,
        bin: v.bin,
        buyer: v.buyer,
        destination: v.destination,
        vehicle: v.vehicle,
        manifest: v.manifest,
      };
    },
  );
  $("picklines").dataset.options = options;
  $("picklines").dataset.baling = baling ? "yes" : "no";
  addLine();
}
function readLines() {
  return [...$("picklines").children].map((r) => ({
    id: +r.querySelector("select").value,
    kg: +r.querySelector("input").value,
  }));
}
function pickedTotal() {
  const items = readLines();
  $("picked").innerHTML =
    `<b>${items.length} selected</b><b>${kg(sum(items, (i) => i.kg))} total</b>`;
}
function addLine() {
  const group = $("picklines"),
    row = document.createElement("div");
  const used = readLines().map((i) => i.id);
  row.innerHTML = `<div class="pickrow">${choose("unit", "Stock item", group.dataset.options)}<label>Quantity (kg)<input type="number" required min="1" step="1" name="amount"></label>${actionButton(icon("x"), "this.closest('.pickrow').parentElement.remove();pickedTotal()")}</div>`;
  const sel = row.querySelector("select"),
    input = row.querySelector("input");
  if (used.length) {
    const u = lot(used[0]);
    const available = [...sel.options].find(
      (o) =>
        !used.includes(+o.value) &&
        (group.dataset.baling !== "yes" ||
          (lot(+o.value).material === u.material &&
            lot(+o.value).grade === u.grade)),
    );
    if (!available) return notice("No other matching items available");
    sel.value = available.value;
  }
  sel.onchange = () => {
    const u = lot(+sel.value);
    input.max = u.remaining;
    input.value = u.remaining;
    input.readOnly = !u.batch;
    pickedTotal();
  };
  input.oninput = pickedTotal;
  group.append(row);
  sel.onchange();
}
function countStock(id) {
  const u = lot(id);
  show(
    "Stock count · " + unitCode(u),
    pairs([
      ["Bin", u.bin],
      ["Recorded weight", kg(u.remaining)],
    ]) +
      field("counted", "Physical weight (kg)", "number", "", 0) +
      field("reason", "Count reference or notes") +
      "<p>A discrepancy places this stock on hold. A matching recount and manager release are required before use.</p>",
    "Record count",
    (v) => ({
      ...v,
      action: "count",
      items: [{ id }],
      expected: u.remaining,
      bin: u.bin,
    }),
  );
}
function stockChange(id, action) {
  const u = lot(id),
    move = action === "move";
  const name = {
    move: "Move stock",
    hold: "Place on hold",
    release: "Release hold",
  }[action];
  show(
    name,
    `<p>${unitCode(u)} · ${kg(u.remaining)} · ${esc(u.bin)}</p>` +
      (move
        ? field("bin", "New storage bin")
        : field("reason", "Reason / inspection note")),
    name,
    (v) => ({ ...v, action, items: [{ id }] }),
  );
}
const line = (a, b) =>
  `<div class="traceline"><div>${a}</div><b>${b}</b></div>`;
const printDoc = (type) =>
  `<div class="printhead">${esc(session.active.name)} · ${type}</div>${actionButton(icon("printer") + " Print " + type, "window.print()", "ticket")}`;
function unitDetail(id) {
  const u = lot(id),
    a = inventory();
  const src = composition(u),
    inputs = a.inputs.filter((i) => i.source === id),
    dispatch = a.shipments.filter((s) => s.items.some((i) => i.unit === id));
  const tools =
    editable() && u.remaining
      ? `<div class="stockactions">
 ${actionButton("Count", "countStock(" + id + ")")}${actionButton("Move bin", `stockChange(${id},'move')`)}
 ${u.hold ? (canRelease() ? actionButton("Release hold", `stockChange(${id},'release')`) : "<small>Manager release required</small>") : actionButton("Hold", `stockChange(${id},'hold')`) + (u.batch && u.material !== 4 ? actionButton("Bale", `pickStock(true,${id})`) : "") + actionButton("Dispatch", `pickStock(false,${id})`)}
 </div>`
      : "";
  show(
    unitCode(u) + " · " + (u.batch ? "Loose material" : "Bale"),
    printDoc(u.batch ? "lot label" : "bale label") +
      (!u.batch ? baleQr(u.id) : "") +
      pairs([
        ["Material", materials[u.material]],
        ["Grade", u.grade],
        ["Bin", u.bin],
        ["Original weight", kg(u.kg)],
        ["On hand", kg(u.remaining)],
        ["Status", u.hold ? "Held · " + u.hold : unitState(u)],
        ["Created", formatTime(u.created)],
        ["Operator", u.operator || "Imported"],
      ]) +
      tools +
      `<div class="trace"><h3>Source</h3>${src.map((i) => line(traceLink(i.batch) + (u.batch ? "" : stockLink(lot(i.source))), kg(i.kg))).join("")}
 ${inputs.map((i) => line("Baled into " + stockLink(lot(i.bale)), kg(i.kg))).join("")}
 ${dispatch.map((s) => line("Dispatched " + shipLink(s.id), kg(s.items.find((i) => i.unit === id).kg))).join("")}
 ${a.history
   .filter((h) => h.unit === id)
   .map(
     (h) =>
       `<p>${esc(h.description)} · ${esc(h.operator)} · ${formatTime(h.recorded)}</p>`,
   )
   .join("")}</div>`,
  );
}

function baleQr(id) {
  const url=new URL("/",location.origin);
  url.searchParams.set("bale","BL-"+id);
  url.searchParams.set("branch",branch);
  url.hash="inventory";
  const qr=qrcode(0,"M");
  qr.addData(url.toString());
  qr.make();
  return `<div class="baleQr"><strong>BL-${id}</strong>${qr.createSvgTag(3,12)}<small>Scan to open bale traceability</small></div>`;
}
function scanBale(event) {
  event.preventDefault();
  openScannedBale(event.target.elements.code.value);
}
function openScannedBale(raw) {
  let code=raw.trim();
  try {
    const url=new URL(code);
    if (!["http:","https:"].includes(url.protocol)) throw Error();
    if (+url.searchParams.get("branch")!==branch) {
      notice("Select the branch shown on the bale label.");
      return;
    }
    code=url.searchParams.get("bale") || "";
  } catch {}
  const match=/^BL-(\d+)$/i.exec(code);
  const unit=match && lot(+match[1]);
  if (!unit || unit.batch) { notice("Bale not found in this branch."); return; }
  unitDetail(unit.id);
}
function batchDetail(id) {
  const b = batch(id),
    l = loadFor(id),
    a = inventory();
  const units = a.units.filter((u) => viaBatch(u, id)),
    unitMap = new Map(units.map((u) => [u.id, u]));
  function attributed(u, qty) {
    return u.batch
      ? qty
      : sum(
          composition(u).filter((i) => i.batch === id),
          (i) => i.kg,
        );
  }
  const left = sum(
    units.filter((u) => u.remaining),
    (u) => attributed(u, u.remaining),
  );
  const ships = a.shipments
    .map((s) => ({
      s,
      qty: sum(
        s.items.filter((i) => unitMap.has(i.unit)),
        (i) => attributed(unitMap.get(i.unit), i.kg),
      ),
    }))
    .filter((x) => x.qty);
  const sent = sum(ships, (i) => i.qty);
  show(
    "Batch BT-" + id,
    printDoc("batch record") +
      pairs([
        ["Inbound load", "GP-" + id],
        ["Customer", l.customer],
        ["Sorted", formatTime(b.sorted_at)],
        ["Operator", b.operator || "Imported"],
        ["Inspection", b.inspection],
        ["Net input", kg(net(l))],
        ["Recovered", kg(recovered(l)) + " · " + pct(recovered(l), net(l))],
        ["Residue", kg(l.weights[4] - b.loss)],
        ["Process loss", kg(b.loss) + " " + b.loss_reason],
        ["On hand", kg(left)],
        ["Dispatched", kg(sent)],
        ["Unaccounted", kg(net(l) - sent - left - b.loss)],
      ]) +
      `<div class="trace"><h3>Original outputs</h3>${units
        .filter((u) => u.batch)
        .map((u) =>
          line(
            stockLink(u) + esc(materials[u.material]) + " · " + esc(u.grade),
            kg(u.kg),
          ),
        )
        .join("")}
 <h3>Current stock</h3>${
   units
     .filter((u) => u.remaining)
     .map((u) =>
       line(stockLink(u) + esc(u.bin), kg(attributed(u, u.remaining))),
     )
     .join("") || "<p>None remaining</p>"
 }
 <h3>Dispatches</h3>${ships.map(({ s, qty }) => line(shipLink(s.id) + esc(s.buyer), kg(qty))).join("") || "<p>No dispatches yet</p>"}</div>`,
  );
}
function exportManifest(id) {
  const d = inventory().shipments.find((s) => s.id === id);
  const rows = [
    [
      "Manifest",
      "Dispatch",
      "Buyer",
      "Destination",
      "Vehicle",
      "Shipped",
      "Receipt",
      "Stock ID",
      "Material",
      "Grade",
      "Source lot",
      "Batch",
      "Incoming load",
      "Allocated kg",
    ],
  ];
  for (const i of d.items) {
    const u = lot(i.unit);
    for (const c of composition(u)) {
      rows.push([
        d.manifest,
        "DS-" + id,
        d.buyer,
        d.destination,
        d.vehicle,
        d.shipped || "Imported",
        d.receipt || "",
        unitCode(u),
        materials[u.material],
        u.grade,
        "LT-" + c.source,
        "BT-" + c.batch,
        "GP-" + c.batch,
        u.batch ? i.kg : c.kg,
      ]);
    }
  }
  saveCSV(rows, "DS-" + id);
}
function shipmentDetail(id) {
  const d = inventory().shipments.find((s) => s.id === id);
  const pending = !d.receipt && !d.legacy_load && editable();
  show(
    "Dispatch DS-" + id,
    (books() && !d.legacy_load
      ? books().docs.some((doc) => doc.shipment === id)
        ? openDoc(books().docs.find((doc) => doc.shipment === id))
        : actionButton("Create sales invoice", "composeDoc('Sale'," + id + ")")
      : "") +
      (session.environment && !d.legacy_load
        ? actionButton("Waste documents", "envOpen(2)")
        : "") +
      printDoc("manifest") +
      actionButton("Export source weights", "exportManifest(" + id + ")") +
      pairs([
        ["Manifest", d.manifest],
        ["Recipient", d.buyer],
        ["Destination", d.destination],
        ["Vehicle", d.vehicle],
        ["Dispatched", formatTime(d.shipped)],
        ["Operator", d.operator || "Imported"],
        ["Total weight", kg(sum(d.items, (i) => i.kg))],
        ["Receipt", d.receipt || (d.legacy_load ? "Imported" : "Pending")],
        ...(d.receipt
          ? [
              ["Received", formatTime(d.received)],
              ["Recorded by", d.confirmed_by],
            ]
          : []),
      ]) +
      `<div class="trace"><h3>Manifest items</h3>${d.items
        .map((i) => {
          const u = lot(i.unit);
          return (
            line(
              stockLink(u) + esc(materials[u.material]) + " · " + esc(u.grade),
              kg(i.kg),
            ) +
            composition(u)
              .map((c) =>
                line(
                  traceLink(c.batch) + "GP-" + c.batch,
                  kg(u.batch ? i.kg : c.kg),
                ),
              )
              .join("")
          );
        })
        .join("")}</div>` +
      (pending
        ? field("receipt", "Signed receipt / proof of delivery reference")
        : ""),
    pending ? "Confirm receipt" : null,
    (v) => ({ ...v, id, action: "receipt" }),
  );
}
function recovery(exportReport = false) {
  const a = inventory();
  const list = loads.filter(
    (l) =>
      l.stage >= 5 &&
      (!reportFrom || l.received >= reportFrom) &&
      (!reportTo || l.received.slice(0, 10) <= reportTo),
  );
  const ids = new Set(list.map((l) => l.id));
  const loss = sum(
    a.batches.filter((b) => ids.has(b.load_id)),
    (b) => b.loss,
  );
  const total = sum(list, net),
    rec = sum(list, recovered);
  const totals = materials.map(
    (m, i) => sum(list, (l) => l.weights[i]) - (i === 4 ? loss : 0),
  );
  const mass = materials.map(() => ({ stock: 0, sent: 0, held: 0 }));
  const units = new Map(a.units.map((u) => [u.id, u]));
  function count(u, n, key) {
    const weight = u.batch
      ? ids.has(u.batch)
        ? n
        : 0
      : sum(
          composition(u).filter((c) => ids.has(c.batch)),
          (c) => c.kg,
        );
    mass[u.material][key] += weight;
  }
  for (const u of a.units.filter((u) => u.remaining)) {
    count(u, u.remaining, "stock");
    if (u.hold) count(u, u.remaining, "held");
  }
  for (const s of a.shipments)
    for (const i of s.items) count(units.get(i.unit), i.kg, "sent");
  const difference = total - loss - sum(mass, (m) => m.stock + m.sent);
  const head = [
    "Output",
    "Weight (kg)",
    "Share",
    "On hand (kg)",
    "Held (kg)",
    "Dispatched (kg)",
  ];
  const rows = materials.map((m, i) => [
    m,
    totals[i],
    pct(totals[i], total),
    mass[i].stock,
    mass[i].held,
    mass[i].sent,
  ]);
  rows.push(
    ["Process loss", loss, pct(loss, total), 0, 0, 0],
    [
      "Total",
      total,
      pct(total, total),
      sum(mass, (m) => m.stock),
      sum(mass, (m) => m.held),
      sum(mass, (m) => m.sent),
    ],
  );
  if (exportReport) return saveCSV([head, ...rows], "Recovery");
  return `<div class="periodrow"><label>Intake from<input type="date" value="${reportFrom}" onchange="reportFrom=this.value;render()"></label><label>Through<input type="date" value="${reportTo}" onchange="reportTo=this.value;render()"></label>${actionButton(icon("download") + " CSV", "recovery(true)", "border")}</div>
 ${stats([
   ["Sorted input", kg(total), "scale"],
   ["Recovered", kg(rec), "recycle"],
   ["Recovery rate", pct(rec, total), "leaf"],
   ["Unaccounted", kg(difference), "weight"],
 ])}
 ${fleetTable(
   head,
   rows.map((r, i) => [i < 5 ? labelMat(i) : r[0], ...r.slice(1)]),
   "",
 )}
 <p>${list.length} sorted loads by weighbridge intake date. Recovery excludes residue and process loss. On-hand weights include held stock. Dispatched weights include all shipments from the selected loads.</p>`;
}

function stockLimitPanel(settings=false) {
  const limits=inventory().limits||[];
  const warnings=limits.filter(l=>l.on_hand*100>=l.limit_kg*l.warning_percent);
  const manage=settings && ["Administrator","Manager"].includes(session.active.role);
  if(!warnings.length && !manage) return "";
  return `<section class="list"><div class="heading"><h2>Stock capacity alerts</h2>
    ${manage ? '<button class="border" onclick="stockLimitForm()">Set limit</button>' : ""}</div>
    ${(settings ? limits : warnings).map(l=>`<p><strong>${esc(materials[l.material])}</strong> · ${kg(l.on_hand)} / ${kg(l.limit_kg)}
      · ${l.on_hand>=l.limit_kg ? "Limit exceeded" : l.on_hand*100>=l.limit_kg*l.warning_percent ? "Approaching limit" : "Within limit"}</p>`).join("") || "<p>No limits configured.</p>"}</section>`;
}
function stockLimitForm() {
  show("Material stock limit",`<label>Material<select name="material">${materials.map((m,i)=>opt(i,m)).join("")}</select></label>
    <label>Maximum kg<input name="limit" type="number" min="1" max="2147483647" required></label>
    <label>Warning at %<input name="warning" type="number" min="1" max="100" value="80" required></label>`,
    "Save limit",v=>({action:"stock_limit",material:+v.material,limit_kg:v.limit,warning_percent:v.warning}));
}
