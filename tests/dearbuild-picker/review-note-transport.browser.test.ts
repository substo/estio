import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { after, before, test, type TestContext } from "node:test";
import { libraryFixtureHtml } from "./library-browser";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { chromium, type Browser, type Page, type Route } from "playwright";
import { recentReviewNotes, reviewNoteDetail, type ReviewHistoryRequest } from "../../lib/build/review-history-api";
import type {} from "./review-note-transport.test.fixture";

const origin = "https://estio.co", launcher = origin + "/dearbuild", library = origin + "/studio/library";
const tenant = origin + "/api/studio/tenant-context", endpoint = origin + "/api/build/review";
const launch = "x-dearbuild-review-launch", actionHeader = "x-dearbuild-review-action";
const referenceHeader = "x-dearbuild-review-document", proofHeader = "x-dearbuild-review-proof";
const headers = { "cache-control": "private, no-store", "content-type": "application/json" };
const recordedAt = "2026-12-19T13:00:00.001Z";
const comment = " Keep Café 📝\nSecond line ", goal = " Keep the goal ";
const startup = ["issue", "exchange", "check"];
let browser: Browser, html: string;

before(async () => {
  html = await libraryFixtureHtml("review-note-transport", {
    "@clerk/nextjs": "export const useAuth = () => window.delivery.auth, useClerk = () => window.delivery.clerk;",
  });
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
  : route.fulfill({ status: 204, headers: action === "issue" ? { ...headers, [launch]: randomBytes(16).toString("hex") } : headers });

type Deliver = (route: Route) => Promise<string | undefined>;
async function fixture(t: TestContext, respond: Respond = allow,
  { width = 1280, deliver = async () => randomBytes(32).toString("hex") }: { width?: number; deliver?: Deliver } = {}) {
  let picking = false;
  const context = await browser.newContext({ offline: true, serviceWorkers: "block",
    viewport: { width, height: 844 }, reducedMotion: "reduce" });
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
      // Simulate one private bootstrap per original response. Drop the test script
      // before running the bundle. No reference on window, React props or the URL.
      const reference = req.url() === library ? await deliver(route) : undefined;
      const template = picking ? html.replace("<body>", "<body data-select>") : html;
      const body = template.replace("<script>", `<script>(() => {
        document.currentScript.remove();
        let initialReference = ${JSON.stringify(reference)};
      `).replace("</script>", "\n})();</script>");
      return route.fulfill({ contentType: "text/html", headers: { "cache-control": "private, no-store" }, body });
    }
    if (req.url() === tenant && req.method() === "GET") return match(route);
    if (req.url() !== endpoint || req.method() !== "POST") {
      if (!req.url().endsWith("/favicon.ico")) failures.push("unexpected request");
      return route.abort();
    }
    const h = await req.allHeaders(), action = h[actionHeader];
    actions.push(action);
    const source = action === "issue" ? launcher : library;
    assert.ok(req.frame().url() === source && h.referer === source && h.origin === origin &&
      h["content-type"] === "application/json" && h["x-studio-tenant"] === "private-location" &&
      /^[a-f0-9]{64}$/.test(h[proofHeader]) &&
      (action === "issue" ? !(launch in h) : /^[a-f0-9]{32}$/.test(h[launch])) &&
      (action === "exchange" ? /^[a-f0-9]{64}$/.test(h[referenceHeader]) : !(referenceHeader in h)));
    if (action === "note") {
      notes.push(req.postDataBuffer()!);
    } else assert.ok(req.postData() === '{"routeTemplate":"/studio/library"}');
    await respond(route, action, h);
  });
  t.after(async () => {
    try {
      for (const page of context.pages()) {
        assert.ok(await page.evaluate(() => window.delivery.private && !navigator.onLine && !localStorage.length &&
          !sessionStorage.length && !window.name && !document.cookie && !("initialReference" in window) &&
          !document.body.innerText.includes("private-") && !/[a-f0-9]{64}|private-/.test(document.documentElement.outerHTML)));
      }
      assert.deepEqual(failures, []);
    } finally { await context.close(); }
  });
  const page = await context.newPage();
  await page.goto(launcher);
  async function popup(target?: string) {
    picking = !!target;
    const [tab] = await Promise.all([page.waitForEvent("popup"), page.getByRole("button").click()]);
    return tab;
  }
  async function open(target?: string) {
    const tab = await popup(target);
    await tab.waitForFunction(() => window.delivery.ready);
    if (target) {
      await tab.getByRole("button", { name: target }).waitFor();
      await tab.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Add source in the Library header");
      await tab.getByRole("button", { name: target }).press("Enter");
      await tab.locator("textarea:focus").waitFor();
      assert.equal(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    }
    await tab.getByRole("textbox", { name: "Comment" }).fill(comment);
    await tab.getByRole("textbox", { name: "Goal (optional)" }).fill(goal);
    assert.ok(await page.evaluate(() => !window.delivery.ready && !window.delivery.attempts && !window.delivery.saved.length));
    return tab;
  }
  return { page, popup, open, actions, notes };
}

const header = "Add source in the Library header";
const forceSubmit = (tab: Page) => tab.evaluate(() => document.querySelector("textarea")!.form!.requestSubmit());
async function idle(tab: Page) {
  const { actions, navigation } = await tab.evaluate(() => window.picker.status());
  assert.deepEqual(actions, { click: 0, pointerdown: 0, touchstart: 0, submit: 0, input: 0 });
  assert.deepEqual(navigation, []);
}
async function cleaned(tab: Page) {
  await tab.getByRole("dialog").waitFor({ state: "detached" });
  await tab.locator("#application button:focus").waitFor();
  assert.ok(await tab.evaluate(() => {
    const shell = document.getElementById("application")!;
    return !shell.inert && !shell.hasAttribute("aria-live") && !document.querySelector("textarea,[data-review-marker]") &&
      window.picker.status().bindings.every(value => !value);
  }));
  await idle(tab);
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

async function unavailable(tab: Page) {
  await tab.waitForFunction(() => window.delivery.finished);
  assert.ok(await tab.evaluate(() => !window.delivery.ready && !window.delivery.attempts && !document.querySelector("textarea")));
}

for (const reference of [undefined, "A".repeat(64), "a".repeat(63), "b".repeat(64) + " "]) {
  test("no Issue or fallback with " + (reference === undefined ? "missing" : "invalid " + reference.length + "-character") +
    " document reference", async t => {
    const { popup, actions } = await fixture(t, allow, { deliver: async () => reference });
    await unavailable(await popup());
    assert.deepEqual(actions, []);
  });
}

for (const stage of startup) {
  test("no fallback after a non-private " + stage + " response", async t => {
    const { popup, actions } = await fixture(t, async (route, action, h) => {
      if (stage !== action) return allow(route, action, h);
      await route.fulfill({ status: 204, headers: action === "issue" ? { [launch]: "a".repeat(32) } : {} });
    });
    await unavailable(await popup());
    assert.deepEqual(actions, startup.slice(0, startup.indexOf(stage) + 1));
  });
}

test("a failed commitment cannot fall back to the tab proof", async t => {
  const { page, popup, actions } = await fixture(t);
  await page.context().addInitScript(() => {
    crypto.subtle.digest = async () => { throw new Error("Unavailable"); };
  });
  await unavailable(await popup());
  assert.deepEqual(actions, []);
});

test("losing the opener during the commitment prevents Issue", async t => {
  const { page, popup, actions } = await fixture(t);
  await page.context().addInitScript(() => {
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    crypto.subtle.digest = async (...args) => {
      const result = await digest(...args);
      window.opener.delivery.clerk.isSignedIn = false;
      window.opener.dispatchEvent(new window.opener.Event("focus"));
      return result;
    };
  });
  await unavailable(await popup());
  assert.deepEqual(actions, []);
});

test("cancel a pending Exchange before a late private response", async t => {
  const held = Promise.withResolvers<Route>();
  const { popup, actions } = await fixture(t, async (route, action, h) => {
    if (action === "exchange") return held.resolve(route);
    await allow(route, action, h);
  });
  const tab = await popup();
  const exchange = await held.promise;
  await tab.evaluate(() => window.dispatchEvent(new Event("focus")));
  await unavailable(tab);
  await allow(exchange, "exchange", {});
  assert.deepEqual(actions, ["issue", "exchange"]);
});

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

test("the private adapter blocks explicit retries while either host is still checking", async t => {
  let lose = true;
  const { page, open, actions, notes } = await fixture(t, async (route, action, h) => {
    if (action === "note" && lose) {
      lose = false;
      return route.abort("connectionreset");
    }
    return allow(route, action, h);
  });
  // Use the standalone editor to exercise the save adapter even when the picker
  // would hide Try again and prevent the attempt before it reaches the adapter.
  const tab = await open();
  await submit(tab);
  await retry(tab).waitFor();
  const ownerRead = await focus(page), libraryRead = await focus(tab);
  await new Promise(resolve => setTimeout(resolve, 1500));
  await retry(tab).press("Enter");
  await tab.waitForFunction(() => window.delivery.attempts === 2);
  await match(ownerRead);
  assert.deepEqual(await tab.evaluate(() => window.delivery.suspensions), [true]);
  await retry(tab).press("Enter");
  await tab.waitForFunction(() => window.delivery.attempts === 3);
  await match(libraryRead);
  await resumed(tab);
  assert.deepEqual(actions, [...startup, "check", "note"]);
  await retry(tab).press("Enter");
  await tab.getByText("Comment saved.").waitFor();
  assert.deepEqual(actions, [...startup, "check", "note", "check", "note"]);
  assert.ok(notes.length === 2 && notes[0].equals(notes[1]));
  assert.ok(await tab.evaluate(() => window.delivery.end()));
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
    await request.fulfill({ status: loss === "denial" ? 403 : 204, headers });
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

test("a narrow Library reattaches a draft explicitly and never revives the previous reader", async t => {
  const { open, notes, actions } = await fixture(t, allow, { width: 390 });
  const tab = await open("Add first source in the empty Library");
  await tab.evaluate(() => window.picker.render({ populated: true }));
  await tab.getByRole("button", { name: "Choose a target" }).press("Enter");
  await tab.getByRole("button", { name: header }).press("Space");
  await tab.locator("textarea:focus").waitFor();
  assert.equal(await tab.getByRole("textbox", { name: "Comment" }).inputValue(), comment);
  assert.equal(await tab.getByRole("textbox", { name: "Goal (optional)" }).inputValue(), goal);
  assert.deepEqual(await tab.evaluate(() => window.picker.status().bindings), [false, true]);
  await submit(tab);
  await tab.getByText("Comment saved.").waitFor();
  assert.deepEqual(actions, [...startup, "check", "note"]);
  assert.deepEqual(JSON.parse(notes[0].toString()).selection.placement, {
    key: "studio.library.add-source", version: 1, routeTemplate: "/studio/library",
    viewportClass: "narrow", position: { x: 0.5, y: 0.5 },
  });
  assert.equal(notes[0].includes("SYNTHETIC_"), false);
  await tab.keyboard.press("Escape");
  await cleaned(tab);
});

test("a same-turn pause blocks submission until both new checks pass, and drops an older match", async t => {
  const { open, page, actions } = await fixture(t, allow, { width: 390 });
  const tab = await open(header);
  const held = Promise.withResolvers<Route>();
  await tab.route(tenant, route => held.resolve(route), { times: 1 });
  await tab.evaluate(() => {
    window.picker.hold();
    window.dispatchEvent(new Event("focus"));
    document.querySelector("textarea")!.form!.requestSubmit();
  });
  await tab.getByText("Checking review access…").waitFor();
  assert.deepEqual(actions, startup);
  await match(await held.promise);
  await tab.waitForFunction(() => window.delivery.documentChecks === 1);
  const second = await focus(page);
  await tab.evaluate(() => window.picker.release(true));
  await forceSubmit(tab);
  assert.equal(await tab.getByRole("textbox", { name: "Comment" }).isEditable(), false);
  assert.equal(await tab.evaluate(() => window.delivery.attempts), 0);
  await match(second);
  await tab.getByRole("button", { name: "Save comment" }).waitFor();
  assert.equal(await tab.evaluate(() => document.activeElement?.tagName), "TEXTAREA");
  assert.equal(await tab.evaluate(() => window.delivery.documentChecks), 2);
  assert.deepEqual(actions, [...startup, "check", "check"]);
  assert.equal(await tab.getByRole("textbox", { name: "Comment" }).inputValue(), comment);
  assert.equal(await tab.getByRole("textbox", { name: "Goal (optional)" }).inputValue(), goal);
  await tab.keyboard.press("Escape");
  await cleaned(tab);
});

test("a failed document recheck removes the editor without resubmitting", async t => {
  const { open, actions } = await fixture(t);
  const tab = await open(header);
  await tab.evaluate(() => window.picker.hold());
  await match(await focus(tab));
  await tab.waitForFunction(() => window.delivery.documentChecks === 1);
  await tab.evaluate(() => window.picker.release(false));
  await cleaned(tab);
  assert.equal(await tab.evaluate(() => window.picker.status().closed), true);
  assert.deepEqual(actions, [...startup, "check"]);
});

test("a late note cannot clear a suspended draft or trigger a new attempt", async t => {
  const held = Promise.withResolvers<Route>();
  let first = true;
  const { page, open, notes, actions } = await fixture(t, async (route, action, h) => {
    if (action === "note" && first) {
      first = false;
      return held.resolve(route);
    }
    await allow(route, action, h);
  });
  const tab = await open(header);
  await submit(tab);
  const pending = await held.promise;
  const paused = await focus(page);
  await tab.waitForFunction(() => window.delivery.aborted === 1);
  await match(paused);
  await retry(tab).waitFor();
  await allow(pending, "note", {});
  assert.deepEqual(actions, [...startup, "check", "note", "check"]);
  assert.deepEqual(await tab.evaluate(() => window.delivery.saved), []);
  await retry(tab).press("Enter");
  await tab.getByText("Comment saved.").waitFor();
  assert.ok(notes.length === 2 && notes[0].equals(notes[1]));
  assert.equal(await tab.evaluate(() => window.picker.status().sameNote), true);
  await tab.keyboard.press("Escape");
  await cleaned(tab);
});

test("navigation blocks a same-turn submit and clears the selection", async t => {
  const { open, actions } = await fixture(t);
  const tab = await open(header);
  await tab.evaluate(() => {
    const form = document.querySelector("textarea")!.form!;
    history.replaceState(null, "", "/studio/library?view=channels");
    form.requestSubmit();
  });
  await cleaned(tab);
  assert.deepEqual(actions, startup);
});

for (const stage of ["check", "note"]) {
  for (const loss of ["target", "document", "unmount", "access", "view"]) {
    test("the picker refuses a late " + stage + " after " + loss + " changes", async t => {
      const held = Promise.withResolvers<Route>();
      let ready = false;
      const { open, actions } = await fixture(t, async (route, action, h) => {
        if (ready && action === stage) return held.resolve(route);
        await allow(route, action, h);
      });
      const tab = await open(header);
      ready = true;
      await submit(tab);
      const pending = await held.promise;
      if (loss === "target") await tab.evaluate(() => {
        document.querySelector('[data-dearbuild-placement="studio.library.add-source"]')!
          .setAttribute("data-dearbuild-placement-version", "2");
      });
      if (loss === "document") await tab.evaluate(() => window.delivery.withdraw());
      if (loss === "unmount") await tab.evaluate(() => window.delivery.unmount());
      if (loss === "access") await tab.evaluate(() => {
        window.delivery.clerk.isSignedIn = false;
        window.dispatchEvent(new Event("focus"));
      });
      if (loss === "view") await tab.evaluate(() => window.picker.render({ view: "channels" }));
      await allow(pending, stage, {});
      if (loss === "target") {
        await tab.getByText("The selection changed. The save could not be confirmed here.").waitFor();
        await tab.evaluate(() => window.picker.render({ remount: true }));
        await forceSubmit(tab);
        assert.equal(await retry(tab).count(), 0);
        assert.equal(await tab.getByRole("button", { name: "Choose a target" }).count(), 0);
        assert.equal(await tab.evaluate(() => window.delivery.attempts), 1);
        await tab.getByRole("button", { name: "Cancel" }).click();
      }
      await cleaned(tab);
      assert.deepEqual(await tab.evaluate(() => window.delivery.saved), []);
      assert.deepEqual(actions.filter(action => action !== "end"),
        [...startup, "check", ...(stage === "note" ? ["note"] : [])]);
    });
  }
}

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Library Add source survives a lost receipt and slow Location checks, then opens in owner history after End",
  { skip: !bin }, async t => {
  const network = t.mock.method(globalThis, "fetch", async () => assert.fail("External lookup"));
  const { createRouteMatcher } = await import("@clerk/nextjs/server");
  const { reviewFixture, member, locationId } = await import("../../lib/build/review-authority.test.fixture");
  const { db, sql, request, session, select, authority } = await reviewFixture(t, bin!);
  sql("-c", member);
  Object.assign(session, { sessionStatus: "active" });
  const auth = Object.assign(async () => session, { protect: () => assert.fail("Unexpected page protection") });
  Object.assign(require("@clerk/nextjs/server"), {
    createRouteMatcher,
    clerkMiddleware: (callback: (authContext: typeof auth, req: NextRequest) => Promise<Response>) =>
      (req: NextRequest) => callback(auth, req),
  });
  for (const name of ["DEARBUILD_REVIEW_ENABLED", "DEARBUILD_OWNER_MEMORY_ENABLED"]) {
    const saved = process.env[name];
    process.env[name] = "1";
    t.after(() => { if (saved === undefined) delete process.env[name]; else process.env[name] = saved; });
  }
  const { default: middleware, config } = await import("../../middleware");
  const { POST } = await import("../../app/api/build/review/route");
  const { POST: memoryPost } = await import("../../app/api/build/product-memory/route");
  const { handleReviewPost } = await import("../../lib/build/review-post");
  const { reviewNoteColumns } = await import("../../lib/build/review-note-storage");
  async function history(input: ReviewHistoryRequest, status = 200) {
    const req = new NextRequest(request({ url: origin + "/api/build/product-memory", body: JSON.stringify(input),
      headers: { "x-studio-tenant": null, "x-forwarded-host": "estio.co", "x-forwarded-proto": "https",
        "sec-fetch-site": "same-origin", "sec-fetch-mode": "same-origin", "sec-fetch-dest": "empty" } }));
    assert.ok(!req.headers.has("cookie") && !req.headers.has("x-studio-tenant"));
    assert.ok(unstable_doesMiddlewareMatch({ config, url: req.url }));
    const pass = await middleware(req, undefined);
    assert.ok(pass?.status === 200 && pass.headers.get("x-middleware-next") === "1" && !req.bodyUsed);
    const response = await memoryPost(req);
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    const result: unknown = await response.json();
    if (status === 403) assert.deepEqual(result, { error: "Forbidden" });
    return result;
  }
  const captured = { revision: "a".repeat(40), buildId: "fixture", fingerprint: "b".repeat(64),
    at: "2026-12-19T13:00:00.123456+00:00", slot: "blue" } as const;
  const target = { origin, routeTemplate: "/studio/library", view: "saved-sources" } as const;
  const republished = { ...captured, at: "2026-12-19T13:00:00.123457+00:00" };
  let original = "", swapped = "";
  const deliver: Deliver = async route => {
    const navigation = route.request();
    const h = await navigation.allHeaders();
    assert.ok(navigation.method() === "GET" && h.referer === launcher && h.cookie === "active_location_id=" + locationId);
    request({ method: "GET", url: navigation.url(), body: null, headers: {
      "x-studio-tenant": null, "x-forwarded-host": "estio.co", "x-forwarded-proto": "https",
      "sec-fetch-mode": "navigate", "sec-fetch-site": "same-origin", "sec-fetch-dest": "document",
      "sec-fetch-user": "?1", ...h,
    } });
    const delivery = await authority.openLibraryReviewDocument({
      path: target.routeTemplate, searchParams: {}, view: "sources", locationId,
      access: { app: "estio", locationId, userId: "clerk", role: "ADMIN" },
    }, async () => ({ ...target, method: "GET", originalTarget: target.routeTemplate, initialDocument: true,
      rendered: captured, serving: captured }));
    assert.ok(delivery);
    original = delivery.take();
    return original;
  };
  const commitments = new Map<string, string>(), proofs = new Map<string, string>();
  const bindings = new Set<string>();
  const receipts: string[] = [];
  let mode: "missing" | "swapped" | "stale" | "lost exchange" | "loss" | "retry" | "other" | "revoked" | "changed" = "missing";
  const { page, popup, open, notes, actions } = await fixture(t, async (route, action, h) => {
    const note = action === "note";
    const exchange = action === "exchange";
    const denied = exchange && (mode === "missing" || mode === "swapped" || mode === "stale");
    if (exchange) {
      const proof = h[proofHeader];
      const commitment = createHash("sha256").update("dearbuild.review.document.v1:" + original + ":" + proof).digest("hex");
      assert.ok(h[referenceHeader] === original && proof !== original && commitments.get(h[launch]) === commitment &&
        ![...proofs.values()].includes(proof));
      proofs.set(h[launch], proof);
      if (mode === "missing") {
        swapped = original; // Still unspent when the next document tries to exchange.
        delete h[referenceHeader];
      }
      if (mode === "swapped") {
        assert.ok(swapped && swapped !== original);
        h[referenceHeader] = swapped;
      }
      original = "";
    } else if (action !== "issue") assert.ok(proofs.get(h[launch]) === h[proofHeader]);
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
    const response = await handleReviewPost(req, {
      readServing: async scope => scope.locationId === locationId && scope.reviewerId === "private-admin"
        ? { ...target, serving: mode === "stale" || (note && mode === "changed") ? republished : captured } : null,
      readLiveView: async (source, key, scope) => {
        if (source !== req || !source.bodyUsed || scope.locationId !== locationId || scope.reviewerId !== "private-admin") return null;
        bindings.add(key);
        return { ...target, captured: mode === "changed" ? republished : captured };
      },
    });
    assert.ok(!response.headers.has(referenceHeader));
    if (action === "issue") commitments.set(response.headers.get(launch)!, h[proofHeader]);
    const body = await response.text();
    if (denied) {
      assert.ok(response.status === 403 && !body && !response.headers.has("set-cookie") && !response.headers.has(launch));
    } else if (note) {
      assert.ok(!response.headers.has("set-cookie") && !response.headers.has(launch));
      if (mode === "other" || mode === "revoked" || mode === "changed") assert.ok(response.status === 403 && !body);
      else {
        assert.equal(response.status, 200);
        receipts.push(body);
        if (mode === "loss") return route.abort("connectionreset");
      }
    } else {
      assert.equal(response.status, 204);
      if (exchange && mode === "lost exchange") return route.abort("connectionreset");
    }
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body });
  }, { deliver });

  for (mode of ["missing", "swapped", "stale"] as const) {
    await unavailable(await popup());
    assert.deepEqual(actions.splice(0), ["issue", "exchange"]);
    assert.equal(await db.buildReviewTicket.count({ where: { kind: "session" } }), 0);
    assert.equal(await db.buildReviewNote.count(), 0);
  }
  swapped = "";
  mode = "lost exchange";
  await unavailable(await popup());
  assert.deepEqual(actions.splice(0), ["issue", "exchange"]);
  const boundSessions = () => db.buildReviewTicket.count({ where: { openingDigest: { not: null } } });
  assert.equal(await boundSessions(), 1); // The undelivered session can only expire.

  mode = "loss";
  const sessions = () => db.buildReviewTicket.findMany({
    where: { kind: "session" }, select: { verifier: true }, orderBy: { verifier: "asc" },
  });
  const prior = await sessions();
  const first = await open(header);
  const opened = (await sessions()).filter(ticket => !prior.some(old => old.verifier === ticket.verifier));
  assert.equal(opened.length, 1);
  const other = await open();
  assert.equal(await boundSessions(), 3);
  await submit(first);
  await retry(first).waitFor();
  const row = await db.buildReviewNote.findFirstOrThrow();
  assert.equal(row.comment, comment);
  assert.equal(row.goal, goal);
  assert.equal(row.placementKey, "studio.library.add-source");
  assert.equal(row.requestFingerprint, createHash("sha256").update(notes[0]).digest("hex"));
  const selection = { kind: "element", placement: {
    key: "studio.library.add-source", version: 1, position: { x: 0.5, y: 0.5 },
    routeTemplate: "/studio/library", viewportClass: "wide",
  } };
  assert.deepEqual(JSON.parse(notes[0].toString()), { eventId: row.eventId, comment, goal, selection });
  const columns = reviewNoteColumns(notes[0], {
    projectId: "estio-pilot", reviewerId: "private-admin", editionKey: "estio", origin, environment: "production",
    sessionVerifier: opened[0].verifier, release: captured,
  });
  assert.ok(columns && row.captureBinding === columns.captureBinding && row.sourceFingerprint === captured.fingerprint);
  const expected = { eventId: row.eventId, recordedAt: row.recordedAt.toISOString() };
  assert.deepEqual(receipts, [JSON.stringify(expected)]);

  const ownerRead = await focus(page), libraryRead = await focus(first);
  await new Promise(resolve => setTimeout(resolve, 1500));
  await forceSubmit(first);
  assert.equal(await retry(first).count(), 0);
  await match(ownerRead);
  await other.waitForFunction(() => window.delivery.suspensions.length === 2);
  assert.deepEqual(await first.evaluate(() => window.delivery.suspensions), [true]);
  await forceSubmit(first);
  await first.evaluate(() => window.picker.hold());
  await match(libraryRead);
  await resumed(first);
  await first.waitForFunction(() => window.delivery.documentChecks === 1);
  await forceSubmit(first);
  assert.equal(await first.evaluate(() => window.delivery.attempts), 1);
  assert.equal(await retry(first).count(), 0);
  await first.evaluate(() => window.picker.release(true));
  await retry(first).waitFor();
  assert.deepEqual(actions, [...startup, ...startup, "check", "note", "check"]);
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
  const status = await first.evaluate(() => window.picker.status());
  assert.deepEqual(status.bindings, [true]);
  assert.ok(status.sameNote);
  await idle(first);

  mode = "other";
  await submit(other);
  await stopped(other);
  assert.equal(bindings.size, 2);
  const [ended] = await Promise.all([
    first.waitForResponse(response => response.url() === endpoint && response.request().headers()[actionHeader] === "end"),
    first.getByRole("button", { name: "Done" }).press("Enter"),
  ]);
  assert.equal(ended.status(), 204);
  assert.equal(await ended.finished(), null);
  await cleaned(first);
  await first.waitForFunction(() => window.delivery.stopped);
  assert.equal(actions.at(-1), "end");
  assert.equal(actions.filter(action => action === "end").length, 1);
  assert.equal(await boundSessions(), 2);
  assert.ok(!(await sessions()).some(ticket => ticket.verifier === opened[0].verifier));

  // Only replace the simulated Next request context after Chrome receives End.
  // The new session has no Location or Review credentials. The author still needs OWNER.
  const originalSession = session.sessionId;
  session.sessionId = "fresh-owner-session";
  select();
  delete process.env.DEARBUILD_REVIEW_ENABLED;
  const recent = { action: "recent-review-notes" } as const;
  const detail = { action: "read-review-note", eventId: row.eventId } as const;
  await history(recent, 403);
  await history(detail, 403);
  sql("-c", `UPDATE "BuildProjectMember" SET role='OWNER' WHERE "userId"='private-admin'`);
  const tickets = await sessions();
  const list = recentReviewNotes.parse(await history(recent));
  assert.deepEqual(list, { items: [{ ...expected, kind: "element", placementKey: selection.placement.key }], partial: false });
  const result = await history({ action: "read-review-note", eventId: list.items[0].eventId });
  assert.deepEqual(reviewNoteDetail.parse(result), {
    ...expected, comment, goal, selection, edition: "estio", origin, environment: "production",
    release: { revision: captured.revision, buildId: captured.buildId },
  });
  const remaining = await sessions();
  assert.ok(remaining.length === tickets.length && remaining.every((ticket, i) => ticket.verifier === tickets[i].verifier));
  assert.deepEqual(await db.buildReviewNote.findMany(), [row]);

  session.sessionId = originalSession;
  select(locationId);
  process.env.DEARBUILD_REVIEW_ENABLED = "1";
  const stale = await open();
  mode = "changed";
  await submit(stale);
  await stopped(stale);
  assert.deepEqual(actions.slice(-2), ["check", "note"]);
  assert.deepEqual(await db.buildReviewNote.findMany(), [row]);
  const revoked = await open();
  mode = "revoked";
  await submit(revoked);
  await stopped(revoked);
  assert.deepEqual(actions.slice(-2), ["check", "note"]);
  session.sessionId = "fresh-owner-session";
  select();
  await history(recent, 403);
  await history(detail, 403);
  assert.deepEqual(await db.buildReviewNote.findMany(), [row]);
  assert.equal(await db.buildMemoryEvent.count(), 0);
  assert.equal(await db.buildNode.count(), 0);
  assert.equal(await db.buildEdge.count(), 0);
  assert.equal(await db.buildControl.count(), 0);
  assert.equal(await db.buildJob.count(), 0);
  assert.equal(await db.buildTalk.count(), 0);
  assert.equal(network.mock.callCount(), 0);
});
