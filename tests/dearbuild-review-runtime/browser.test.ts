import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, symlinkSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import type { Page, Response } from "playwright";
import { cookiePrefix, launchHeader } from "../../lib/auth/dearbuild-review-http";
import { endpoint, locationId, origin } from "../../lib/build/review-authority.test.fixture";
import { reviewNoteDetail } from "../../lib/build/review-history-api";
import { bundleFiles, pageStyles } from "../dearbuild-picker/review-page-bundle";
import { template } from "./artifact.fixture";
import { setup } from "./database.fixture";
import { next } from "./runtime.fixture";
import { launch } from "./tunnel.fixture";

const workspace = origin + "/dearbuild", library = origin + "/studio/library";
const action = "x-dearbuild-review-action";
const button = (tab: Page, name: string) => tab.getByRole("button", { name, exact: true });
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const startup = ["begin", "form", "collect", "issue", "exchange", "check", "check", "check"];
const picker = /Select a highlighted control|Could not prepare the comment|function createLibraryReviewTransport/;
const handshake = /dearbuild\.library\.v1|receiveReservedNotes|prepareReservedLibraryReview|x-dearbuild-review-proof/i;

test("offline keyboard Review through Chrome, Caddy and production Next", async t => {
  const { fixture, url, db, ready, prepare } = await setup(t, true);
  const { captureCorrelation, launchProof } = await import("../../lib/build/review-document-evidence");
  const folder = "tests/dearbuild-ingress/delivery/";
  const files = await bundleFiles(false, { main: folder + "reserved-library.fixture.tsx", opener: folder + "reserved.fixture.ts" });
  const assets = Object.fromEntries([...files].map(([path, text]) => [new URL(path).pathname.slice(1), text]));
  assets["page.css"] = await pageStyles();
  fixture.write("assets.json", JSON.stringify(assets));
  fixture.write("studio.json", ready);

  const slot = Number(process.env.REVIEW_BROWSER_SLOT);
  assert.ok(slot === 3001 || slot === 3002);
  await t.test("slot " + slot, async t => {
    const { publication, ticket, open, close } = await prepare(slot);
    const { buildId } = publication;
    await next(t, fixture, slot, url, "reserved");
    const { browser, dropped } = await launch(t, fixture, slot);
    let generation = await open(ticket);
    const controls = await db.buildControl.findMany();
    const wire = () => readFileSync(join(fixture.cwd, "wire"), "utf8").trim().split("\n");
    assert.equal(await db.buildReviewNote.count(), 0);
    t.diagnostic("Chrome " + browser.version());

    async function visit(t: TestContext, userAgent?: string) {
      const context = await browser.newContext({ userAgent, serviceWorkers: "block",
        viewport: { width: 1280, height: 844 }, reducedMotion: "reduce" });
      t.after(() => context.close());
      context.setDefaultTimeout(7500);
      if (userAgent !== "owner") await context.addCookies([
        { name: "active_location_id", value: locationId, url: origin, secure: true, httpOnly: true },
      ]);
      await context.addInitScript(() => {
        const send = window.fetch;
        const calls: string[] = [];
        Object.defineProperty(window, "reviewCalls", { value: calls });
        window.fetch = (input, init) => {
          const action = new Headers(init?.headers).get("x-dearbuild-review-action");
          if (action) calls.push(action);
          return send(input, init);
        };
      });
      const calls = (tab: Page) => tab.evaluate(() => (window as Window & { reviewCalls?: string[] }).reviewCalls);
      const failures: string[] = [], actions: string[] = [], scripts: string[] = [];
      const responses: Response[] = [];
      context.on("page", page => {
        page.on("pageerror", e => failures.push(e.name));
        page.on("console", msg => { if (/private-|[a-f0-9]{32}|Café/.test(msg.text())) failures.push("private log"); });
      });
      context.on("request", req => {
        if (new URL(req.url()).origin !== origin) failures.push("unexpected origin");
        if (req.method() === "POST") actions.push(req.url() === library ? "form" : req.headers()[action] ?? "other");
      });
      context.on("response", res => {
        responses.push(res);
        if (res.request().resourceType() === "script") scripts.push(assets[new URL(res.url()).pathname.split("/").pop()!] ?? "");
      });
      const opener = await context.newPage();
      t.after(() => assert.deepEqual(failures, []));
      return { context, opener, actions, calls, responses, scripts };
    }

    // Inspect the actual transfers, including dynamically loaded chunks. The static
    // bundle names alone do not prove which code reached an ordinary document.
    async function documents(responses: Response[], ordinary: boolean, selector?: string) {
      let main = false, editor = false, receiver = false;
      for (const response of responses) {
        const request = response.request();
        const headers = await request.allHeaders();
        const fields = await response.allHeaders();
        assert.equal(fields["cache-control"], "private, no-store");
        assert.ok(!request.redirectedFrom() && !fields.location && !fields["x-estio-initial-document"]);
        assert.ok(!/[a-f0-9]{32}|Café/.test(request.url() + headers.referer));
        if (response.url() === endpoint) {
          assert.ok(!ordinary && fields["referrer-policy"] === "no-referrer");
          assert.equal(!!fields["set-cookie"], ["issue", "exchange", "end"].includes(headers[action]));
          if (headers[action] === "note") assert.ok(!headers["x-dearbuild-review-document"] && !fields[launchHeader]);
          continue;
        }
        assert.equal(response.status(), 200);
        assert.ok(!headers.cookie?.includes(cookiePrefix) && !fields["set-cookie"]);
        assert.ok(!/x-dearbuild|x-estio-initial-document/i.test(JSON.stringify([headers, fields])));
        const text = await response.text();
        assert.ok(!/[a-f0-9]{64}|Café|Keep both sources/.test(text + JSON.stringify(fields)));
        assert.ok(!selector || !text.includes(selector));
        if (request.resourceType() === "document") {
          if (response.url() === library) {
            const id = text.match(/data-render="([a-f0-9]{32})"/)?.[1];
            assert.equal(!!id, !ordinary);
            assert.ok(text === template.replace("{{render}}", id ? 'data-render="' + id + '"' : ""));
          }
          continue;
        }
        const file = new URL(response.url()).pathname.split("/").pop()!;
        assert.ok(response.url() === origin + "/studio/assets/" + file && assets[file] === text);
        main ||= file === "main.js";
        editor ||= picker.test(text);
        receiver ||= handshake.test(text);
      }
      assert.ok(main && editor === !ordinary && receiver === !ordinary);
    }

    async function ordinaryPage(tab: Page, responses: Response[]) {
      const first = responses.length;
      await tab.goto(library);
      await button(tab, "Add source").waitFor();
      assert.ok(await tab.evaluate(() => !document.body.dataset.render && !document.querySelector("#status") &&
        !document.cookie && !window.name && !sessionStorage.length && !localStorage.length));
      await documents(responses.splice(first), true);
    }

    await t.test("ordinary GET transfers no Review client or proof", async t => {
      const { opener, responses, actions } = await visit(t);
      await ordinaryPage(opener, responses);
      assert.deepEqual(actions, []);
    });

    for (const reason of ["redirect", "acting"]) {
      await t.test(reason + " blocks Begin without navigation or downgrade", async t => {
        fixture.write("wire", "");
        const { opener, calls, responses, scripts } = await visit(t, reason);
        await opener.goto(workspace);
        const cancel = opener.waitForResponse(res => res.request().headers()[action] === "cancel");
        await button(opener, "Open").press("Enter");
        await cancel;
        await opener.waitForFunction(() => document.title === "Stopped");
        assert.deepEqual(await calls(opener), ["begin", "cancel"]);
        assert.deepEqual(wire(), ["begin", "cancel"]);
        assert.deepEqual(responses.filter(res => res.request().method() === "POST").map(res =>
          [res.url() === endpoint, res.status(), !!res.headers().location, res.headers()["cache-control"]]),
          Array(2).fill([true, reason === "redirect" ? 404 : 403, false, "private, no-store"]));
        assert.ok(!scripts.some(text => picker.test(text)));
        assert.equal(await db.buildReviewLaunch.count(), 0);
      });
    }

    await t.test("query variants and Next's slash redirect cannot start a reservation", async t => {
      const { opener, responses } = await visit(t);
      await opener.goto(workspace);
      const results = await opener.evaluate(async tenant => {
        const statuses = [];
        for (const suffix of ["?", "?_rsc=test", "?other=1", "/"]) {
          try {
            const res = await fetch("/api/build/review" + suffix, { method: "POST", mode: "same-origin", redirect: "error",
              headers: { "x-dearbuild-review-action": "begin", "x-studio-tenant": tenant },
              body: "library-v1:" + "a".repeat(64) });
            statuses.push(res.status);
          } catch { statuses.push("blocked"); }
        }
        return statuses;
      }, locationId);
      assert.deepEqual(results, [404, 404, 404, "blocked"]);
      assert.ok(!responses.some(res => res.url() === endpoint || res.request().redirectedFrom()));
      assert.equal(await db.buildReviewLaunch.count(), 0);
    });

    await t.test("concurrent Begin requests cannot exchange responder identities", async t => {
      const { opener } = await visit(t);
      await opener.goto(workspace);
      fixture.write("cross", "");
      t.after(() => unlinkSync(join(fixture.cwd, "cross")));
      const statuses = await opener.evaluate(tenant => Promise.all(["a", "b"].map(async digit => {
        const res = await fetch("/api/build/review", { method: "POST", mode: "same-origin", redirect: "error",
          headers: { "x-dearbuild-review-action": "begin", "x-studio-tenant": tenant },
          body: "library-v1:" + digit.repeat(64) });
        return [res.status, await res.text()];
      })), locationId);
      assert.deepEqual(statuses, [[403, ""], [403, ""]]);
      assert.equal(readFileSync(join(fixture.cwd, "cross"), "utf8"), "swapped\nswapped\n");
      assert.equal(await db.buildReviewLaunch.count(), 0);
    });

    await t.test("stale render supplies no receiver or fallback", async t => {
      const { opener, actions, scripts, calls } = await visit(t);
      fixture.write("rendered.json", JSON.stringify({ ...publication, template, at: "2026-12-20T13:00:00.123457+00:00" }));
      t.after(() => fixture.write("rendered.json", JSON.stringify({ ...publication, template })));
      await opener.goto(workspace);
      const [tab, form] = await Promise.all([opener.waitForEvent("popup"),
        opener.context().waitForEvent("response", res => res.url() === library), button(opener, "Open").press("Enter")]);
      assert.equal(form.status(), 403);
      assert.ok(!form.headers().location && form.headers()["cache-control"] === "private, no-store");
      const cancel = opener.waitForResponse(res => res.request().headers()[action] === "cancel");
      await tab.close();
      assert.equal((await cancel).status(), 204);
      await opener.waitForFunction(() => document.title === "Stopped");
      assert.deepEqual(await calls(opener), ["begin", "cancel"]);
      assert.deepEqual(actions, ["begin", "form", "cancel"]);
      assert.ok(!scripts.some(text => picker.test(text)));
      assert.equal(await db.buildReviewTicket.count(), 0);
    });

    async function edit(t: TestContext) {
      fixture.write("wire", "");
      fixture.write("notes", "");
      // Fix the draft before Chrome even opens. Only Exchange supplies the private correlation.
      const expected = { eventId: randomUUID(), comment: " Keep Café 📝\nSecond line ", goal: "Keep both sources",
        selection: { kind: "element", placement: { key: "studio.library.add-source", version: 1,
          routeTemplate: "/studio/library", viewportClass: "wide", position: { x: 0.5, y: 0.5 } } } };
      const requestFingerprint = hash(JSON.stringify(expected));
      const tickets = await db.buildReviewTicket.count();
      const { context, opener, actions, calls, responses, scripts } = await visit(t);
      const cookies = async () => (await context.cookies(endpoint)).filter(cookie => cookie.name.startsWith(cookiePrefix));
      await opener.goto(workspace);
      const [tab] = await Promise.all([opener.waitForEvent("popup"), button(opener, "Open").press("Enter")]);
      await tab.waitForURL(library);
      await button(tab, "Add source in the Library header").press("Enter");
      assert.deepEqual(actions, startup);
      assert.ok(scripts.some(text => picker.test(text)) && scripts.some(text => handshake.test(text)));
      assert.ok(await tab.evaluate(() => document.querySelector<HTMLElement>("[data-app-shell]")!.inert &&
        document.querySelector('[data-dearbuild-placement="studio.library.add-source"]') instanceof HTMLButtonElement &&
        document.querySelector('[data-review-marker="element"]') && !window.name &&
        document.getElementById("status")?.dataset.checks === "2"));
      const exchange = responses.find(res => res.request().headers()[action] === "exchange")!;
      assert.equal(exchange.status(), 204);
      const headers = await exchange.request().allHeaders();
      const selector = headers[launchHeader];
      assert.ok(/^[89a-f][a-f0-9]{31}$/.test(selector));
      const session = await cookies();
      assert.equal(session.length, 1);
      const [cookie] = session;
      assert.ok(cookie.name === cookiePrefix + selector && cookie.httpOnly && cookie.secure && cookie.sameSite === "Strict" &&
        cookie.path === "/api/build/review" && /^s\.[a-f0-9]{64}$/.test(cookie.value));
      const sessionBinding = captureCorrelation(cookie.value.slice(2), launchProof(selector, headers["x-dearbuild-review-proof"]));
      fixture.write("capture.json", JSON.stringify({ origin, routeTemplate: "/studio/library", view: "saved-sources",
        captured: publication, generation, requestFingerprint, sessionBinding }));
      const comment = tab.getByRole("textbox", { name: "Comment" });
      const goal = tab.getByRole("textbox", { name: "Goal (optional)" });
      await comment.fill(expected.comment);
      await goal.fill(expected.goal);
      await tab.evaluate(id => {
        const uuid = crypto.randomUUID.bind(crypto);
        crypto.randomUUID = () => { crypto.randomUUID = uuid; return id; };
      }, expected.eventId);
      assert.deepEqual(wire(), startup);
      assert.equal(await db.buildReviewTicket.count(), tickets + 1);
      return { context, cookies, tab, opener, calls, responses, actions, tickets, selector, expected, requestFingerprint, comment, goal };
    }

    await t.test("explicit Save, lost reply, identical retry, End and owner read", async t => {
      const { context, cookies, tab, opener, calls, responses, tickets, selector, expected, requestFingerprint, comment, goal } = await edit(t);
      assert.equal(await db.buildReviewNote.count(), 0);
      const ordinary = await context.newPage();
      await ordinaryPage(ordinary, responses);
      await ordinary.close();
      await tab.bringToFront();
      assert.equal((await cookies()).length, 1);
      fixture.write("lose-reply", "");
      const notes = () => readFileSync(join(fixture.cwd, "notes"), "utf8").trim().split("\n").map(line => JSON.parse(line));
      await button(tab, "Save comment").press("Enter");
      const again = button(tab, "Try again");
      await again.waitFor();
      const saved = await db.buildReviewNote.findFirstOrThrow({ where: { eventId: expected.eventId } });
      assert.equal(saved.requestFingerprint, requestFingerprint);
      assert.equal(saved.sourceFingerprint, publication.fingerprint);
      assert.equal(saved.buildId, publication.buildId);
      assert.equal(saved.releaseRevision, publication.revision);
      assert.equal(await db.buildReviewNote.count(), 1);
      const first = notes().length;
      assert.ok(first > 0 && dropped() === first);
      assert.equal((await calls(tab))!.filter(a => a === "note").length, 1);
      assert.equal(await comment.inputValue(), expected.comment);
      assert.equal(await goal.inputValue(), expected.goal);
      unlinkSync(join(fixture.cwd, "lose-reply"));
      await again.press("Enter");
      await tab.getByText("Comment saved.").waitFor();
      const recordedAt = saved.recordedAt.toISOString();
      const receipt = hash(JSON.stringify({ eventId: expected.eventId, recordedAt }));
      assert.deepEqual(notes(), Array(first + 1).fill({ status: 200, body: requestFingerprint, receipt }));
      assert.equal(await tab.locator("#status").getAttribute("data-saved"), recordedAt);
      t.diagnostic(`Two Note fetches. Handler received ${first} original and one explicit retry.`);
      const end = tab.waitForResponse(res => res.request().headers()[action] === "end");
      await button(tab, "Done").press("Enter");
      assert.equal((await end).status(), 204);
      await tab.getByText("Stopped").waitFor();
      assert.deepEqual(await calls(opener), ["begin", "issue"]);
      assert.deepEqual(await calls(tab), ["collect", "exchange", "check", "check", "check", "check", "note", "check", "note", "end"]);
      assert.deepEqual(wire(), [...startup, "check", ...Array(first).fill("note"), "check", "note", "end"]);
      assert.equal((await cookies()).length, 0);
      assert.equal(await db.buildReviewTicket.count(), tickets);
      assert.equal(await db.buildReviewNote.count(), 1);
      await tab.waitForFunction(() => document.title === "Disposed" && document.activeElement?.id === "status");
      for (const page of [opener, tab]) {
        assert.ok(await page.evaluate(async () => !window.name && !document.cookie && !sessionStorage.length &&
          !localStorage.length && !(await indexedDB.databases()).length && !(await caches.keys()).length &&
          !/[a-f0-9]{64}|Café|Keep both sources/.test(document.documentElement.outerHTML + JSON.stringify(window.history.state))));
      }
      assert.ok(await tab.evaluate(() => !document.querySelector<HTMLElement>("[data-app-shell]")!.inert &&
        !document.querySelector("textarea, [data-review-marker], [role=dialog]")));
      await documents(responses, false, selector);
      await button(tab, "Add source").press("Enter");
      await tab.getByRole("dialog").waitFor();
      await tab.keyboard.press("Escape");
      const owner = await visit(t, "owner");
      await owner.opener.goto(workspace);
      const history = await owner.opener.evaluate(async eventId => {
        const response = await fetch("/api/build/product-memory", { method: "POST", mode: "same-origin", redirect: "error",
          headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "read-review-note", eventId }) });
        return { status: response.status, cache: response.headers.get("cache-control"), data: await response.json() };
      }, expected.eventId);
      assert.equal(history.status, 200);
      assert.equal(history.cache, "private, no-store");
      assert.deepEqual(reviewNoteDetail.parse(history.data), { ...expected, origin, recordedAt,
        edition: "estio", environment: "production", release: { revision: publication.revision, buildId } });
    });
    assert.equal(await db.buildReviewNote.count(), 1);
    for (const reason of ["closed gate", "same-build rollback", "wrong fingerprint", "different goal", "revocation"]) {
      await t.test(reason + " prevents a second note without fallback", async t => {
        const { tab, actions, goal, calls, responses } = await edit(t);
        const revoked = reason === "revocation";
        if (revoked) {
          await db.$executeRaw`UPDATE "BuildProjectMember" SET "revokedAt" = now()`;
          t.after(async () => { await db.$executeRaw`UPDATE "BuildProjectMember" SET "revokedAt" = NULL`; });
        } else if (reason === "closed gate") {
          const challenge = await close();
          t.after(async () => { generation = await open(challenge); });
        } else if (reason === "same-build rollback") {
          const previous = generation;
          const challenge = await close();
          // Withdraw the active link and restore the identical artifact.
          const link = join(fixture.cwd, "../estio-app");
          unlinkSync(link);
          symlinkSync(fixture.cwd, link);
          generation = await open(challenge);
          assert.notEqual(generation, previous);
        } else if (reason === "wrong fingerprint") {
          fixture.write(".next/estio-source.sha256", "0".repeat(64) + "\n");
          t.after(() => fixture.write(".next/estio-source.sha256", publication.fingerprint + "\n"));
        } else await goal.fill("A different goal");
        await button(tab, "Save comment").press("Enter");
        await tab.getByText("Stopped").waitFor();
        const expected = [...startup, "check", ...(revoked ? [] : ["note"])];
        assert.deepEqual(actions, expected);
        assert.deepEqual(wire(), expected);
        assert.equal((await calls(tab))!.filter(a => a === "note").length, revoked ? 0 : 1);
        const refused = responses.filter(res => res.url() === endpoint).at(-1)!;
        assert.ok(refused.status() === 403 && refused.headers()["cache-control"] === "private, no-store" && !refused.headers().location);
        assert.equal(await db.buildReviewNote.count(), 1);
      });
    }
    await close();
    assert.deepEqual(await db.buildControl.findMany(), controls);
    assert.deepEqual(await Promise.all([db.buildNode.count(), db.buildEdge.count(), db.buildJob.count(), db.buildTalk.count(), db.buildMemoryEvent.count(),
      db.buildReviewNoteAssociation.count(), db.buildReviewGuidanceConsent.count(), db.buildRoutingInbox.count(),
      db.buildRoutingAttempt.count(), db.buildRoutingReceipt.count()]), Array(10).fill(0));
  });
});
