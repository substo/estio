import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import { CdpPipe, launchTrendsBrowser, readTabStates, selectActiveTab, trendsChromeArgs, type TabState } from "./trends-browser-chrome";
import { createTrendsDeviceApi } from "./trends-browser-api";
import { sendToTrends } from "./trends-browser-send";
import { findTrendsChrome } from "./trends-browser-command";

const tab = (url: string, visible: boolean, focused = visible, targetId = url): TabState => ({ targetId, url, visible, focused });

test("the active tab is the one page that is visible and focused", () => {
  assert.deepEqual(selectActiveTab([tab("https://a.example/1", false), tab("https://www.youtube.com/watch?v=abcdefghijk", true), tab("https://b.example/", false)]), { ok: true, url: "https://www.youtube.com/watch?v=abcdefghijk" });
  assert.deepEqual(selectActiveTab([tab("https://a.example/", true, false), tab("https://b.example/", true, true)]), { ok: true, url: "https://b.example/" }, "focus breaks a tie between windows");
  assert.deepEqual(selectActiveTab([tab("https://only.example/", true, false)]), { ok: true, url: "https://only.example/" }, "one visible page, window not focused");
});

test("the companion never guesses between tabs and never returns a non-web address", () => {
  assert.deepEqual(selectActiveTab([]), { ok: false, reason: "no_active_tab" });
  assert.deepEqual(selectActiveTab([tab("https://a.example/", false)]), { ok: false, reason: "no_active_tab" });
  assert.deepEqual(selectActiveTab([tab("https://a.example/", true, false), tab("https://b.example/", true, false)]), { ok: false, reason: "ambiguous" });
  assert.deepEqual(selectActiveTab([tab("https://a.example/", true, true), tab("https://b.example/", true, true)]), { ok: false, reason: "ambiguous" });
  for (const url of ["chrome://newtab/", "about:blank", "file:///etc/passwd", "chrome-extension://abc/page.html", "data:text/html,hi"]) {
    assert.deepEqual(selectActiveTab([tab(url, true)]), { ok: false, reason: "not_a_web_page" }, url);
  }
  // A visible start page does not make the companion fall back to a hidden tab.
  assert.deepEqual(selectActiveTab([tab("chrome://newtab/", true), tab("https://hidden.example/", false)]), { ok: false, reason: "not_a_web_page" });
});

test("Chrome is started on its own profile, with a pipe and no network port", () => {
  const args = trendsChromeArgs({ executablePath: "/x/chrome", profileDir: "/p/trends" });
  assert.deepEqual(args, ["--user-data-dir=/p/trends", "--remote-debugging-pipe", "--no-first-run", "--no-default-browser-check"]);
  assert.equal(args.some(arg => /remote-debugging-port|remote-allow-origins|disable-web-security|no-sandbox|disable-site-isolation/.test(arg)), false);
  assert.ok(trendsChromeArgs({ executablePath: "/x/chrome", profileDir: "/p/trends", headless: true }).includes("--headless=new"));
});

/** A pretend Chrome on the other end of the pipe. `pages` is what Target.getTargets lists; `state` is what each page says about itself. */
function fakeChrome(pages: Array<{ targetId: string; url: string; state: 0 | 1 | 2; type?: string }>) {
  const toChrome = new PassThrough(); const fromChrome = new PassThrough();
  const log: Array<{ method: string; sessionId?: string; params?: Record<string, unknown> }> = [];
  let buffer = "";
  toChrome.setEncoding("utf8");
  toChrome.on("data", chunk => {
    buffer += chunk;
    for (let end = buffer.indexOf("\0"); end >= 0; end = buffer.indexOf("\0")) {
      const message = JSON.parse(buffer.slice(0, end)); buffer = buffer.slice(end + 1);
      log.push({ method: message.method, sessionId: message.sessionId, params: message.params });
      let result: unknown = {};
      if (message.method === "Target.getTargets") result = { targetInfos: pages.map(p => ({ targetId: p.targetId, type: p.type ?? "page", url: p.url, title: "SECRET TITLE" })) };
      if (message.method === "Target.attachToTarget") result = { sessionId: `s-${message.params.targetId}` };
      if (message.method === "Runtime.evaluate") result = { result: { value: pages.find(p => `s-${p.targetId}` === message.sessionId)?.state } };
      fromChrome.write(`${JSON.stringify({ id: message.id, result })}\0`);
    }
  });
  return { toChrome, fromChrome, log };
}

test("only visibility and focus are asked of each page, and the address comes from the target list", async () => {
  const chrome = fakeChrome([
    { targetId: "p1", url: "https://www.instagram.com/p/AAAAA/", state: 0 }, { targetId: "p2", url: "https://www.youtube.com/watch?v=abcdefghijk", state: 2 },
    { targetId: "sw", url: "chrome-extension://x/sw.js", state: 2, type: "service_worker" }, { targetId: "p3", url: "https://private.example/inbox", state: 0 },
  ]);
  const pipe = new CdpPipe(chrome.toChrome, chrome.fromChrome);
  const tabs = await readTabStates(pipe);
  assert.deepEqual(tabs.map(t => [t.url, t.visible, t.focused]), [
    ["https://www.instagram.com/p/AAAAA/", false, false], ["https://www.youtube.com/watch?v=abcdefghijk", true, true], ["https://private.example/inbox", false, false]]);
  const methods = new Set(chrome.log.map(entry => entry.method));
  assert.deepEqual([...methods].sort(), ["Runtime.evaluate", "Target.attachToTarget", "Target.detachFromTarget", "Target.getTargets"]);
  const evaluated = chrome.log.filter(entry => entry.method === "Runtime.evaluate");
  assert.equal(evaluated.length, 3, "one tiny check per page, no service worker");
  for (const entry of evaluated) assert.match(String(entry.params?.expression), /^document\.visibilityState === 'visible' \? \(document\.hasFocus\(\) \? 2 : 1\) : 0$/);
  assert.equal(JSON.stringify(tabs).includes("SECRET TITLE"), false, "titles are never read");
  pipe.close();
});

test("a pipe that closes fails every waiting call", async () => {
  const chrome = fakeChrome([]);
  const pipe = new CdpPipe(chrome.toChrome, chrome.fromChrome, 200);
  chrome.fromChrome.end();
  await assert.rejects(pipe.send("Target.getTargets"), /browser_closed/);
  const silent = new CdpPipe(new PassThrough(), new PassThrough(), 30);
  await assert.rejects(silent.send("Target.getTargets"), /cdp_timeout/);
});

test("Send to Trends sends the one selected URL to a fake server, and nothing else", async () => {
  const bodies: unknown[] = [];
  const fetcher = (async (_url: string, init: RequestInit) => { bodies.push(JSON.parse(String(init.body))); return Response.json({ contenderId: "3f1b6c52-0e0a-4d3f-9a39-1d0f7a9b6c11", created: true, state: "new" }); }) as unknown as typeof fetch;
  const api = createTrendsDeviceApi({ origin: "https://estio.co", token: `studio_device_${"a".repeat(43)}` }, { fetcher });
  const chrome = fakeChrome([
    { targetId: "p1", url: "https://www.tiktok.com/@someone/video/7000000000000000001", state: 0 }, { targetId: "p2", url: "https://www.youtube.com/watch?v=abcdefghijk&utm_source=x", state: 2 }, { targetId: "p3", url: "https://mail.example/private", state: 0 },
  ]);
  const pipe = new CdpPipe(chrome.toChrome, chrome.fromChrome);
  const result = await sendToTrends({ api, activeTab: async () => selectActiveTab(await readTabStates(pipe)), newKey: () => "3f1b6c52-0e0a-4d3f-9a39-1d0f7a9b6c12" }, {});
  assert.equal(result.ok, true);
  assert.deepEqual(bodies, [{ url: "https://www.youtube.com/watch?v=abcdefghijk&utm_source=x", requestKey: "3f1b6c52-0e0a-4d3f-9a39-1d0f7a9b6c12" }]);
  pipe.close();
});

// ---- A real browser ---------------------------------------------------------------------------------------------------------
// System Chrome, headless, a temporary profile folder and a local page. Skipped without Chrome. Never touches the user's own profile.
test("real Chrome: two tabs open, only the active tab's URL reaches the fake server", { timeout: 60_000 }, async t => {
  const realChrome = process.env.STUDIO_SKIP_REAL_CHROME === "1" ? null : await findTrendsChrome();
  if (!realChrome) { t.skip("Google Chrome is not installed (or STUDIO_SKIP_REAL_CHROME=1): the real-browser check did not run."); return; }
  const profile = mkdtempSync(join(process.platform === "darwin" ? "/tmp" : tmpdir(), "estio-tb-"));
  const pages = createServer((request, response) => { response.setHeader("content-type", "text/html"); response.end(`<!doctype html><title>page ${request.url}</title><p>secret page body ${request.url}`); });
  await new Promise<void>(resolve => pages.listen(0, "127.0.0.1", resolve));
  const port = (pages.address() as { port: number }).port;
  const received: Array<{ url: string; requestKey: string; authorization: string | null }> = [];
  const server = createServer((request, response) => {
    let text = "";
    request.on("data", chunk => { text += chunk; });
    request.on("end", () => {
      received.push({ ...JSON.parse(text), authorization: request.headers.authorization ?? null });
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ contenderId: "3f1b6c52-0e0a-4d3f-9a39-1d0f7a9b6c11", created: true, state: "new" }));
    });
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const serverPort = (server.address() as { port: number }).port;
  const browser = launchTrendsBrowser({ executablePath: realChrome, profileDir: profile, headless: true, startUrl: `http://127.0.0.1:${port}/first` });
  try {
    // The first page loads, then a second, unrelated tab opens and becomes the active one.
    const open = await openSecondTab(browser, `http://127.0.0.1:${port}/second-private-tab`);
    assert.equal(open, true, "the second tab opened");
    const active = await waitFor(async () => { const tab = await browser.activeTab(); return tab.ok ? tab : null; });
    assert.deepEqual(active, { ok: true, url: `http://127.0.0.1:${port}/second-private-tab` });
    // The send path, with the local http check relaxed for this fixture only: the tab the companion selected is the one URL that is sent.
    const api = createTrendsDeviceApi({ origin: `http://127.0.0.1:${serverPort}`, token: `studio_device_${"b".repeat(43)}` });
    const result = await sendToTrends({ api, activeTab: () => browser.activeTab(), check: raw => ({ ok: true, url: String(raw) }) }, {});
    assert.equal(result.ok, true);
    assert.equal(received.length, 1);
    assert.deepEqual(Object.keys(received[0]).sort(), ["authorization", "requestKey", "url"], "a URL and a request key only");
    assert.equal(received[0].url, `http://127.0.0.1:${port}/second-private-tab`, "the selected tab, not the first one");
    assert.equal(JSON.stringify(received).includes("/first"), false, "the other tab is never sent");
    assert.equal(JSON.stringify(received).includes("secret page body"), false, "page content is never sent");
    // The production check refuses this http tab before anything leaves the Mac.
    const refused = await sendToTrends({ api, activeTab: async () => browser.activeTab() }, {});
    assert.deepEqual(refused, { ok: false, reason: "not_https" });
    assert.equal(received.length, 1, "nothing was sent for the refused tab");
  } finally {
    await browser.close();
    await new Promise<void>(resolve => pages.close(() => resolve()));
    await new Promise<void>(resolve => server.close(() => resolve()));
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

async function waitFor<T>(read: () => Promise<T | null>, attempts = 40): Promise<T | null> {
  for (let i = 0; i < attempts; i++) { const value = await read(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 250)); }
  return null;
}
/** Opens a second tab through the same pipe the companion would hold. The test owns the browser, so it may. */
async function openSecondTab(browser: ReturnType<typeof launchTrendsBrowser>, url: string): Promise<boolean> {
  const control = browser.__pipe;
  if (!control) return false;
  await waitFor(async () => (await browser.activeTab()).ok ? true : null);
  await control.send("Target.createTarget", { url });
  return true;
}
