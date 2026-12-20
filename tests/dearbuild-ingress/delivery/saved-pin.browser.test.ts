import assert from "node:assert/strict";
import { createSecretKey, randomBytes, randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";
import { NextRequest } from "next/server";
import { chromium, type Page } from "playwright";
import { cookiePrefix } from "../../../lib/auth/dearbuild-review-http";
import { body, endpoint, locationId, member, origin, reviewFixture } from "../../../lib/build/review-authority.test.fixture";
import type { ReadLaunchAdmission } from "../../../lib/build/review-launch-evidence";
import { bundleFiles, pageStyles } from "../../dearbuild-picker/review-page-bundle";
import { loopback } from "./loopback.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const workspace = "/dearbuild", library = "/studio/library", memory = "/api/build/product-memory";
const page = { path: library, searchParams: {}, view: "sources", locationId,
  access: { app: "estio", locationId, userId: "clerk", role: "ADMIN" } } as const;
const serving = { revision: "a".repeat(40), buildId: "fixture", fingerprint: "b".repeat(64),
  slot: "blue", at: "2026-12-20T13:00:00.123456+00:00" } as const;
const selection = { kind: "element", placement: { key: "studio.library.add-source", version: 1,
  routeTemplate: library, viewportClass: "wide", position: { x: 0.3, y: 0.65 } } };
const header = '[data-dearbuild-placement="studio.library.add-source"]';
const startup = ["recent-review-notes", "read-review-note", "begin", "form", "collect", "issue", "exchange",
  "check", "read-review-note", "check", "read-review-note", "check"];
const markers = (tab: Page) => tab.locator("[data-review-marker]");
const transfers = (tab: Page) => tab.evaluate(() => Number(document.body.dataset.transfers || 0));

async function marked(tab: Page) {
  await tab.waitForFunction(({ header, position }) => {
    const rect = document.querySelector(header)?.getBoundingClientRect();
    const pin = document.querySelector("[data-review-marker]")?.getBoundingClientRect();
    return rect && pin && Math.abs(pin.x + pin.width / 2 - rect.x - rect.width * position.x) < 1 &&
      Math.abs(pin.y + pin.height / 2 - rect.y - rect.height * position.y) < 1;
  }, { header, position: selection.placement.position });
  assert.equal(await markers(tab).count(), 1);
  assert.equal(await tab.locator("textarea").count(), 0);
}

async function disposed(tab: Page) {
  await tab.waitForFunction(() => document.title === "Disposed" &&
    !document.querySelector('[data-review-marker], [role="dialog"], [inert]'));
}

test("locate a saved Library pin through owner history and reserved Review", { skip: !bin }, async t => {
  const network = t.mock.method(globalThis, "fetch", async () => assert.fail("External lookup"));
  const { request, sql, db, authority, admin } = await reviewFixture(t, bin!);
  assert.equal(sql("-Atc", "SHOW listen_addresses").toString().trim(), "");
  sql("-c", member + '; UPDATE "BuildProjectMember" SET role=\'OWNER\'');
  for (const name of ["DEARBUILD_OWNER_MEMORY_ENABLED", "DEARBUILD_REVIEW_ENABLED"]) {
    const previous = process.env[name];
    t.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous; });
    process.env[name] = "1";
  }
  const { POST } = await import("../../../app/api/build/product-memory/route");
  const { handleReviewPost } = await import("../../../lib/build/review-post");
  const { reviewNoteColumns } = await import("../../../lib/build/review-note-storage");
  const original = { eventId: randomUUID(), comment: "PRIVATE_OBSERVATION 📝", goal: "PRIVATE_GOAL", selection };
  const data = reviewNoteColumns(Buffer.from(JSON.stringify(original)), { projectId: "estio-pilot",
    reviewerId: admin.internalUserId, editionKey: "estio", origin, environment: "production",
    sessionVerifier: randomBytes(32).toString("hex"), release: serving });
  assert.ok(data);
  const saved = await db.buildReviewNote.create({ data });
  const control = await db.buildControl.findMany();
  const key = createSecretKey(randomBytes(32));
  const common = { origin, serving, method: "POST", routeTemplate: library, view: "saved-sources",
    generation: randomBytes(16).toString("hex"), open: true } as const;
  const dir = "tests/dearbuild-ingress/delivery/saved-pin-";
  const files = await bundleFiles(false, { owner: dir + "owner.fixture.tsx", main: dir + "library.fixture.tsx" });
  const css = await pageStyles();
  const failures: string[] = [], actions: string[] = [];
  const privateData = new RegExp("PRIVATE_OBSERVATION|PRIVATE_GOAL|" + original.eventId);
  let scenario = "", reads = 0;
  let delay: ((action: string) => Promise<void>) | undefined;
  const reply = (type: string, value: string) => ({ status: 200, body: Buffer.from(value),
    headers: { "content-type": type + ";charset=utf-8", "cache-control": "private, no-store" } });
  const server = await loopback(t, async (path, method, h, bytes) => {
    if (privateData.test(path + JSON.stringify(h)) || (path !== memory && privateData.test(bytes.toString())))
      failures.push("private request");
    if (method === "GET") {
      const file = files.get(origin + path);
      if (file) return reply("text/javascript", file);
      if (path === workspace) return reply("text/html", '<!doctype html><main></main><button id="change">Change</button>' +
        '<button id="reopen">Reopen</button><script type="module" src="/owner.js"></script>');
    }
    if (method !== "POST" || ![memory, library, "/api/build/review"].includes(path)) {
      failures.push("unexpected route");
      throw new Error("Offline");
    }
    const headers = { "x-studio-tenant": null, ...h, "x-forwarded-host": "estio.co", "x-forwarded-proto": "https" };
    const req = request({ url: origin + path, headers, body: new Uint8Array(bytes) });
    const action = path === library ? "form" : path === memory ? JSON.parse(bytes.toString()).action : h["x-dearbuild-review-action"];
    actions.push(action);
    if (path === memory) {
      if (action === "read-review-note") reads++;
      if (h.referer !== origin + workspace || ![JSON.stringify({ action: "recent-review-notes" }),
        JSON.stringify({ action: "read-review-note", eventId: original.eventId })].includes(bytes.toString())) {
        failures.push("unexpected history request");
        throw new Error("Denied");
      }
      if (scenario === "revoked" && reads === 2) sql("-c", 'UPDATE "BuildProjectMember" SET "revokedAt"=now()');
      const response = await POST(new NextRequest(req));
      if (response.status !== (scenario === "revoked" && reads === 2 ? 403 : 200) ||
          response.headers.get("cache-control") !== "private, no-store") failures.push("history response");
      let value = await response.text();
      if (reads === 2 && ["moved", "rounded", "wrong id"].includes(scenario)) {
        const detail = JSON.parse(value);
        if (scenario === "wrong id") detail.eventId = randomUUID();
        else detail.selection.placement.position.x = scenario === "moved" ? 0.4 : 0.3001;
        value = JSON.stringify(detail);
      }
      if (reads > 1) await delay?.(action);
      return { status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(value) };
    }
    const read: ReadLaunchAdmission = async (_, tx) => {
      if (tx) await tx.$queryRaw`SELECT 1 FROM effects FOR SHARE`;
      if (action === "form") return { ...common, action: "render", originalTarget: library,
        initialDocument: true, rendered: serving, form: bytes.toString("latin1") };
      if (action === "begin" || action === "cancel" || action === "collect" || action === "exchange")
        return { ...common, action, originalTarget: "/api/build/review" };
      return null;
    };
    if (action === "form") {
      const id = await authority.renderLibraryReviewLaunch(page, { key, read });
      if (!id) throw new Error("No render");
      return reply("text/html", `<!doctype html><meta name="viewport" content="width=device-width"><style>${css}</style>
        <body data-render="${id}" ${scenario === "stale" ? "data-stale" : ""}><div data-app-shell></div>
        <script type="module" src="/main.js"></script>`);
    }
    if (!["begin", "collect", "issue", "exchange", "check", "end"].includes(action) ||
        (!["begin", "collect"].includes(action) && bytes.toString() !== body)) failures.push("unexpected Review action");
    const response = await handleReviewPost(req, { mode: "reserved", key, read });
    if (response.status !== (action === "collect" ? 200 : 204)) failures.push(action);
    await delay?.(action);
    return { status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) };
  });
  const browser = await chromium.launch({ channel: "chrome", proxy: { server }, args: [
    "--disable-gpu", "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
  ] });
  t.after(() => browser.close());

  async function fixture(t: TestContext, mode = "") {
    actions.length = reads = 0;
    scenario = mode;
    delay = undefined;
    const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block",
      viewport: { width: 1280, height: 844 }, reducedMotion: "reduce" });
    context.setDefaultTimeout(7500);
    t.after(() => context.close());
    context.on("page", tab => {
      tab.on("pageerror", e => failures.push(e.name));
      tab.on("console", msg => { if (privateData.test(msg.text())) failures.push("private log"); });
      tab.on("request", req => {
        if (req.url() === origin + memory && tab.url() !== origin + workspace) failures.push("history outside owner");
      });
    });
    await context.addCookies([{ name: "active_location_id", value: locationId, url: origin, secure: true, httpOnly: true }]);
    // Window messages are limited to the public handshake. The owner port
    // sends only seed, selector and the exact placement. Never log the bytes.
    await context.addInitScript(() => {
      window.addEventListener("message", event => {
        if (event.source === window || !event.source) return;
        const key = location.pathname === "/dearbuild" ? "hello" : "challenge";
        if (event.data?.type !== "dearbuild.library.v1" || Object.keys(event.data).length !== 2 ||
            !/^[a-f0-9]{64}$/.test(event.data[key])) throw new Error("Unexpected window message");
      });
    });
    const owner = await context.newPage();
    await owner.addInitScript(expected => {
      const send = MessagePort.prototype.postMessage;
      MessagePort.prototype.postMessage = function(value, options?: StructuredSerializeOptions | Transferable[]) {
        if (typeof value === "string" && !/^(?:[a-f0-9]{64}|[a-f0-9]{32})$/.test(value))
          throw new Error("Unexpected port message");
        if (value && typeof value === "object") {
          if (JSON.stringify(value) !== expected || location.pathname !== "/dearbuild") throw new Error("Unexpected payload");
          document.body.dataset.transfers = String(1 + Number(document.body.dataset.transfers || 0));
        }
        Reflect.apply(send, this, [value, options]);
      };
    }, JSON.stringify(selection));
    await owner.goto(origin + workspace);
    const open = async () => {
      await owner.locator("main button:enabled").waitFor();
      const [tab] = await Promise.all([owner.waitForEvent("popup"), owner.getByRole("button", { name: "Locate" }).press("Enter")]);
      await tab.waitForURL(origin + library);
      return tab;
    };
    return { owner, open, context };
  }

  await t.test("one transfer, rename, resize, overlapping pauses, fresh checks and one End", async t => {
    const { owner, open, context } = await fixture(t);
    const tab = await open();
    await marked(tab);
    assert.deepEqual(actions, startup);
    const point = await markers(tab).boundingBox();
    assert.ok(point);
    await tab.mouse.click(point.x + point.width / 2, point.y + point.height / 2);
    assert.deepEqual(await tab.getByRole("dialog").evaluateAll(nodes => nodes.map(n => n.getAttribute("aria-label"))),
      ["Saved Library placement"]);
    await tab.locator(header).evaluate(button => { button.textContent = "Import a video or file"; });
    await tab.setViewportSize({ width: 390, height: 844 });
    await marked(tab);
    await owner.evaluate(() => window.revalidate(true));
    await tab.evaluate(() => window.revalidate(true));
    await tab.getByText("Checking Review access…").waitFor();
    assert.equal(await markers(tab).count(), 0);
    await owner.evaluate(() => window.revalidate(false));
    assert.deepEqual(actions, startup);
    await tab.evaluate(() => window.revalidate(false));
    await marked(tab);
    assert.equal(await transfers(owner), 1);
    const end = tab.waitForResponse(r => r.url() === endpoint && r.status() === 204);
    await tab.keyboard.press("Escape");
    await end;
    await disposed(tab);
    assert.deepEqual(actions, [...startup, "read-review-note", "check", "end"]);
    assert.equal(await db.buildReviewTicket.count(), 0);
    assert.ok(!(await context.cookies(endpoint)).some(c => c.name.startsWith(cookiePrefix)));
    assert.ok(await tab.evaluate(() => document.activeElement?.id === "status"));
    for (const doc of [owner, tab]) {
      assert.ok(!privateData.test(await doc.content()));
      assert.ok(await doc.evaluate(async () => !window.name && !document.cookie && !sessionStorage.length &&
        !localStorage.length && !(await indexedDB.databases()).length && !(await caches.keys()).length));
    }
  });

  await t.test("ambiguous target stays detached after Close and fresh detail in this session", async t => {
    const { owner, open } = await fixture(t);
    const tab = await open();
    await marked(tab);
    await tab.locator(header).evaluate(button => button.after(button.cloneNode(false)));
    await tab.getByText(/Reattachment required/).waitFor();
    await owner.waitForFunction(() => document.title === "Reattach");
    await tab.locator(header).last().evaluate(button => button.remove());
    await tab.setViewportSize({ width: 960, height: 844 });
    assert.equal(await markers(tab).count(), 0);
    await tab.getByRole("button", { name: "Close" }).click();
    await disposed(tab);
    await owner.locator("#reopen").click();
    await owner.waitForFunction(() => document.title === "Blocked");
    assert.equal(await transfers(owner), 1);
    assert.equal(actions.filter(action => action === "begin").length, 1);
  });

  for (const mode of ["revoked", "stale", "moved", "rounded", "wrong id"]) {
    await t.test(mode + " blocks transfer", async t => {
      if (mode === "revoked") t.after(() => { sql("-c", 'UPDATE "BuildProjectMember" SET "revokedAt"=NULL'); });
      const { owner, open } = await fixture(t, mode);
      const tab = await open();
      await disposed(tab);
      assert.equal(await transfers(owner), 0);
      assert.deepEqual(actions, startup.slice(0, 9));
    });
  }

  function hold(t: TestContext, action: string, count: number) {
    const started = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
    t.after(() => finish.resolve());
    delay = async name => {
      if (name !== action || reads !== count) return;
      delay = undefined;
      started.resolve();
      await finish.promise;
    };
    return { started: started.promise, release: finish.resolve };
  }

  for (const mode of ["opener", "choice", "document", "Location", "second tab"]) {
    await t.test("late owner reply cannot survive changed " + mode, async t => {
      const { owner, open } = await fixture(t);
      const pending = hold(t, "read-review-note", 2);
      const tab = await open();
      await pending.started;
      if (mode === "opener") await owner.goto(origin + workspace);
      if (mode === "choice") await owner.locator("#change").click();
      if (mode === "document") await tab.evaluate(() => {
        const previous = document.body.dataset.render;
        document.body.dataset.render = "replacement";
        document.body.dataset.render = previous;
      });
      if (mode === "Location") await tab.evaluate(() => { document.body.dataset.moved = "yes"; });
      if (mode === "second tab") {
        await owner.locator("#reopen").click();
        await disposed(tab);
        const second = await open();
        await marked(second);
      }
      pending.release();
      await disposed(tab);
      assert.equal(await transfers(owner), mode === "second tab" ? 1 : 0);
      assert.equal(await markers(tab).count(), 0);
    });
  }

  await t.test("loss during final Check after transfer blocks display", async t => {
    const { owner, open } = await fixture(t);
    const pending = hold(t, "check", 3);
    const tab = await open();
    await pending.started;
    assert.equal(await transfers(owner), 1);
    assert.equal(await markers(tab).count(), 0);
    await owner.evaluate(() => window.revoke());
    pending.release();
    await disposed(tab);
  });

  await t.test("Close during a suspended recheck cannot revive the marker or send End", async t => {
    const { owner, open } = await fixture(t);
    const tab = await open();
    await marked(tab);
    const pending = hold(t, "read-review-note", 4);
    await owner.evaluate(() => { window.revalidate(true); window.revalidate(false); });
    await pending.started;
    await tab.evaluate(() => window.revalidate(true));
    await tab.keyboard.press("Escape");
    pending.release();
    await disposed(tab);
    assert.deepEqual(actions, [...startup, "read-review-note"]);
    assert.equal(await transfers(owner), 1);
  });

  assert.deepEqual(failures, []);
  assert.equal(network.mock.callCount(), 0);
  assert.deepEqual(await db.buildReviewNote.findMany(), [saved]);
  assert.deepEqual(await db.buildControl.findMany(), control);
  assert.deepEqual(await Promise.all([db.buildJob.count(), db.buildTalk.count(), db.buildMemoryEvent.count(),
    db.buildReviewNoteAssociation.count(), db.buildReviewGuidanceConsent.count(), db.buildRoutingInbox.count(),
    db.buildRoutingAttempt.count(), db.buildRoutingReceipt.count(), db.buildNode.count(), db.buildEdge.count(),
    db.buildReviewGuidanceReview.count(), db.buildGuidancePermit.count()]), Array(12).fill(0));
});
