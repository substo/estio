import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test, type TestContext } from "node:test";
import { build } from "esbuild";
import { chromium, type Browser, type Page, type Route } from "playwright";
import type {} from "./review-handshake.test.fixture";

const origin = "https://estio.co", opener = origin + "/dearbuild", library = origin + "/studio/library";
const api = origin + "/api/build/review", launch = "x-dearbuild-review-launch";
const tenant = "private-location";
let browser: Browser, html: string;

before(async () => {
  const bundle = await build({ entryPoints: ["tests/dearbuild-picker/review-handshake.test.fixture.ts"],
    bundle: true, platform: "browser", write: false });
  html = '<!doctype html><button>Review</button><script>' + bundle.outputFiles[0].text + '</script>';
  browser = await chromium.launch({ channel: "chrome", args: [
    "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND", "--no-proxy-server",
  ] });
});
after(async () => browser?.close());

type Handle = (route: Route, action: string, headers: Record<string, string>) => Promise<void>;
const allow: Handle = async (route, action) => route.fulfill({ status: 204,
  headers: action === "issue" ? { [launch]: randomBytes(16).toString("hex") } : {} });

async function fixture(t: TestContext, handle = allow, setup = "", pageURL = opener) {
  const context = await browser.newContext({ serviceWorkers: "block" });
  context.setDefaultTimeout(5000);
  const actions: string[] = [], failures: string[] = [];
  const proofs = new Map<string, string>();
  let issuing = 0;
  context.on("page", page => {
    page.on("pageerror", () => failures.push("page error"));
    page.on("console", msg => {
      if (/private-location|[a-f0-9]{32}/.test(msg.text())) failures.push("private console output");
    });
  });
  await context.route("**/*", async route => {
    const http = route.request();
    if (http.isNavigationRequest() && http.method() === "GET") {
      return route.fulfill({ contentType: "text/html", body: html.replace("<script>", "<script>" + setup + "\n") });
    }
    if (http.url() !== api) {
      if (!http.url().endsWith("/favicon.ico")) failures.push("unexpected request");
      return route.abort();
    }
    const h = await http.allHeaders();
    const action = h["x-dearbuild-review-action"], proof = h["x-dearbuild-review-proof"];
    const issue = action === "issue";
    actions.push(action);
    if (http.method() !== "POST" || h.origin !== origin || h.referer !== (issue ? opener : library) ||
      h["content-type"] !== "application/json" || h["x-studio-tenant"] !== tenant || h.authorization ||
      http.postData() !== '{"routeTemplate":"/studio/library"}' || !/^[a-f0-9]{64}$/.test(proof) ||
      (h["sec-fetch-site"] && h["sec-fetch-site"] !== "same-origin") ||
      (h["sec-fetch-mode"] && h["sec-fetch-mode"] !== "same-origin") ||
      (h["sec-fetch-dest"] && h["sec-fetch-dest"] !== "empty")) failures.push("request shape");
    if (issue) {
      if (issuing++ || h[launch] !== undefined || proofs.has(proof)) failures.push("concurrent or repeated issue");
      proofs.set(proof, "");
    } else {
      if (!/^[a-f0-9]{32}$/.test(h[launch]) || !proofs.has(proof)) failures.push("missing binding");
      if (action === "exchange") {
        if (proofs.get(proof) !== "" || [...proofs.values()].includes(h[launch])) failures.push("reused grant");
        proofs.set(proof, h[launch]);
      } else if (proofs.get(proof) !== h[launch]) failures.push("wrong binding");
    }
    try { await handle(route, action, h); }
    finally { if (issue) issuing--; }
  });
  t.after(async () => {
    try {
      for (const page of context.pages()) {
        assert.ok(await page.evaluate(() => !window.name && !sessionStorage.length && !localStorage.length &&
          !document.cookie && window.reviewFixture.private && !document.body.innerText.includes("private-location")));
      }
      assert.deepEqual(failures, []);
    } finally { await context.close(); }
  });
  const page = await context.newPage();
  await page.goto(pageURL);
  return { context, page, actions };
}

async function open(page: Page) {
  const [tab] = await Promise.all([page.waitForEvent("popup"), page.getByRole("button").click()]);
  await tab.waitForLoadState();
  return tab;
}

async function finished(page: Page) {
  await page.waitForFunction(() => window.reviewFixture.finished, undefined, { polling: 25 });
  return page.evaluate(() => window.reviewFixture.ready);
}

test("two launchers serialize issue across tabs and keep independent sessions", async t => {
  const release = Promise.withResolvers<void>();
  const { page, context, actions } = await fixture(t, async (...args) => {
    if (args[1] === "issue") await release.promise;
    await allow(...args);
  });
  const other = await context.newPage();
  await other.goto(opener);
  const a = await open(page);
  await page.waitForFunction(() => window.reviewFixture.requests === 1);
  const b = await open(other);
  await other.waitForFunction(async () => (await navigator.locks.query()).pending?.length === 1);
  assert.deepEqual(actions, ["issue"]);
  release.resolve();
  for (const tab of [a, b]) {
    assert.equal(await finished(tab), 1);
    assert.equal(tab.url(), library);
    assert.ok(await tab.evaluate(() => {
      const session = window.reviewFixture.review!;
      return Object.keys(session).sort().join() === "check,end" && JSON.stringify(session) === "{}";
    }));
  }
  assert.deepEqual(actions.sort(), ["check", "check", "exchange", "exchange", "issue", "issue"]);
  assert.ok(await a.evaluate(() => window.reviewFixture.review!.end()));
  assert.ok(await b.evaluate(() => window.reviewFixture.review!.check()));
  assert.ok(await b.evaluate(() => window.reviewFixture.review!.end()));
  assert.deepEqual(actions.slice(6), ["end", "check", "end"]);
});

test("copied address, synthetic click and blocked popup never issue", async t => {
  const { context, page, actions } = await fixture(t);
  const copy = await context.newPage();
  await copy.goto(library);
  assert.equal(await finished(copy), 0);
  await page.evaluate(() => document.querySelector("button")!.click());
  await finished(page);
  await page.evaluate(() => { window.reviewFixture.finished = false; window.open = () => null; });
  await page.getByRole("button").click();
  await finished(page);
  assert.equal(context.pages().length, 2);
  assert.deepEqual(actions, []);
});

test("another top-level Library cannot answer for the new popup", async t => {
  const { page, context, actions } = await fixture(t);
  const decoyOpened = page.waitForEvent("popup");
  await page.evaluate(() => { window.open("/studio/library", "_blank"); });
  const decoy = await decoyOpened;
  await decoy.waitForLoadState();
  // Hold the real navigation until the decoy has sent a correctly shaped hello.
  const gate = Promise.withResolvers<void>();
  await context.route(library, async route => { await gate.promise; await route.fallback(); });
  const loading = context.waitForEvent("request", r => r.url() === library);
  const opening = open(page);
  await loading;
  await decoy.evaluate(() => {
    window.opener.postMessage({ type: "dearbuild.library.v1", hello: "b".repeat(64) }, location.origin);
  });
  gate.resolve();
  const tab = await opening;
  assert.equal(await finished(tab), 1);
  assert.ok(!await decoy.evaluate(() => window.reviewFixture.ready));
  assert.deepEqual(actions, ["issue", "exchange", "check"]);
});

test("Library reload cannot inherit a pending check or restart the handshake", async t => {
  const release = Promise.withResolvers<void>();
  const { page, actions } = await fixture(t, async (...args) => {
    if (args[1] === "check") await release.promise;
    await allow(...args);
  });
  const request = page.context().waitForEvent("request", r => r.headers()["x-dearbuild-review-action"] === "check");
  const tab = await open(page);
  await request;
  await tab.reload();
  release.resolve();
  assert.equal(await finished(tab), 0);
  assert.deepEqual(actions, ["issue", "exchange", "check"]);
});

for (const url of [opener + "?", opener + "#", opener + "/", "https://www.estio.co/dearbuild"]) {
  test("launcher rejects " + url, async t => {
    const { page, context, actions } = await fixture(t, allow, "", url);
    await page.getByRole("button").click();
    await finished(page);
    assert.equal(context.pages().length, 1);
    assert.deepEqual(actions, []);
  });
}

for (const change of ["account", "session", "location", "signed out", "wrong route", "timeout", "wrong challenge"]) {
  test("no issue on " + change, async t => {
    const setup = change === "timeout" ? `
      const later = window.setTimeout;
      window.setTimeout = (fn, delay, ...args) => later(fn, delay === 15000 ? 100 : delay, ...args);
      if (window.opener) window.addEventListener("message", e => e.stopImmediatePropagation());`
      : change === "wrong challenge" ? `
      if (window.opener) window.addEventListener("message", e => {
        if (e.data.challenge) e.data.challenge = "a".repeat(64);
      });`
      : `if (window.opener) window.addEventListener("fixture", () => {
        ${change === "wrong route" ? 'history.replaceState(null,"","/studio/library#");'
          : change === "signed out" ? "reviewFixture.signedIn = false;"
          : 'reviewFixture.identity.' + change + ' = "different";'}
      });`;
    const { page, actions } = await fixture(t, allow, setup);
    const tab = await open(page);
    if (["account", "session", "location"].includes(change)) await finished(page);
    else await finished(tab);
    assert.ok(!await tab.evaluate(() => window.reviewFixture.ready));
    assert.deepEqual(actions, []);
  });
}

for (const failure of ["issue", "selector", "exchange", "check", "redirect", "interrupted"]) {
  test("stop without retries on " + failure + " failure", async t => {
    const { page, actions } = await fixture(t, async (route, action, h) => {
      if (failure === action) return route.fulfill({ status: 403 });
      if (failure === "selector") return route.fulfill({ status: 204 });
      if (failure === "redirect") return route.fulfill({ status: 307, headers: { location: opener } });
      if (failure === "interrupted" && action === "exchange") return route.abort();
      await allow(route, action, h);
    });
    const tab = await open(page);
    assert.equal(await finished(tab), 0);
    assert.deepEqual(actions, failure === "check" ? ["issue", "exchange", "check"] :
      ["exchange", "interrupted"].includes(failure) ? ["issue", "exchange"] : ["issue"]);
  });
}

for (const loss of ["destination history", "launcher reload", "launcher close", "session", "Location", "logout"]) {
  test("reject a late response after " + loss, async t => {
    const stage = loss === "destination history" ? "issue" : loss === "launcher reload" ? "exchange" : "check";
    const release = Promise.withResolvers<void>();
    const { page, actions } = await fixture(t, async (...args) => {
      if (args[1] === stage) await release.promise;
      await allow(...args);
    });
    const request = page.context().waitForEvent("request", r => r.headers()["x-dearbuild-review-action"] === stage);
    const tab = await open(page);
    await request;
    if (loss === "destination history") await tab.evaluate(() => {
      history.pushState(null, "", "/studio");
      history.replaceState(null, "", "/studio/library");
    });
    if (loss === "launcher reload") await page.reload();
    if (loss === "launcher close") await page.close();
    if (loss === "session") await page.evaluate(() => { window.reviewFixture.identity.session = "other"; });
    if (loss === "Location") await tab.evaluate(() => { window.reviewFixture.identity.location = "other"; });
    if (loss === "logout") await tab.evaluate(() => window.reviewFixture.invalidate());
    release.resolve();
    assert.equal(await finished(tab), 0);
    assert.equal(actions.at(-1), stage);
  });
}

test("explicit End invalidates pending checks even if End fails", async t => {
  const release = Promise.withResolvers<void>();
  let count = 0;
  const { page, actions } = await fixture(t, async (...args) => {
    if (args[1] === "end") return args[0].fulfill({ status: 403 });
    if (args[1] === "check" && ++count > 1) await release.promise;
    await allow(...args);
  });
  const tab = await open(page);
  assert.equal(await finished(tab), 1);
  const check = tab.evaluate(() => window.reviewFixture.review!.check());
  await tab.waitForFunction(() => window.reviewFixture.requests === 3);
  assert.equal(await tab.evaluate(() => window.reviewFixture.review!.end()), false);
  assert.ok(await tab.evaluate(() => window.reviewFixture.stopped));
  release.resolve();
  assert.equal(await check, false);
  assert.equal(await tab.evaluate(() => window.reviewFixture.review!.end()), false);
  assert.deepEqual(actions, ["issue", "exchange", "check", "check", "end"]);
});

test("expiry is absolute even after a successful check", async t => {
  const { page, actions } = await fixture(t);
  const tab = await open(page);
  assert.equal(await finished(tab), 1);
  assert.ok(await tab.evaluate(() => window.reviewFixture.review!.check()));
  assert.ok(await tab.evaluate(async () => {
    const later = Date.now() + 600_000;
    Date.now = () => later;
    return !(await window.reviewFixture.review!.check()) && window.reviewFixture.stopped;
  }));
  assert.deepEqual(actions, ["issue", "exchange", "check", "check"]);
});

test("framed launcher and framed Library cannot participate", async t => {
  const { page, context, actions } = await fixture(t);
  for (const url of [opener, library]) {
    const loaded = page.waitForEvent("framenavigated", frame => frame.url() === url);
    await page.evaluate(src => {
      const frame = document.createElement("iframe");
      frame.src = src;
      document.body.append(frame);
    }, url);
    const frame = await loaded;
    await frame.getByRole("button").click();
    await frame.waitForFunction(() => window.reviewFixture.finished);
    assert.equal(await frame.evaluate(() => window.reviewFixture.ready), 0);
  }
  assert.equal(context.pages().length, 1);
  assert.deepEqual(actions, []);
});

test("revalidate a queued issuer after losing the destination", async t => {
  const { page, actions } = await fixture(t);
  await page.evaluate(() => {
    void navigator.locks.request("dearbuild.review.issue.v1", () => new Promise<void>(resolve =>
      window.addEventListener("release", () => resolve(), { once: true })));
  });
  const tab = await open(page);
  await page.waitForFunction(async () => (await navigator.locks.query()).pending?.length === 1);
  await tab.reload();
  await page.evaluate(() => window.dispatchEvent(new Event("release")));
  await finished(page);
  assert.equal(await finished(tab), 0);
  assert.deepEqual(actions, []);
});

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("real POST exchanges and ends only its own launch, then detects revocation", { skip: !bin }, async t => {
  const network = t.mock.method(globalThis, "fetch", async () => assert.fail("External lookup"));
  const { reviewFixture, member } = await import("../../lib/build/review-authority.test.fixture");
  const { sql, db, request } = await reviewFixture(t, bin!);
  sql("-c", member);
  const saved = process.env.DEARBUILD_REVIEW_ENABLED;
  process.env.DEARBUILD_REVIEW_ENABLED = "1";
  t.after(() => {
    if (saved === undefined) delete process.env.DEARBUILD_REVIEW_ENABLED;
    else process.env.DEARBUILD_REVIEW_ENABLED = saved;
  });
  const { POST } = await import("../../app/api/build/review/route");
  const statuses: number[] = [];
  const { page, context, actions } = await fixture(t, async (route, _, headers) => {
    // At interception Chrome may not yet have attached Host or Fetch Metadata.
    const response = await POST(request({ headers: { host: "estio.co", "sec-fetch-site": "same-origin",
      "sec-fetch-mode": "same-origin", "sec-fetch-dest": "empty", ...headers }, body: route.request().postData() }));
    statuses.push(response.status);
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers) });
  });
  await context.addCookies([{ name: "active_location_id", value: tenant, url: origin, secure: true, httpOnly: true }]);
  const a = await open(page);
  assert.equal(await finished(a), 1);
  const b = await open(page);
  assert.equal(await finished(b), 1);
  const cookies = async () => (await context.cookies(api)).filter(c => c.name.startsWith("__Secure-DearBuild-Review-"));
  const sessions = await cookies();
  assert.equal(sessions.length, 2);
  assert.ok(sessions.every(c => c.httpOnly && c.secure && c.sameSite === "Strict" &&
    c.value.startsWith("s.") && c.path === "/api/build/review"));
  assert.ok(await a.evaluate(() => window.reviewFixture.review!.end()));
  assert.equal((await cookies()).length, 1);
  assert.equal(await db.buildReviewTicket.count(), 1);
  assert.ok(await b.evaluate(() => window.reviewFixture.review!.check()));
  sql("-c", 'UPDATE "BuildProjectMember" SET "revokedAt"=now()');
  assert.equal(await b.evaluate(() => window.reviewFixture.review!.check()), false);
  assert.ok(await b.evaluate(() => window.reviewFixture.stopped));
  assert.equal(await b.evaluate(() => window.reviewFixture.review!.end()), false);
  assert.deepEqual(actions, ["issue", "exchange", "check", "issue", "exchange", "check", "end", "check", "check"]);
  assert.deepEqual(statuses, [...Array(8).fill(204), 403]);
  assert.equal(network.mock.callCount(), 0);
});
