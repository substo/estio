import assert from "node:assert/strict";
import { createSecretKey, randomBytes } from "node:crypto";
import test from "node:test";
import { build } from "esbuild";
import { chromium, type Page } from "playwright";
import { cookiePrefix, launchHeader } from "../../../lib/auth/dearbuild-review-http";
import { body, endpoint, locationId, member, origin, reviewFixture } from "../../../lib/build/review-authority.test.fixture";
import type { ReadLaunchAdmission } from "../../../lib/build/review-launch-evidence";
import { loopback } from "./loopback.fixture";
import type {} from "./reserved.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const workspace = "/dearbuild", library = "/studio/library";
const page = { path: library, searchParams: {}, view: "sources", locationId,
  access: { app: "estio", locationId, userId: "clerk", role: "ADMIN" } } as const;
const serving = { revision: "a".repeat(40), buildId: "fixture", fingerprint: "b".repeat(64),
  slot: "blue", at: "2026-12-20T13:00:00.123456+00:00" } as const;
const title = (tab: Page, expected: string) => tab.waitForFunction(value => document.title === value, expected);

test("offline Chrome reserved launch with injected POST and private PostgreSQL", { skip: !bin }, async t => {
  const network = t.mock.method(globalThis, "fetch", async () => assert.fail("External lookup"));
  const { request, sql, db, authority } = await reviewFixture(t, bin!);
  assert.equal(sql("-Atc", "SHOW listen_addresses").toString().trim(), "");
  sql("-c", member);
  const enabled = "DEARBUILD_REVIEW_ENABLED", previous = process.env[enabled];
  process.env[enabled] = "1";
  t.after(() => { if (previous === undefined) delete process.env[enabled]; else process.env[enabled] = previous; });
  const { handleReviewPost } = await import("../../../lib/build/review-post");
  const key = createSecretKey(randomBytes(32));
  const common = { origin, serving, method: "POST", routeTemplate: library, view: "saved-sources",
    generation: randomBytes(16).toString("hex"), open: true } as const;
  const bundle = await build({ entryPoints: ["tests/dearbuild-ingress/delivery/reserved.fixture.ts"],
    bundle: true, platform: "browser", write: false });
  const html = (content: string) => ({ status: 200, headers: { "content-type": "text/html", "cache-control": "no-store" },
    body: Buffer.from('<!doctype html>' + content + '<script>' + bundle.outputFiles[0].text + '</script>') });
  const actions: string[] = [], failures: string[] = [];
  let scenario = "", firstBegin = "";
  let canceled = Promise.withResolvers<void>();
  let during: ((action: string) => Promise<void>) | undefined;
  let replay: (() => Promise<Response>) | undefined;
  // The framework fixture has a single ambient header snapshot. Run one request at a time.
  const server = await loopback(t, async (path, method, h, bytes) => {
    if (path === workspace && method === "GET") return html('<button disabled>Open</button><button id="cancel">Cancel</button>');
    if (method !== "POST" || (path !== library && origin + path !== endpoint)) throw new Error("Unexpected route");
    const headers = { "x-studio-tenant": null, ...h, "x-forwarded-host": "estio.co", "x-forwarded-proto": "https" };
    const source = bytes.toString("latin1");
    const action = path === library ? "form" : h["x-dearbuild-review-action"];
    actions.push(action);
    const read: ReadLaunchAdmission = async (_, tx) => {
      if (tx) await tx.$queryRaw`SELECT 1 FROM effects FOR SHARE`;
      if (action === "form") return { ...common, action: "render", originalTarget: library,
        initialDocument: true, rendered: serving, form: source };
      if (action === "begin" || action === "cancel" || action === "collect" || action === "exchange")
        return { ...common, action, originalTarget: "/api/build/review" };
      return null;
    };
    if (path === library) {
      request({ headers, body: source, url: origin + library });
      const id = await authority.renderLibraryReviewLaunch(page, { key, read });
      if (!id) throw new Error("No render");
      await during?.(action);
      return html('<main data-render="' + id + '"></main>');
    }
    const post = () => handleReviewPost(request({ headers, body: source }), { mode: "reserved", key, read });
    if (action === "collect") replay = post;
    if (!["begin", "cancel", "collect"].includes(action) && source !== body) failures.push("ticket body");
    const response = await post();
    const repeated = action === "begin" && !!firstBegin;
    if (repeated && (scenario !== "lost" || source !== firstBegin)) failures.push("unexpected Begin");
    if (action === "begin") firstBegin = source;
    const spent = repeated || (action === "cancel" && actions.includes("collect"));
    if (response.status !== (scenario === "revoked" || spent ? 403 : action === "collect" ? 200 : 204)) failures.push(action);
    const fields = Object.fromEntries(response.headers);
    const result = { status: response.status, headers: fields, body: Buffer.from(await response.arrayBuffer()) };
    if (action === "cancel") canceled.resolve();
    await during?.(action);
    if (scenario === "lost" && action === "begin" && !repeated) throw new Error("Drop committed reply");
    if (scenario === "selector" && action === "issue") fields[launchHeader] = "0".repeat(32);
    if (scenario === "oversize" && action === "collect") result.body = Buffer.concat([result.body, Buffer.from("a")]);
    if (scenario === "public" && action === "check") fields["cache-control"] = "public";
    if (scenario === "header" && action === "begin") fields["x-dearbuild-review-document"] = "a".repeat(64);
    return result;
  });
  const browser = await chromium.launch({ channel: "chrome", proxy: { server }, args: [
    "--disable-gpu", "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
  ] });
  t.after(() => browser.close());
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block" });
  context.setDefaultTimeout(5000);
  await context.addCookies([{ name: "active_location_id", value: locationId, url: origin, secure: true, httpOnly: true }]);
  const sessions = async () => (await context.cookies(endpoint)).filter(cookie => cookie.name.startsWith(cookiePrefix));
  async function start(mode: string) {
    actions.length = 0;
    scenario = mode;
    firstBegin = "";
    canceled = Promise.withResolvers<void>();
    await context.clearCookies({ name: /^__Secure-DearBuild-Review-/ });
    const opener = await context.newPage();
    if (mode === "lost") await opener.addInitScript(() => {
      const send = window.fetch;
      window.fetch = (input, init) => {
        if (new Headers(init?.headers).get("x-dearbuild-review-action") === "begin") {
          document.body.dataset.calls = String(1 + Number(document.body.dataset.calls || 0));
        }
        return send(input, init);
      };
    });
    await opener.goto(origin + workspace);
    const [tab] = await Promise.all([opener.waitForEvent("popup"), opener.getByText("Open").click()]);
    return { opener, tab };
  }
  const stages = ["begin", "form", "collect", "issue", "exchange", "check"];
  await t.test("one native attempt, port delivery, Check, pause, replay denial and single End", async () => {
    const { opener, tab } = await start("session");
    await title(tab, "Checked");
    assert.deepEqual(actions, stages);
    assert.ok(replay && (await replay()).status === 403);
    assert.equal((await sessions()).length, 1);
    await opener.getByText("Open").click();
    await opener.evaluate(() => window.revalidate(true));
    await title(tab, "Paused");
    assert.equal(await tab.evaluate(() => window.session!.check()), false);
    await opener.evaluate(() => window.revalidate(false));
    await title(tab, "Checked");
    assert.ok(await tab.evaluate(() => window.session!.check()));
    assert.ok(await tab.evaluate(() => window.session!.end()));
    assert.equal(await tab.evaluate(() => window.session!.end()), false);
    await title(tab, "Stopped");
    assert.deepEqual(actions, [...stages, "check", "end"]);
    assert.equal((await sessions()).length, 0);
    assert.equal(await db.buildReviewTicket.count(), 0);
  });
  await t.test("a different same-origin tab cannot claim the handshake", { timeout: 10000 }, async () => {
    const held = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
    during = async action => { if (action === "form") { held.resolve(); await release.promise; } };
    try {
      const { opener, tab } = await start("decoy");
      await held.promise;
      const [decoy] = await Promise.all([opener.waitForEvent("popup"), opener.evaluate(() => { window.open("", "_blank"); })]);
      await decoy.evaluate(() => {
        addEventListener("message", () => { document.title = "Unexpected"; });
        window.opener.postMessage({ type: "dearbuild.library.v1", hello: "f".repeat(64) }, "https://estio.co");
      });
      release.resolve();
      await title(tab, "Checked");
      assert.equal(await decoy.title(), "");
      assert.deepEqual(actions, stages);
      assert.ok(await tab.evaluate(() => window.session!.end()));
      await decoy.close();
    } finally { during = undefined; release.resolve(); }
  });
  for (const reason of ["lost", "header"]) {
    await t.test(reason + " Begin response cancels once without a form", { timeout: 9000 }, async () => {
      const { opener } = await start(reason);
      await title(opener, "Stopped");
      await canceled.promise;
      if (reason === "lost") {
        // Chrome may resend once on a stale pooled connection. Only one fetch
        // is allowed and the server must reject any duplicate identical bytes.
        assert.equal(await opener.locator("body").getAttribute("data-calls"), "1");
        assert.ok(["begin,cancel", "begin,begin,cancel"].includes(actions.join()));
      } else assert.deepEqual(actions, ["begin", "cancel"]);
    });
  }
  for (const [mode, count] of [["oversize", 3], ["selector", 4], ["public", 6]] as const) {
    await t.test("terminal malformed response: " + mode, async () => {
      const { tab } = await start(mode);
      await title(tab, "Denied");
      assert.deepEqual(actions, stages.slice(0, count));
    });
  }
  for (const loss of ["revalidation", "revocation", "navigation", "cancel"]) {
    await t.test("in-flight collection stops on " + loss, { timeout: 9000 }, async () => {
      const held = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
      during = async action => { if (action === "collect") { held.resolve(); await release.promise; } };
      try {
        const { opener, tab } = await start(loss);
        await held.promise;
        if (loss === "revalidation") await opener.evaluate(() => { window.revalidate(true); window.revalidate(false); });
        if (loss === "revocation") await tab.evaluate(() => window.revoke());
        if (loss === "navigation") await tab.evaluate(() => {
          history.pushState(null, "", "#away");
          history.replaceState(null, "", "/studio/library");
        });
        if (loss === "cancel") await opener.getByText("Cancel").click();
        release.resolve();
        await title(tab, "Denied");
        await title(opener, "Stopped");
        if (loss === "cancel" || loss === "revalidation") await canceled.promise;
        assert.deepEqual(actions.filter(action => action !== "cancel"), stages.slice(0, 3));
        assert.ok(replay && (await replay()).status === 403);
      } finally { during = undefined; release.resolve(); }
    });
  }
  await t.test("expiry and server revocation stop later Check and End", async () => {
    const expired = await start("expired");
    await title(expired.tab, "Checked");
    await expired.tab.evaluate(() => { const now = Date.now(); Date.now = () => now + 601000; });
    assert.equal(await expired.tab.evaluate(() => window.session!.check()), false);
    assert.deepEqual(actions, stages);
    const { tab } = await start("live");
    await title(tab, "Checked");
    sql("-c", 'UPDATE "BuildProjectMember" SET "revokedAt"=now()');
    scenario = "revoked";
    assert.equal(await tab.evaluate(() => window.session!.check()), false);
    assert.equal(await tab.evaluate(() => window.session!.end()), false);
    await title(tab, "Stopped");
    assert.deepEqual(actions, [...stages, "check"]);
  });
  assert.deepEqual(failures, []);
  assert.equal(network.mock.callCount(), 0);
});
