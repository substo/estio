import assert from "node:assert/strict";
import { createHash, createSecretKey, randomBytes, randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";
import { NextRequest } from "next/server";
import { chromium, type Page } from "playwright";
import { cookiePrefix, launchHeader } from "../../../lib/auth/dearbuild-review-http";
import { endpoint, locationId, member, origin, reviewFixture } from "../../../lib/build/review-authority.test.fixture";
import { reviewNoteDetail } from "../../../lib/build/review-history-api";
import type { ReadLaunchAdmission, ReservedNoteEvidence } from "../../../lib/build/review-launch-evidence";
import { bundleFiles, pageStyles } from "../../dearbuild-picker/review-page-bundle";
import { loopback } from "./loopback.fixture";
import type {} from "./reserved.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const workspace = "/dearbuild", library = "/studio/library";
const page = { path: library, searchParams: {}, view: "sources", locationId,
  access: { app: "estio", locationId, userId: "clerk", role: "ADMIN" } } as const;
const publication = { revision: "a".repeat(40), buildId: "fixture", fingerprint: "b".repeat(64),
  slot: "blue", at: "2026-12-20T13:00:00.123456+00:00" } as const;
const target = { origin, routeTemplate: library, view: "saved-sources" } as const;
const startup = ["begin", "form", "collect", "issue", "exchange", "check", "check", "check"];
const pickerCode = /Select a highlighted control|Could not prepare the comment|function createLibraryReviewTransport/;
const button = (tab: Page, name: string) => tab.getByRole("button", { name, exact: true });
const calls = (tab: Page) => tab.evaluate(() => Number(document.body.dataset.notes || 0));

test("reserved Library picker through the private handler and owner history", { skip: !bin }, async t => {
  const network = t.mock.method(globalThis, "fetch", async () => assert.fail("External lookup"));
  const { request, sql, db, authority, select, session } = await reviewFixture(t, bin!);
  assert.equal(sql("-Atc", "SHOW listen_addresses").toString().trim(), "");
  sql("-c", `${member}; UPDATE "BuildProjectMember" SET role='OWNER'`);
  const enabled = "DEARBUILD_REVIEW_ENABLED", memory = "DEARBUILD_OWNER_MEMORY_ENABLED";
  for (const name of [enabled, memory]) {
    const previous = process.env[name];
    t.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous; });
  }
  process.env[enabled] = "1";
  delete process.env[memory];
  const { handleReviewPost } = await import("../../../lib/build/review-post");
  const { captureCorrelation, launchProof } = await import("../../../lib/build/review-document-evidence");
  const key = createSecretKey(randomBytes(32));
  const folder = "tests/dearbuild-ingress/delivery/";
  const files = await bundleFiles(false, { main: folder + "reserved-library.fixture.tsx", opener: folder + "reserved.fixture.ts" });
  const css = await pageStyles();
  const reply = (type: string, value: string) => ({ status: 200, body: Buffer.from(value),
    headers: { "content-type": type + ";charset=utf-8", "cache-control": "private, no-store" } });
  const libraryPage = (render = "", stale = false) => reply("text/html", `<!doctype html><meta name="viewport" content="width=device-width">
    <style>${css}</style><body ${render ? 'data-render="' + render + '"' : ""} ${stale ? "data-stale" : ""}>
    <div data-app-shell></div><script type="module" src="/main.js"></script>`);

  async function fixture(t: TestContext, scenario: string) {
    // Predeclare the exact keyboard capture, draft and event before the browser
    // starts. Only the editor UUID is controlled. No Note input feeds a reader.
    const expected = { eventId: randomUUID(), comment: " Keep Café 📝\nSecond line ", goal: "Keep both sources",
      selection: { kind: "element", placement: { key: "studio.library.add-source", version: 1,
        routeTemplate: library, viewportClass: "wide", position: { x: 0.5, y: 0.5 } } } };
    const exact = Buffer.from(JSON.stringify(expected));
    const requestFingerprint = createHash("sha256").update(exact).digest("hex");
    const generation = randomBytes(16).toString("hex");
    const launch = { ...target, serving: publication, generation, method: "POST", open: true } as const;
    const actions: string[] = [], failures: string[] = [], modules: string[] = [];
    const notes: Buffer[] = [], receipts: Buffer[] = [];
    let binding = "", retry = false, locks = 0;
    const checking = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
    t.after(() => release.resolve());
    const server = await loopback(t, async (path, method, h, bytes) => {
      if (method === "GET") {
        const bundle = files.get(origin + path);
        if (bundle) {
          modules.push(bundle);
          return reply("text/javascript", bundle);
        }
        if (path === workspace) return reply("text/html", '<!doctype html><button disabled>Open</button><button id="cancel">Cancel</button><script type="module" src="/opener.js"></script>');
        if (path === library) return libraryPage();
      }
      if (method !== "POST" || (path !== library && origin + path !== endpoint)) {
        failures.push("unexpected route");
        throw new Error("Offline");
      }
      const action = path === library ? "form" : h["x-dearbuild-review-action"];
      actions.push(action);
      if (h.host !== "estio.co" || h.origin !== origin || !h["content-type"]) failures.push("missing browser headers");
      const headers = { "x-studio-tenant": null, ...h, "x-forwarded-host": "estio.co", "x-forwarded-proto": "https" };
      const req = request({ url: origin + path, headers, body: new Uint8Array(bytes) });
      const read: ReadLaunchAdmission = async (_, tx) => {
        if (tx) await tx.$queryRaw`SELECT 1 FROM effects FOR SHARE`;
        if (action === "form") return { ...launch, action: "render", originalTarget: library,
          initialDocument: true, rendered: publication, form: bytes.toString("latin1") };
        if (action === "begin" || action === "cancel" || action === "collect" || action === "exchange")
          return { ...launch, action, originalTarget: "/api/build/review" };
        return null;
      };
      if (action === "form") {
        const id = await authority.renderLibraryReviewLaunch(page, { key, read });
        if (!id) throw new Error("No render");
        return libraryPage(scenario === "wrong render" ? randomBytes(16).toString("hex") : id, scenario === "stale document");
      }
      const note: ReservedNoteEvidence = {
        async readAdmission(scope, tx) {
          if (scope.locationId !== locationId || scope.reviewerId !== "private-admin") return null;
          if (tx) {
            await tx.$queryRaw`SELECT 1 FROM effects FOR SHARE`;
            locks++;
          }
          return { ...launch, action: "note", originalTarget: "/api/build/review",
            generation: scenario === "generation" ? "0".repeat(32) : generation,
            serving: scenario === "publication" ? { ...publication, at: "2026-12-20T13:00:00.123457+00:00" } : publication };
        },
        async readCapture(input, scope) {
          if (!binding || input !== req || !input.bodyUsed || scope.locationId !== locationId || scope.reviewerId !== "private-admin") return null;
          return { ...target, generation, captured: publication, sessionBinding: binding, requestFingerprint };
        },
      };
      if (action === "note" && scenario === "revoked") sql("-c", 'UPDATE "BuildProjectMember" SET "revokedAt"=now()');
      const deps = { mode: "reserved", key, read } as const;
      const response = await handleReviewPost(req, scenario === "launch only" ? deps : { ...deps, note });
      const fields = Object.fromEntries(response.headers);
      const result = { status: response.status, headers: fields, body: Buffer.from(await response.arrayBuffer()) };
      if (scenario === "replacement" && action === "check" && actions.length === startup.length + 1) {
        checking.resolve();
        await release.promise;
      }
      if (action === "exchange" && response.status === 204) {
        // The simulated observer sees the successful Exchange, never the Note credentials.
        const token = fields["set-cookie"].split("=s.")[1].split(";")[0];
        binding = captureCorrelation(token, launchProof(h[launchHeader], h["x-dearbuild-review-proof"]));
      }
      if (action === "note") {
        notes.push(bytes);
        if (h["x-dearbuild-review-document"] || fields["set-cookie"] || fields[launchHeader]) failures.push("credential");
        if (scenario !== "save") {
          if (response.status !== 403 || result.body.length || (scenario === "launch only" && req.bodyUsed)) failures.push("denial");
        } else {
          if (response.status !== 200 || fields["cache-control"] !== "private, no-store") failures.push("receipt");
          receipts.push(result.body);
          // Drop every transport copy until a distinct, explicit JS retry.
          if (!retry) throw new Error("Drop committed reply");
        }
      } else if (response.status !== (action === "collect" ? scenario === "wrong render" ? 403 : 200 : 204)) failures.push(action);
      return result;
    });
    const browser = await chromium.launch({ channel: "chrome", proxy: { server }, args: [
      "--disable-gpu", "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
    ] });
    t.after(() => browser.close());
    const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block",
      viewport: { width: 1280, height: 844 }, reducedMotion: "reduce" });
    context.setDefaultTimeout(6000);
    context.on("page", tab => {
      tab.on("pageerror", e => failures.push(e.name));
      tab.on("console", msg => { if (/private-|[a-f0-9]{32}|Café/.test(msg.text())) failures.push("private log"); });
    });
    await context.addCookies([{ name: "active_location_id", value: locationId, url: origin, secure: true, httpOnly: true }]);
    await context.addInitScript(() => {
      const send = window.fetch;
      window.fetch = (input, init) => {
        if (new Headers(init?.headers).get("x-dearbuild-review-action") === "note")
          document.body.dataset.notes = String(1 + Number(document.body.dataset.notes || 0));
        return send(input, init);
      };
    });
    const opener = await context.newPage();
    t.after(() => assert.deepEqual(failures, []));
    async function open() {
      await opener.goto(origin + workspace);
      const [tab] = await Promise.all([opener.waitForEvent("popup"), button(opener, "Open").press("Enter")]);
      await tab.waitForURL(origin + library);
      return tab;
    }
    async function edit() {
      const tab = await open();
      await button(tab, "Add source in the Library header").press("Enter");
      const comment = tab.getByRole("textbox", { name: "Comment" });
      const goal = tab.getByRole("textbox", { name: "Goal (optional)" });
      await comment.fill(expected.comment);
      await goal.fill(expected.goal);
      await tab.evaluate(id => {
        const uuid = crypto.randomUUID.bind(crypto);
        crypto.randomUUID = () => { crypto.randomUUID = uuid; return id; };
      }, expected.eventId);
      assert.ok(await tab.evaluate(() => document.querySelector<HTMLElement>("[data-app-shell]")!.inert &&
        document.querySelector('[data-dearbuild-placement="studio.library.add-source"]') instanceof HTMLButtonElement &&
        document.querySelector('[data-review-marker="element"]') && !window.session && !window.name &&
        document.getElementById("status")?.dataset.checks === "2"));
      assert.deepEqual(actions, startup);
      assert.ok(modules.some(code => pickerCode.test(code)));
      return { tab, comment, goal };
    }
    return { opener, actions, notes, receipts, exact, expected, modules, open, edit,
      checking: checking.promise, release: release.resolve, retry: () => { retry = true; }, locks: () => locks };
  }

  async function restored(tab: Page) {
    await tab.getByText("Stopped").waitFor();
    await tab.waitForFunction(() => document.title === "Disposed" && document.activeElement?.id === "status");
    assert.ok(await tab.evaluate(() => {
      const shell = document.querySelector<HTMLElement>("[data-app-shell]")!;
      return !shell.inert && !shell.hasAttribute("aria-live") && !document.querySelector("textarea, [data-review-marker], [role=dialog]") &&
        !document.cookie && !window.name && !sessionStorage.length && !localStorage.length &&
        !/private-|[0-9a-f]{64}|Café/.test(document.documentElement.outerHTML);
    }));
    await button(tab, "Add source").press("Enter");
    await tab.getByRole("dialog").waitFor();
    await tab.keyboard.press("Escape");
  }

  await t.test("ordinary GET has no Review transfer, proof or picker", async t => {
    const { opener, modules, actions } = await fixture(t, "ordinary");
    await opener.goto(origin + library);
    await button(opener, "Add source").waitFor();
    assert.ok(!modules.some(code => pickerCode.test(code) || /dearbuild\.library\.v1|receiveReservedNotes/.test(code)));
    assert.ok(await opener.evaluate(() => !document.body.dataset.render && !document.querySelector("#status") && !window.session));
    assert.deepEqual(actions, []);
  });
  for (const reason of ["wrong render", "stale document"]) {
    await t.test(reason + " stops before picker import without downgrade", async t => {
      const { open, actions, modules } = await fixture(t, reason);
      const tab = await open();
      await tab.getByText("Stopped").waitFor();
      assert.deepEqual(actions, startup.slice(0, reason === "wrong render" ? 3 : 6));
      assert.ok(!modules.some(code => pickerCode.test(code)));
    });
  }
  await t.test("same-URL opener replacement during the editor Check prevents the Note", { timeout: 15000 }, async t => {
    const { opener, edit, actions, checking, release } = await fixture(t, "replacement");
    const { tab } = await edit();
    await button(tab, "Save comment").click();
    await checking;
    await opener.goto(origin + workspace);
    release();
    await restored(tab);
    assert.deepEqual(actions, [...startup, "check"]);
    assert.equal(await calls(tab), 0);
  });
  for (const reason of ["document", "pause"]) {
    await t.test("discard the editor on " + reason, async t => {
      const { opener, edit, actions } = await fixture(t, reason);
      const { tab } = await edit();
      if (reason === "document") await tab.evaluate(() => {
        const id = document.body.dataset.render;
        document.body.dataset.render = "replacement";
        document.body.dataset.render = id;
      });
      if (reason === "pause") {
        await opener.evaluate(() => window.revalidate(true));
        await button(tab, "Cancel").click();
      }
      await restored(tab);
      assert.deepEqual(actions, startup);
    });
  }
  for (const reason of ["capture", "publication", "generation", "revoked", "launch only"]) {
    await t.test("Note denied on " + reason + " after successful Check", async t => {
      if (reason === "revoked") t.after(() => { sql("-c", 'UPDATE "BuildProjectMember" SET "revokedAt"=NULL'); });
      const { actions, edit, notes, exact } = await fixture(t, reason);
      const { tab, goal } = await edit();
      if (reason === "capture") await goal.fill("Different goal");
      await button(tab, "Save comment").click();
      await restored(tab);
      assert.deepEqual(actions, [...startup, "check", "note"]);
      assert.equal(notes[0].equals(exact), reason !== "capture");
      assert.equal(await db.buildReviewNote.count(), 0);
    });
  }

  await t.test("explicit Save, lost reply, overlapping pauses, exact retry, End and original owner history", async t => {
    const { opener, edit, actions, notes, receipts, exact, expected, retry, locks } = await fixture(t, "save");
    const tickets = await db.buildReviewTicket.count();
    const { tab, comment, goal } = await edit();
    assert.equal(await db.buildReviewNote.count(), 0);
    await button(tab, "Save comment").click();
    const again = button(tab, "Try again");
    await again.waitFor();
    const saved = await db.buildReviewNote.findFirstOrThrow();
    assert.equal(saved.eventId, expected.eventId);
    assert.ok(saved.requestFingerprint === createHash("sha256").update(exact).digest("hex"));
    const first = notes.length;
    // A socket drop can exhaust several pooled Chrome connections. Count
    // fetches separately and require every wire copy to be the original.
    assert.equal(await calls(tab), 1);
    assert.ok(first > 0 && notes.every(bytes => bytes.equals(exact)));
    assert.equal(await db.buildReviewNote.count(), 1);
    t.diagnostic(`First Save reached the handler ${first} time(s) from one fetch.`);
    await opener.evaluate(() => window.revalidate(true));
    await tab.evaluate(() => window.revalidate(true));
    await tab.getByText("Checking review access…").waitFor();
    await opener.evaluate(() => window.revalidate(false));
    await comment.evaluate(field => (field as HTMLTextAreaElement).form!.requestSubmit());
    assert.equal(await calls(tab), 1);
    assert.equal(await comment.inputValue(), expected.comment);
    assert.equal(await goal.inputValue(), expected.goal);
    await tab.evaluate(() => window.revalidate(false));
    await again.waitFor();
    assert.equal(await tab.locator("#status").getAttribute("data-checks"), "3");
    assert.equal(notes.length, first);
    assert.equal(await calls(tab), 1);
    retry();
    await again.press("Enter");
    await tab.getByText("Comment saved.").waitFor();
    assert.equal(await calls(tab), 2);
    assert.equal(notes.length, first + 1);
    assert.ok(notes.every(bytes => bytes.equals(exact)) && locks() >= notes.length);
    const recordedAt = saved.recordedAt.toISOString();
    assert.ok(receipts.every(bytes => bytes.toString() === JSON.stringify({ eventId: expected.eventId, recordedAt })));
    assert.equal(await tab.locator("#status").getAttribute("data-saved"), recordedAt);
    const end = tab.waitForResponse(response => response.url() === endpoint && response.status() === 204);
    await button(tab, "Done").press("Enter");
    await end;
    await restored(tab);
    assert.deepEqual(actions, [...startup, "check", ...Array(first).fill("note"), "check", "check", "note", "end"]);
    assert.equal(await db.buildReviewTicket.count(), tickets);
    assert.equal(receipts.length, notes.length);
    assert.ok(!(await tab.context().cookies(endpoint)).some(cookie => cookie.name.startsWith(cookiePrefix)));
    delete process.env[enabled];
    process.env[memory] = "1";
    select();
    session.sessionId = "fresh-owner-session";
    const { POST } = await import("../../../app/api/build/product-memory/route");
    const owner = await POST(new NextRequest(request({ url: origin + "/api/build/product-memory", headers: {
      "x-studio-tenant": null, "sec-fetch-site": "same-origin", "sec-fetch-mode": "same-origin", "sec-fetch-dest": "empty",
      "x-forwarded-host": "estio.co", "x-forwarded-proto": "https",
    }, body: JSON.stringify({ action: "read-review-note", eventId: expected.eventId }) })));
    assert.equal(owner.status, 200);
    assert.equal(owner.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(reviewNoteDetail.parse(await owner.json()), { ...expected, origin, recordedAt,
      edition: "estio", environment: "production", release: { revision: publication.revision, buildId: publication.buildId } });
    assert.equal(await db.buildReviewNote.count(), 1);
    assert.deepEqual(await Promise.all([db.buildJob.count(), db.buildTalk.count(), db.buildMemoryEvent.count(),
      db.buildReviewNoteAssociation.count(), db.buildReviewGuidanceConsent.count(), db.buildRoutingInbox.count(),
      db.buildRoutingAttempt.count(), db.buildRoutingReceipt.count()]), Array(8).fill(0));
  });
  assert.equal(network.mock.callCount(), 0);
});
