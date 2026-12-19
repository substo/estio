import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { after, before, test, type TestContext } from "node:test";
import { build } from "esbuild";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { chromium, type Browser, type Page, type Route } from "playwright";
import type {} from "./review-note-transport.test.fixture";

const origin = "https://estio.co", launcher = origin + "/dearbuild", library = origin + "/studio/library";
const tenant = origin + "/api/studio/tenant-context", endpoint = origin + "/api/build/review";
const launch = "x-dearbuild-review-launch", actionHeader = "x-dearbuild-review-action";
const headers = { "cache-control": "private, no-store", "content-type": "application/json" };
const recordedAt = "2026-12-19T13:00:00.001Z";
const comment = " Keep Café 📝\nSecond line ", goal = " Keep the goal ";
const startup = ["issue", "exchange", "check"];
let browser: Browser, html: string;

before(async () => {
  const bundle = await build({
    entryPoints: ["tests/dearbuild-picker/review-note-transport.test.fixture.tsx"],
    platform: "browser", bundle: true, write: false, jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
    plugins: [{
      name: "simulated-clerk",
      setup(plugin) {
        plugin.onResolve({ filter: /^@clerk\/nextjs$/ }, args => ({ path: args.path, namespace: "offline" }));
        plugin.onLoad({ filter: /.*/, namespace: "offline" }, () => ({
          contents: "export const useAuth = () => window.delivery.auth, useClerk = () => window.delivery.clerk;",
        }));
      },
    }],
  });
  html = '<!doctype html><meta charset="utf-8"><main></main><aside></aside><script>' +
    bundle.outputFiles[0].text.replaceAll("</script", "<\\/script") + '</script>';
  browser = await chromium.launch({ channel: "chrome", args: [
    "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND", "--no-proxy-server",
  ] });
});
after(async () => browser?.close());

const match = (route: Route) => route.fulfill({ json: { locationId: "private-location", studioUnavailable: false }, headers });
function receipt(route: Route) {
  return JSON.stringify({ eventId: route.request().postDataJSON().eventId, recordedAt });
}
type Respond = (route: Route, action: string, h: Record<string, string>) => Promise<void>;
const allow: Respond = async (route, action) => action === "note"
  ? route.fulfill({ headers, body: receipt(route) })
  : route.fulfill({ status: 204, headers: action === "issue" ? { [launch]: randomBytes(16).toString("hex") } : {} });

async function fixture(t: TestContext, respond: Respond = allow) {
  const context = await browser.newContext({ offline: true, serviceWorkers: "block" });
  context.setDefaultTimeout(5000);
  const actions: string[] = [], notes: Buffer[] = [], failures: string[] = [];
  context.on("page", page => {
    page.on("pageerror", e => failures.push(e.name));
    page.on("console", msg => {
      if (/private-|[a-f0-9]{32}|Café/.test(msg.text())) failures.push("private console output");
    });
  });
  await context.addCookies([{ name: "active_location_id", value: "private-location", url: origin, secure: true, httpOnly: true }]);
  await context.route("**/*", async route => {
    const req = route.request();
    if (req.isNavigationRequest() && [launcher, library].includes(req.url())) {
      return route.fulfill({ contentType: "text/html", body: html });
    }
    if (req.url() === tenant && req.method() === "GET") return match(route);
    if (req.url() !== endpoint || req.method() !== "POST") {
      if (!req.url().endsWith("/favicon.ico")) failures.push("unexpected request");
      return route.abort();
    }
    const h = await req.allHeaders(), action = h[actionHeader];
    actions.push(action);
    if (action === "note") {
      notes.push(req.postDataBuffer()!);
      assert.ok(req.frame().url() === library && h.referer === library && h.origin === origin &&
        h["content-type"] === "application/json" && h["x-studio-tenant"] === "private-location" &&
        /^[a-f0-9]{64}$/.test(h["x-dearbuild-review-proof"]) && /^[a-f0-9]{32}$/.test(h[launch]));
    }
    await respond(route, action, h);
  });
  t.after(async () => {
    try {
      for (const page of context.pages()) {
        assert.ok(await page.evaluate(() => window.delivery.private && !navigator.onLine && !localStorage.length &&
          !sessionStorage.length && !window.name && !document.cookie && !document.body.innerText.includes("private-")));
      }
      assert.deepEqual(failures, []);
    } finally { await context.close(); }
  });
  const page = await context.newPage();
  await page.goto(launcher);
  async function open() {
    const [tab] = await Promise.all([page.waitForEvent("popup"), page.getByRole("button").click()]);
    await tab.waitForFunction(() => window.delivery.ready);
    await tab.getByRole("textbox", { name: "Comment" }).fill(comment);
    await tab.getByRole("textbox", { name: "Goal (optional)" }).fill(goal);
    assert.ok(await page.evaluate(() => !window.delivery.ready && !window.delivery.attempts && !window.delivery.saved.length));
    return tab;
  }
  return { page, open, actions, notes };
}

const submit = (tab: Page) => tab.getByRole("button", { name: "Save comment" }).click();
const retry = (tab: Page) => tab.getByRole("button", { name: "Try again" });
async function focus(page: Page) {
  const held = Promise.withResolvers<Route>();
  await page.route(tenant, route => held.resolve(route), { times: 1 });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  return held.promise;
}
async function resumed(tab: Page) {
  await tab.waitForFunction(() => window.delivery.suspensions.length === 2);
  assert.deepEqual(await tab.evaluate(() => window.delivery.suspensions), [true, false]);
}
async function stopped(tab: Page) {
  await tab.waitForFunction(() => window.delivery.stopped);
  await tab.getByRole("dialog").waitFor({ state: "detached" });
  assert.equal(await tab.evaluate(() => window.delivery.saved.length), 0);
}

test("only explicit valid saves send, and an ambiguous response needs the same prepared bytes", async t => {
  const invalid = [
    { ...headers, "cache-control": "no-store" }, { ...headers, "cache-control": "public, private, no-store" },
    { ...headers, "content-type": "text/plain" }, { ...headers, [launch]: "a".repeat(32) },
  ];
  const badBodies = [
    (s: string) => s.replace(recordedAt, "2026-02-31T13:00:00.001Z"),
    (s: string) => s.replace(recordedAt, "2026-12-19T13:00:00Z"),
    (s: string) => s.replace(/"eventId":"[^"]+"/, '"eventId":"other"'),
    (s: string) => '{"extra":true,' + s.slice(1),
    (s: string) => '{"eventId":"duplicate",' + s.slice(1),
    (s: string) => s.padEnd(65537),
    (s: string) => Buffer.concat([Buffer.from(s), Buffer.from([255])]),
  ];
  let count = 0;
  const { open, actions, notes } = await fixture(t, async (route, action, h) => {
    if (action !== "note") return allow(route, action, h);
    const i = count++;
    if (i < invalid.length) return route.fulfill({ headers: invalid[i], body: receipt(route) });
    const corrupt = badBodies[i - invalid.length];
    if (corrupt) return route.fulfill({ headers, body: corrupt(receipt(route)) });
    if (i === invalid.length + badBodies.length) return route.fulfill({ status: 201, headers, body: receipt(route) });
    return allow(route, action, h);
  });
  const tab = await open();
  assert.ok(await tab.evaluate(() => window.delivery.probe()));
  assert.deepEqual(actions, startup);
  await submit(tab);
  for (let i = 1; i <= invalid.length + badBodies.length + 1; i++) {
    await retry(tab).waitFor();
    assert.equal(notes.length, i);
    assert.ok(notes.at(-1)!.equals(notes[0]));
    assert.equal(await tab.evaluate(() => window.delivery.saved.length), 0);
    await retry(tab).press("Enter");
  }
  await tab.getByText("Comment saved.").waitFor();
  assert.equal(notes.length, invalid.length + badBodies.length + 2);
  assert.ok(notes.every(note => note.equals(notes[0])));
  assert.deepEqual(actions, [...startup, ...notes.flatMap(() => ["check", "note"])]);
});

for (const stage of ["check", "note"]) {
  test("a late " + stage + " success cannot cross a matching pause", async t => {
    const held = Promise.withResolvers<Route>();
    let waiting = false;
    const { page, open, notes, actions } = await fixture(t, async (route, action, h) => {
      if (waiting && action === stage) { waiting = false; return held.resolve(route); }
      await allow(route, action, h);
    });
    const tab = await open();
    waiting = true;
    await submit(tab);
    const pending = await held.promise;
    const pause = await focus(page);
    await match(pause);
    await resumed(tab);
    await allow(pending, stage, {});
    await retry(tab).waitFor();
    assert.equal(notes.length, stage === "check" ? 0 : 1);
    assert.equal(await tab.evaluate(() => window.delivery.saved.length), 0);
    await retry(tab).press("Enter");
    await tab.getByText("Comment saved.").waitFor();
    assert.deepEqual(actions.slice(-2), ["check", "note"]);
    assert.ok(notes.every(note => note.equals(notes[0])));
  });
}

for (const loss of ["capture", "caller", "denial"]) {
  test("no write after losing " + loss + " during the fresh Check", async t => {
    const held = Promise.withResolvers<Route>();
    let checking = false;
    const { open, actions } = await fixture(t, async (route, action, h) => {
      if (checking && action === "check") return held.resolve(route);
      await allow(route, action, h);
    });
    const tab = await open();
    checking = true;
    await submit(tab);
    const request = await held.promise;
    if (loss === "caller") await tab.evaluate(() => window.delivery.unmount());
    if (loss === "capture") await tab.evaluate(() => window.delivery.withdraw());
    await request.fulfill({ status: loss === "denial" ? 403 : 204 });
    if (loss === "denial") await stopped(tab);
    else {
      if (loss === "capture") await retry(tab).waitFor();
      assert.ok(await tab.evaluate(() => window.delivery.end()));
    }
    assert.deepEqual(actions, [...startup, "check", ...(loss === "denial" ? [] : ["end"])]);
  });
}

for (const loss of ["unmount", "exit", "logout", "withdraw", "denied while paused", "disabled"]) {
  test("suppress a delayed receipt on " + loss, async t => {
    const held = Promise.withResolvers<Route>();
    const { page, open, notes } = await fixture(t, async (route, action, h) => {
      if (action === "note") return held.resolve(route);
      await allow(route, action, h);
    });
    const tab = await open();
    await submit(tab);
    const request = await held.promise;
    if (loss === "unmount") await tab.evaluate(() => window.delivery.unmount());
    if (loss === "exit") assert.ok(await tab.evaluate(() => window.delivery.end()));
    if (loss === "logout") await page.evaluate(() => { window.delivery.clerk.isSignedIn = false; window.dispatchEvent(new Event("focus")); });
    if (loss === "withdraw") await tab.evaluate(() => window.delivery.withdraw());
    if (loss === "denied while paused") await focus(tab);
    if (loss === "denied while paused" || loss === "disabled") {
      await request.fulfill({ status: loss === "disabled" ? 404 : 403 });
    } else {
      if (loss !== "withdraw") await tab.waitForFunction(() => window.delivery.aborted === 1);
      await allow(request, "note", {});
    }
    if (loss === "unmount" || loss === "withdraw") {
      if (loss === "withdraw") {
        await retry(tab).press("Enter");
        await tab.waitForFunction(() => window.delivery.attempts === 2);
      }
      assert.ok(await tab.evaluate(() => !window.delivery.saved.length && !window.delivery.stopped));
    } else await stopped(tab);
    assert.equal(notes.length, 1);
  });
}

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("real middleware and note transaction recover one lost receipt after overlapping host checks",
  { skip: !bin }, async t => {
  const network = t.mock.method(globalThis, "fetch", async () => assert.fail("External lookup"));
  const { createRouteMatcher } = await import("@clerk/nextjs/server");
  const { reviewFixture, member, locationId } = await import("../../lib/build/review-authority.test.fixture");
  const { db, sql, request, session } = await reviewFixture(t, bin!);
  sql("-c", member);
  const auth = Object.assign(async () => session, { protect: () => assert.fail("Unexpected page protection") });
  Object.assign(require("@clerk/nextjs/server"), {
    createRouteMatcher,
    clerkMiddleware: (callback: (authContext: typeof auth, req: NextRequest) => Promise<Response>) =>
      (req: NextRequest) => callback(auth, req),
  });
  const saved = process.env.DEARBUILD_REVIEW_ENABLED;
  process.env.DEARBUILD_REVIEW_ENABLED = "1";
  t.after(() => {
    if (saved === undefined) delete process.env.DEARBUILD_REVIEW_ENABLED;
    else process.env.DEARBUILD_REVIEW_ENABLED = saved;
  });
  const { default: middleware, config } = await import("../../middleware");
  const { POST } = await import("../../app/api/build/review/route");
  const { handleReviewPost } = await import("../../lib/build/review-post");
  const captured = { revision: "a".repeat(40), buildId: "fixture", fingerprint: "b".repeat(64),
    at: "2026-12-19T13:00:00.123456+00:00", slot: "blue" } as const;
  const bindings = new Set<string>();
  const receipts: string[] = [];
  let mode: "loss" | "retry" | "other" | "revoked" = "loss";
  const { page, open, notes, actions } = await fixture(t, async (route, action, h) => {
    const note = action === "note";
    // Replay the original bytes with a different tab's real proof, launch and shared cookie jar.
    const bytes = note && mode === "other" ? notes[0] : route.request().postDataBuffer()!;
    // Chrome interception can precede Host and Fetch Metadata. Preserve every supplied header.
    const req = new NextRequest(request({ headers: { host: "estio.co", "sec-fetch-site": "same-origin",
      "sec-fetch-mode": "same-origin", "sec-fetch-dest": "empty", ...h,
      ...(note && mode === "other" ? { "content-length": String(bytes.length) } : {}) },
      body: new Uint8Array(bytes) }));
    assert.ok(unstable_doesMiddlewareMatch({ config, url: req.url }));
    const result = await middleware(req, undefined);
    assert.ok(result && result.status === 200 && !result.headers.has("location") && !req.bodyUsed);
    if (note && mode === "loss") {
      const unconfigured = await POST(req);
      assert.ok(unconfigured.status === 403 && !unconfigured.body && !req.bodyUsed);
      assert.equal(await db.buildReviewNote.count(), 0);
    }
    if (note && mode === "revoked") sql("-c", 'UPDATE "BuildProjectMember" SET "revokedAt"=now()');
    const response = note ? await handleReviewPost(req, async (source, key, scope) => {
      if (source !== req || !source.bodyUsed || scope.locationId !== locationId || scope.reviewerId !== "private-admin") return null;
      bindings.add(key);
      return { routeTemplate: "/studio/library", view: "saved-sources", serving: captured, captured };
    }) : await POST(req);
    const body = await response.text();
    if (note) {
      assert.ok(!response.headers.has("set-cookie") && !response.headers.has(launch));
      if (mode === "other" || mode === "revoked") assert.ok(response.status === 403 && !body);
      else {
        assert.equal(response.status, 200);
        receipts.push(body);
        if (mode === "loss") return route.abort("connectionreset");
      }
    } else assert.equal(response.status, 204);
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body });
  });

  const first = await open(), other = await open();
  await submit(first);
  await retry(first).waitFor();
  const row = await db.buildReviewNote.findFirstOrThrow();
  assert.equal(row.comment, comment);
  assert.equal(row.goal, goal);
  assert.equal(row.placementKey, "studio.library.add-source");
  assert.equal(row.requestFingerprint, createHash("sha256").update(notes[0]).digest("hex"));
  const expected = { eventId: row.eventId, recordedAt: row.recordedAt.toISOString() };
  assert.deepEqual(receipts, [JSON.stringify(expected)]);

  const ownerRead = await focus(page), libraryRead = await focus(first);
  await new Promise(resolve => setTimeout(resolve, 1500));
  await retry(first).press("Enter");
  await first.waitForFunction(() => window.delivery.attempts === 2);
  await match(ownerRead);
  await other.waitForFunction(() => window.delivery.suspensions.length === 2);
  assert.deepEqual(await first.evaluate(() => window.delivery.suspensions), [true]);
  await retry(first).press("Enter");
  await first.waitForFunction(() => window.delivery.attempts === 3);
  await match(libraryRead);
  await resumed(first);
  assert.deepEqual(actions, [...startup, ...startup, "check", "note"]);
  assert.equal(await first.getByRole("textbox", { name: "Comment" }).inputValue(), comment);
  assert.equal(await first.getByRole("textbox", { name: "Goal (optional)" }).inputValue(), goal);
  mode = "retry";
  await retry(first).press("Enter");
  await first.getByText("Comment saved.").waitFor();
  assert.deepEqual(actions.slice(-2), ["check", "note"]);
  assert.ok(notes.length === 2 && notes[0].equals(notes[1]));
  assert.deepEqual(receipts, [JSON.stringify(expected), JSON.stringify(expected)]);
  assert.deepEqual(await first.evaluate(() => window.delivery.saved), [expected]);
  assert.equal(bindings.size, 1);

  mode = "other";
  await submit(other);
  await stopped(other);
  assert.equal(bindings.size, 2);
  assert.ok(await first.evaluate(() => window.delivery.end()));
  const third = await open();
  mode = "revoked";
  await submit(third);
  await stopped(third);
  assert.deepEqual(actions.slice(-2), ["check", "note"]);
  assert.deepEqual(await db.buildReviewNote.findMany(), [row]);
  assert.equal(await db.buildJob.count(), 0);
  assert.equal(await db.buildTalk.count(), 0);
  assert.equal(network.mock.callCount(), 0);
});
