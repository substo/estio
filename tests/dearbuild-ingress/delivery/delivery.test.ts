import assert from "node:assert/strict";
import test from "node:test";
import { chromium, type Page } from "playwright";
import { accessible, type Probe } from "./accessible.fixture";
import { loopback } from "./loopback.fixture";
import { denial, reservations } from "./negative.fixture";
import { fixture } from "./runtime.fixture";

const origin = "https://estio.co", workspace = origin + "/dearbuild", library = origin + "/studio/library";
const api = "/api/build/review";
test("form-bound delivery in a disposable Next application", async t => {
  const logs: string[] = [], surfaces: string[] = [], requests: string[] = [];
  const secrets = new Set(["login=one", "login=two"]);
  const references = new Set<string>();
  const send = await fixture(t, logs);
  const actions: string[] = [];
  const held = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>();
  type Held = { headers: Record<string, string>; body: string };
  const pair: Held[] = [];
  const crossed: number[] = [];
  const first = Promise.withResolvers<void>(), both = Promise.withResolvers<void>();
  let scenario = "pair";
  const probe: Probe = { calls: [] };
  const server = await loopback(t, async (path, method, h, body) => {
    requests.push(path);
    surfaces.push(path, h.referer ?? "");
    const action = h["x-dearbuild-review-action"];
    const call = { action: action ?? "form", headers: h, body, status: 0 };
    if (method === "POST") {
      probe.calls.push(call);
      await probe.before?.(call);
    }
    if (path === api) {
      actions.push(action);
      if (action === "collect") secrets.add(body.toString().slice(33));
      for (const header of ["proof", "document", "launch"]) {
        const value = h["x-dearbuild-review-" + header];
        if (value) secrets.add(value);
      }
      if (scenario === "pair" && action === "collect") {
        pair.push({ headers: h, body: body.toString() });
        if (pair.length === 1) {
          first.resolve();
          await both.promise;
        } else {
          for (const [a, b] of [[pair[0], pair[1]], [pair[1], pair[0]]]) {
            const wrong = Buffer.from(a.body.slice(0, 33) + b.body.slice(33));
            crossed.push((await send(path, method, a.headers, wrong)).status);
          }
          both.resolve();
        }
      }
      if (scenario === "changed" && action === "collect") h["fixture-republished"] = "yes";
    }
    const result = await send(path, method, h, body);
    call.status = result.status;
    if (method === "POST") await probe.after?.(call, result);
    if (path !== api) {
      surfaces.push(result.body.toString(), JSON.stringify(result.headers));
      if (method === "POST") surfaces.push(body.toString());
    } else {
      const { ["set-cookie"]: cookies, ["x-dearbuild-review-launch"]: selector, ...metadata } = result.headers;
      surfaces.push(JSON.stringify(metadata));
      if (typeof selector === "string") secrets.add(selector);
      for (const cookie of cookies ?? []) {
        const token = cookie.match(/=[sg]\.([0-9a-f]{64});/)?.[1];
        if (token) secrets.add(token);
      }
      if (action === "collect" && result.status === 200) {
        references.add(result.body.toString());
        secrets.add(result.body.toString());
        if (scenario === "hold") { held.resolve(); await resume.promise; }
      }
    }
    return result;
  });
  const browser = await chromium.launch({ channel: "chrome", proxy: { server }, args: [
    "--disable-gpu", "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
  ] });
  t.after(() => browser.close());
  t.diagnostic("Offline Chrome " + browser.version());
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block" });
  context.setDefaultTimeout(7500);
  await context.addCookies(Object.entries({ owner: "yes", login: "one", active_location_id: "alpha" })
    .map(([name, value]) => ({ name, value, url: origin, secure: true, httpOnly: true })));
  context.on("console", event => logs.push(event.text()));
  context.on("weberror", event => logs.push(event.error().message));
  async function launch() {
    const page = await context.newPage();
    await page.goto(workspace);
    const button = page.getByRole("button", { name: "Launch" });
    await page.waitForFunction(() => document.readyState === "complete" && document.querySelector("button")?.disabled === false);
    const [tab] = await Promise.all([page.waitForEvent("popup"), button.click()]);
    await tab.waitForURL(library);
    const form = probe.calls.findLast(c => c.action === "form");
    assert.ok(await tab.locator("main").getAttribute("data-render"),
      "No form admission, activation present = " + Boolean(form?.headers["sec-fetch-user"]));
    await tab.waitForFunction(() => !window.name);
    return tab;
  }
  await t.test("ordinary GET, denied forms, Flight and a race for one delivery", async () => {
    await denial(send, surfaces, secrets);
    const ordinary = await context.newPage();
    await ordinary.goto(library);
    await ordinary.getByText("Add source").click();
    assert.ok(!requests.some(path => /launcher|receiver|review/.test(path)));
    assert.ok(!surfaces.some(s => s.includes("dearbuild.library.v1")));
  });
  await t.test("authenticated Begin, purpose, atomic reservation and exact render proof", async () => {
    await reservations(send, surfaces, secrets);
  });
  await t.test("concurrent launches use different render IDs and session cookies", { timeout: 15000 }, async () => {
    // Overlap delivery, with separate real gestures. Simultaneous popup creation
    // makes focus and activation timing nondeterministic.
    const left = await launch();
    await first.promise;
    const tabs = [left, await launch()];
    await Promise.all(tabs.map(tab => tab.waitForFunction(() => document.title === "Checked")));
    assert.deepEqual(crossed, [403, 403]);
    assert.equal(references.size, 2);
    const ids = await Promise.all(tabs.map(tab => tab.locator("main").getAttribute("data-render")));
    assert.ok(ids[0] && ids[1] && ids[0] !== ids[1]);
    assert.deepEqual([...actions].sort(), ["check", "collect", "exchange", "issue"].flatMap(x => [x, x]));
    const cookies = (await context.cookies(origin + api)).filter(c => c.name.startsWith("__Secure-DearBuild-Review-"));
    assert.equal(cookies.length, 2);
    assert.ok(cookies.every(c => c.value.startsWith("s.") && c.httpOnly && c.secure && c.path === api && c.sameSite === "Strict"));
    await tabs[0].evaluate(() => history.pushState(null, "", "?view=channels"));
    await tabs[0].waitForFunction(() => document.title === "Stopped");
    assert.equal(await tabs[1].title(), "Checked");
  });
  await t.test("a new publication at collect denies before Issue", async () => {
    scenario = "changed";
    actions.length = 0;
    const tab = await launch();
    await tab.waitForFunction(() => document.title === "Denied");
    assert.deepEqual(actions, ["collect"]);
  });
  await t.test("a late response cannot rearm a navigated receiver", { timeout: 12000 }, async () => {
    scenario = "hold";
    actions.length = 0;
    try {
      const tab = await launch();
      await held.promise;
      await tab.evaluate(() => { history.pushState(null, "", "#away"); history.replaceState(null, "", "/studio/library"); });
      resume.resolve();
      await tab.waitForFunction(() => document.title === "Denied");
      assert.deepEqual(actions, ["collect"]);
    } finally { resume.resolve(); }
  });
  scenario = "reserved";
  async function inspect(page: Page) {
    const state = await page.evaluate(async () => ({
      name: window.name, cookie: document.cookie, local: localStorage.length, session: sessionStorage.length,
      databases: (await indexedDB.databases()).length, caches: (await caches.keys()).length, history: history.state,
    }));
    surfaces.push(page.url(), await page.content(), JSON.stringify(state));
    assert.ok(!state.cookie && !state.local && !state.session && !state.databases && !state.caches);
  }
  await accessible(t, context, probe, send, inspect);
  await t.test("no credentials in page, assets, Flight, URL, browser storage or observed logs", async () => {
    for (const page of context.pages()) {
      await inspect(page);
      assert.ok(await page.evaluate(() => !window.name));
    }
    assert.ok(secrets.size > 12);
    const visible = [...new Set(surfaces), ...logs].join("\n");
    for (const secret of secrets) assert.ok(!visible.includes(secret), "Private value surfaced");
  });
});
