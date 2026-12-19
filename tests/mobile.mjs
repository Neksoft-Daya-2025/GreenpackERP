import { strict as assert } from "node:assert";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
const url = "http://127.0.0.1:8792";
const file = ".local/test-password";
if (!fs.existsSync(file))
  fs.writeFileSync(file, randomBytes(20).toString("hex"), { mode: 0o600 });
const password = fs.readFileSync(file, "utf8");
const api = "/api?branch=1";
async function call(cookie, path, body, expected = 200) {
  const response = await fetch(url + path, {
    method: body ? "POST" : "GET",
    headers: { cookie, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  assert.equal(response.status, expected, path + " " + text.slice(0, 100));
  return expected !== 200
    ? text
    : path === "/auth"
      ? response.headers.get("set-cookie").split(";")[0]
      : JSON.parse(text);
}
const admin = await call("", "/auth", {
  email: "admin@example.test",
  password,
});
const stamp = Date.now();
await call(admin, api, {
  action: "branch",
  name: "Yard " + stamp,
  location: "Test",
});
const branch = (await call(admin, api)).branches.at(-1).id;
const path = "/api?branch=" + branch;
const run = (v, s = 200, c = admin) => call(c, path, v, s);
const staff = async (role) => {
  const email = role + stamp + "@yard.test";
  await run({
    action: "user",
    name: role,
    email,
    password,
    memberships: [{ branch, role }],
  });
  return call("", "/auth", { email, password });
};
const sorter = await staff("Sorter"),
  viewer = await staff("Viewer");
const plate = "Truck" + stamp;
await run({ action: "vehicle", plate, capacity: 6000, driver: "Test" });

const pair = { action: "field_pair", label: "Ana", kind: "Driver" };
await run(pair, 403, viewer);
const device = await run(pair);
const book = await run({
  action: "book",
  customer: "Green Depot",
  plate: plate.toUpperCase(),
  site: "Bucharest",
  time: "2026-12-19T10:00",
  rate: 500,
});
const id = book.data.loads.at(-1).id;
const { chromium } = await import(
  process.env.PLAYWRIGHT_CORE || "playwright-core"
);
const browser = await chromium.launch({ channel: "chrome" });
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  permissions: ["geolocation"],
  geolocation: { latitude: 44.4, longitude: 26.1, accuracy: 5 },
});
const page = await context.newPage();
page.setDefaultTimeout(8000);
page.on("pageerror", (e) => console.error(e.message));
const phone = (v, status) => call("", "/mobile/api", v, status);
try {
  await page.goto(url + "/mobile/");
  await page.fill("#code", device.code);
  await page.click("#pair");
  await page.waitForSelector("#forget");
  await page.waitForFunction(() =>
    document.querySelector("#status").textContent.includes("Offline ready"),
  );
  const token = randomBytes(32).toString("hex");
  await phone({ token, code: device.code }, 401);
  const second = await run({ ...pair, kind: "Field staff" });
  await phone({ token, code: second.code });
  const assign = { action: "field_assign", device: device.id, id };
  await call(admin, api, assign, 400);
  await run(assign);
  await run(assign, 400);
  const job = (await run()).fieldwork.jobs[0].id;
  assert.equal((await phone({ token })).jobs.length, 0);
  await phone(
    {
      token,
      event: {
        job,
        nonce: "abc",
        type: "gps",
        at: new Date().toISOString(),
        lat: 44,
        lon: 26,
        accuracy: 2,
      },
    },
    400,
  );
  await page.click("#sync");
  await page.click("[data-job]");
  await page.click("#track");
  await page.waitForFunction(() =>
    document.querySelector("#gps").textContent.includes("Recorded"),
  );
  await page.waitForFunction(() => !document.querySelector("#sync").disabled);
  assert.equal((await run()).fieldwork.jobs[0].point.lat, 44.4);
  await context.setOffline(true);
  await page.fill("#signer", "Test Signer");
  await page.locator("#photo").setInputFiles("static/mobile/small.png");
  await page.waitForSelector("#preview[src]");
  await page.locator("#pad").scrollIntoViewIfNeeded();
  const box = await page.locator("#pad").boundingBox();
  await page.mouse.move(box.x + 10, box.y + 15);
  await page.mouse.down();
  await page.mouse.move(box.x + 140, box.y + 100, { steps: 15 });
  await page.mouse.up();
  await page.click("#finish");
  await page.waitForSelector(".warning");
  await page.reload();
  await page.waitForSelector(".warning");
  const record = await page.evaluate(() => ({
    token: state.token,
    event: state.queue[0],
  }));
  assert.equal((await run()).data.loads.at(-1).stage, 0);
  await phone({ ...record, event: { ...record.event, photo: "garbage" } }, 400);
  await context.setOffline(false);
  await page.click("#sync");
  await page.waitForSelector(".warning", { state: "detached" });
  await phone(record);
  await phone(
    { ...record, event: { ...record.event, signer: "Changed" } },
    400,
  );
  const after = await run();
  assert.equal(after.data.loads.at(-1).stage, 1);
  assert(!JSON.stringify(after).includes("Test Signer"));
  const proof = { action: "field_proof", id: job };
  await run(proof, 403, sorter);
  assert.equal((await run(proof)).signer, "Test Signer");
  await run({ action: "field_revoke", id: device.id });
  await phone(record, 401);
  console.log(
    "Field sync, branch isolation, offline proof, GPS, replay and revocation passed",
    branch,
  );
} catch (e) {
  console.log((await page.locator("body").innerText()).slice(0, 350));
  throw e;
} finally {
  await browser.close();
}
