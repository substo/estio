import assert from "node:assert/strict";
import { after, before, test, type TestContext } from "node:test";
import { build } from "esbuild";
import { chromium, type Browser, type Page, type Route } from "playwright";
import type {} from "./review-host-signals.test.fixture";

const origin = "https://estio.co";
const launcher = origin + "/dearbuild", library = origin + "/studio/library";
const tenant = origin + "/api/studio/tenant-context";
const valid = { locationId: "private-location", studioUnavailable: false };
const headers = { "cache-control": "private, no-store" };
let browser: Browser, bundle: string;

before(async () => {
  const built = await build({
    entryPoints: ["tests/dearbuild-picker/review-host-signals.test.fixture.tsx"],
    platform: "browser", bundle: true, write: false, jsx: "automatic",
    define: { "process.env.NODE_ENV": '"development"' },
    plugins: [{
      name: "simulated-clerk",
      setup(plugin) {
        plugin.onResolve({ filter: /^@clerk\/nextjs$/ }, args => ({ path: args.path, namespace: "offline" }));
        plugin.onLoad({ filter: /.*/, namespace: "offline" }, () => ({
          contents: "export const useAuth = () => window.signals.auth, useClerk = () => window.signals.clerk;",
        }));
      },
    }],
  });
  bundle = built.outputFiles[0].text.replaceAll("</script", "<\\/script");
  browser = await chromium.launch({ channel: "chrome", args: [
    "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND", "--no-proxy-server",
  ] });
});
after(async () => browser?.close());

const allow = (route: Route) => route.fulfill({ json: valid, headers });
async function fixture(t: TestContext, initial = "", url = launcher, read = allow) {
  const context = await browser.newContext({ serviceWorkers: "block" });
  context.setDefaultTimeout(5000);
  const actions: string[] = [], failures: string[] = [];
  context.on("page", page => {
    page.on("pageerror", e => failures.push(e.name));
    page.on("console", msg => {
      if (/private-(location|user|session)/.test(msg.text())) failures.push("identity in console");
    });
  });
  await context.route("**/*", async route => {
    const req = route.request();
    if (req.isNavigationRequest() && [url, library].includes(req.url())) {
      return route.fulfill({ contentType: "text/html",
        body: '<!doctype html><main></main><script>window.initial=' + JSON.stringify(initial) + ';\n' + bundle + '</script>' });
    }
    const h = await req.allHeaders();
    if (req.url() === tenant) {
      if (req.method() !== "GET" || h.authorization || h.referer || h["x-studio-tenant"] ||
          Object.keys(h).some(key => key.startsWith("x-dearbuild-")) || req.postData()) failures.push("tenant request");
      return read(route);
    }
    if (req.url() === origin + "/api/build/review" && req.method() === "POST") {
      const action = h["x-dearbuild-review-action"];
      actions.push(action);
      if (h["x-studio-tenant"] !== valid.locationId) failures.push("Review tenant");
      return route.fulfill({ status: 204,
        headers: action === "issue" ? { "x-dearbuild-review-launch": "a".repeat(32) } : {} });
    }
    if (!req.url().endsWith("/favicon.ico")) failures.push("unexpected request");
    return route.abort();
  });
  t.after(async () => {
    try {
      assert.deepEqual(failures, []);
      for (const page of context.pages()) {
        assert.ok(await page.evaluate(() => window.signals.private && !localStorage.length && !sessionStorage.length &&
          !window.name && !document.cookie && !document.body.innerText.includes("private-")));
      }
    } finally { await context.close(); }
  });
  const page = await context.newPage();
  await page.goto(url);
  return { page, context, actions };
}

async function current(page: Page) {
  await page.waitForFunction(() => !!window.signals.host?.current(), undefined, { polling: 20 });
}
async function stopped(page: Page) {
  await page.waitForFunction(() => window.signals.subscribed() === 0 && !window.signals.host, undefined, { polling: 20 });
  assert.ok(await page.evaluate(() => {
    const s = window.signals;
    const before = s.reads;
    s.render();
    window.dispatchEvent(new Event("focus"));
    return !s.host && (!s.previous || (s.previous.signal.aborted && !s.previous.current())) && before === s.reads;
  }));
}
async function launch(page: Page) {
  await current(page);
  const [tab] = await Promise.all([page.waitForEvent("popup"), page.getByRole("button").click()]);
  await tab.waitForLoadState();
  await tab.waitForFunction(() => window.signals.ready === 1);
  assert.ok(await page.evaluate(() => window.signals.sent && !!window.signals.host?.current()));
  return tab;
}

test("both real hosts survive focus transfer, complete the handshake and end once", async t => {
  const { page, actions } = await fixture(t);
  const tab = await launch(page);
  for (const document of [page, tab]) {
    assert.ok(await document.evaluate(() => {
      const value = window.signals.host!.current()!;
      return Object.isFrozen(value) && Object.keys(value).sort().join() === "account,location,session" &&
        value.account === "private-user" && value.session === "private-session" && value.location === "private-location";
    }));
  }
  assert.ok(await tab.evaluate(() => window.signals.review!.end()));
  assert.deepEqual(actions, ["issue", "exchange", "check", "end"]);
});

for (const initial of ["loading", "hydrating"]) {
  test("no tenant request during Clerk " + initial, async t => {
    const { page } = await fixture(t, initial);
    assert.ok(await page.evaluate(() => {
      const s = window.signals;
      if (s.host || s.reads) return false;
      s.auth.isLoaded = true;
      s.clerk.loaded = true;
      s.clerk.status = "ready";
      s.status("ready");
      s.render();
      return true;
    }));
    await current(page);
  });
}
for (const initial of ["signed-out", "missing", "actor", "wrong-tenant"]) {
  test("initial refusal without a tenant read for " + initial, async t => {
    const { page, actions } = await fixture(t, initial, initial === "wrong-tenant" ? library : launcher);
    await stopped(page);
    assert.equal(await page.evaluate(() => window.signals.reads), 0);
    assert.deepEqual(actions, []);
  });
}

for (const change of ["userId", "sessionId", "actor", "isSignedIn", "isLoaded", "hint", "emission", "status",
  "expired", "unmount", "restore", "pagehide", "history", "freeze", "stale"]) {
  test("permanent invalidation on " + change + " even after reversal", async t => {
    const { page } = await fixture(t);
    await current(page);
    assert.ok(await page.evaluate(change => {
      const s = window.signals, original = { ...s.auth }, host = s.host!;
      if (change === "emission") {
        s.emit({ ...s.clerk.session, actor: {} });
        s.emit(s.clerk.session);
      } else if (change === "status") {
        s.status("degraded"); s.status("ready");
      } else if (change === "expired") {
        const previous = s.clerk.session.expireAt;
        s.clerk.session.expireAt = new Date(0);
        host.current();
        s.clerk.session.expireAt = previous;
      } else if (change === "unmount") {
        s.unmount(); s.render();
      } else if (change === "restore") {
        window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
      } else if (change === "pagehide") {
        window.dispatchEvent(new PageTransitionEvent("pagehide"));
      } else if (change === "freeze") {
        document.dispatchEvent(new Event("freeze"));
      } else if (change === "history") {
        history.pushState({}, "", "?other"); history.replaceState({}, "", "/dearbuild");
      } else if (change === "stale") {
        const now = Date.now;
        Date.now = () => now() + 61_000;
        host.current();
        Date.now = now;
      } else {
        const saved = s.hint;
        if (change === "hint") s.hint = { ...saved!, location: "other" };
        else Object.assign(s.auth, { [change]: change.startsWith("is") ? false : "different" });
        s.render();
        s.hint = saved;
        Object.assign(s.auth, original);
        s.render();
      }
      return host.signal.aborted && !host.current();
    }, change));
    await stopped(page);
  });
}

for (const change of ["launcher logout", "rendered tenant", "Library session"]) {
  test("either document can stop an active handshake on " + change, async t => {
    const { page, actions } = await fixture(t);
    const tab = await launch(page);
    const target = change === "launcher logout" ? page : tab;
    await target.evaluate(change => {
      const s = window.signals;
      if (change === "rendered tenant") {
        s.rendered = "different"; s.render();
        s.rendered = "private-location"; s.render();
      } else {
        s.emit(change === "launcher logout" ? null : { ...s.clerk.session, id: "another" });
        s.emit(s.clerk.session);
      }
    }, change);
    await stopped(target);
    assert.ok(await tab.evaluate(async () => window.signals.stopped && !await window.signals.review!.check()));
    assert.deepEqual(actions, ["issue", "exchange", "check"]);
  });
}

const refusals: Record<string, (route: Route) => Promise<void>> = {
  "Location mismatch": route => route.fulfill({ json: { ...valid, locationId: "other" }, headers }),
  "no Location": route => route.fulfill({ json: { ...valid, locationId: null }, headers }),
  unavailable: route => route.fulfill({ json: { ...valid, studioUnavailable: true }, headers }),
  "missing availability": route => route.fulfill({ json: { locationId: valid.locationId }, headers }),
  "duplicate Location": route => route.fulfill({ contentType: "application/json", headers,
    body: '{"locationId":"other","locationId":"private-location","studioUnavailable":false}' }),
  malformed: route => route.fulfill({ contentType: "application/json", body: "{", headers }),
  "wrong type": route => route.fulfill({ contentType: "text/plain", body: JSON.stringify(valid), headers }),
  unauthorized: route => route.fulfill({ status: 401, json: valid, headers }),
  cacheable: route => route.fulfill({ json: valid }),
  redirect: route => route.fulfill({ status: 302, headers: { location: origin + "/unexpected" } }),
  offline: route => route.abort(),
};
for (const [reason, deny] of Object.entries(refusals)) {
  test("tenant refusal stays terminal after " + reason, async t => {
    let calls = 0;
    const { page, actions } = await fixture(t, "", launcher, route => ++calls === 1 ? deny(route) : allow(route));
    await stopped(page);
    assert.equal(calls, 1);
    assert.deepEqual(actions, []);
  });
}

test("a superseded matching response cannot republish before the new read", async t => {
  const { page, context } = await fixture(t);
  await current(page);
  const a = Promise.withResolvers<void>(), b = Promise.withResolvers<void>();
  let count = 0;
  await context.route(tenant, async route => {
    await (++count === 1 ? a.promise : b.promise);
    await allow(route);
  });
  const first = context.waitForEvent("request", r => r.url() === tenant);
  assert.ok(await page.evaluate(() => {
    const host = window.signals.host!;
    window.dispatchEvent(new Event("focus"));
    return !host.current();
  }));
  await first;
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow")));
  const next = context.waitForEvent("request", r => r.url() === tenant);
  a.resolve();
  await next;
  assert.ok(await page.evaluate(() => !window.signals.host && !window.signals.previous!.current()));
  b.resolve();
  await current(page);
  assert.equal(count, 2);
});

test("hidden opener remains live, visibility return observes a switch despite another focus", async t => {
  const { page, context, actions } = await fixture(t);
  const tab = await launch(page);
  const gate = Promise.withResolvers<void>();
  let count = 0;
  await context.route(tenant, async route => {
    await gate.promise;
    if (++count === 1) await refusals["Location mismatch"](route);
    else await allow(route);
  });
  const pending = context.waitForEvent("request", r => r.url() === tenant);
  assert.ok(await page.evaluate(() => {
    const s = window.signals, before = s.reads;
    const host = s.host!;
    window.dispatchEvent(new Event("blur"));
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    if (!host.current() || before !== s.reads) return false;
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    return !host.current() && s.reads === before + 1;
  }));
  await pending;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  gate.resolve();
  await stopped(page);
  assert.equal(count, 1);
  assert.ok(await tab.evaluate(() => window.signals.stopped));
  assert.deepEqual(actions, ["issue", "exchange", "check"]);
});

for (const change of ["logout", "unmount", "late"]) {
  test("a held tenant response cannot revive the host after " + change, async t => {
    const { page } = await fixture(t);
    await current(page);
    // Hold the body after the browser fetch succeeds, even if the request is aborted.
    await page.evaluate(() => {
      const text = Response.prototype.text;
      Response.prototype.text = async function() {
        const value = await text.call(this);
        document.title = "held";
        await new Promise(resolve => window.addEventListener("release", resolve, { once: true }));
        document.title = "released";
        return value;
      };
      window.dispatchEvent(new Event("focus"));
    });
    await page.waitForFunction(() => document.title === "held");
    await page.evaluate(change => {
      if (change === "logout") window.signals.emit(null);
      if (change === "unmount") window.signals.unmount();
      if (change === "late") {
        const now = Date.now;
        Date.now = () => now() + 9_000;
      }
      window.dispatchEvent(new Event("release"));
    }, change);
    await page.waitForFunction(() => document.title === "released");
    await stopped(page);
  });
}

test("a held Review check cannot report readiness after the opener changes session", async t => {
  const { page, context, actions } = await fixture(t);
  await current(page);
  const gate = Promise.withResolvers<void>();
  await context.route(origin + "/api/build/review", async route => {
    if (route.request().headers()["x-dearbuild-review-action"] === "check") {
      await gate.promise;
      return route.fulfill({ status: 204 });
    }
    await route.fallback();
  });
  const pending = context.waitForEvent("request", r => r.headers()["x-dearbuild-review-action"] === "check");
  const [tab] = await Promise.all([page.waitForEvent("popup"), page.getByRole("button").click()]);
  await pending;
  await page.evaluate(() => {
    window.signals.emit({ ...window.signals.clerk.session, id: "another" });
    window.signals.emit(window.signals.clerk.session);
  });
  gate.resolve();
  await stopped(page);
  await tab.waitForFunction(() => window.signals.finished);
  assert.equal(await tab.evaluate(() => window.signals.ready), 0);
  assert.deepEqual(actions, ["issue", "exchange"]);
});

test("a full reload does not reuse the original hint", async t => {
  const { page } = await fixture(t);
  await current(page);
  await page.reload();
  await stopped(page);
  assert.equal(await page.evaluate(() => window.signals.reads), 0);
});

test("scheduled refresh notices a switch without a focus event", async t => {
  const { context, page } = await fixture(t);
  await current(page);
  await page.clock.install();
  // Schedule the next refresh under the controlled clock.
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await current(page);
  await context.route(tenant, refusals["Location mismatch"]);
  await page.clock.fastForward(41_000);
  await stopped(page);
});

test("matching tenant reads cannot override an independent Review denial", async t => {
  const { page, context, actions } = await fixture(t);
  await current(page);
  let denied = 0;
  await context.route(origin + "/api/build/review", async route => {
    if (route.request().headers()["x-dearbuild-review-action"] === "check") {
      denied++;
      return route.fulfill({ status: 403 });
    }
    await route.fallback();
  });
  const [tab] = await Promise.all([page.waitForEvent("popup"), page.getByRole("button").click()]);
  await tab.waitForLoadState();
  await tab.waitForFunction(() => window.signals.finished);
  assert.equal(denied, 1);
  assert.deepEqual(actions, ["issue", "exchange"]);
  assert.ok(await tab.evaluate(() => !!window.signals.host?.current() && !window.signals.ready && !window.signals.review));
});

async function holdFocus(page: Page) {
  const request = Promise.withResolvers<Route>();
  await page.route(tenant, route => request.resolve(route), { times: 1 });
  assert.ok(await page.evaluate(() => {
    const host = window.signals.host!;
    window.dispatchEvent(new Event("focus"));
    return !host.current() && !host.signal.aborted;
  }));
  return request.promise;
}

async function paused(tab: Page) {
  assert.deepEqual(await tab.evaluate(async () => {
    const s = window.signals;
    return [await s.review!.check(), s.stopped, s.ready, s.suspensions];
  }), [false, false, 1, [true]]);
}

async function resumed(tab: Page) {
  await tab.waitForFunction(() => window.signals.suspensions.length === 2);
  assert.deepEqual(await tab.evaluate(() => {
    const s = window.signals;
    return [s.stopped, s.ready, s.suspensions];
  }), [false, 1, [true, false]]);
}

const startup = ["issue", "exchange", "check"];
for (const side of ["DearBuild", "Library"]) {
  test(side + " focus survives a matching tenant read across multiple lifetime polls", async t => {
    const { page, actions } = await fixture(t);
    const tab = await launch(page);
    const target = side === "DearBuild" ? page : tab;
    const held = await holdFocus(target);
    await paused(tab);
    await new Promise(resolve => setTimeout(resolve, 1500));
    await paused(tab);
    assert.ok(await target.evaluate(() => !window.signals.host && !window.signals.previous!.current()));
    await allow(held);
    await current(target);
    await resumed(tab);
    assert.deepEqual(actions, startup);
    assert.ok(await tab.evaluate(() => window.signals.review!.check()));
    assert.ok(await tab.evaluate(() => window.signals.review!.end()));
    assert.deepEqual(actions, [...startup, "check", "end"]);
  });

  for (const loss of ["late mismatch", "unmount", "logout", "navigation", "expired sample", "read timeout"]) {
    test(side + " cannot resume after " + loss + " during focus revalidation", async t => {
      const { page, actions } = await fixture(t);
      const tab = await launch(page);
      const target = side === "DearBuild" ? page : tab;
      const held = await holdFocus(target);
      await paused(tab);
      if (loss === "late mismatch") {
        await new Promise(resolve => setTimeout(resolve, 400));
        await paused(tab);
        await refusals["Location mismatch"](held);
      } else {
        await target.evaluate(loss => {
          if (loss === "unmount") window.signals.unmount();
          if (loss === "logout") window.signals.emit(null);
          if (loss === "navigation") history.pushState({}, "", "?changed");
          if (loss === "expired sample" || loss === "read timeout") {
            const now = Date.now;
            Date.now = () => now() + (loss === "expired sample" ? 61_000 : 9_000);
            window.signals.previous!.current();
          }
        }, loss);
        await allow(held);
      }
      await tab.waitForFunction(() => window.signals.stopped);
      assert.ok(await target.evaluate(() => window.signals.previous!.signal.aborted));
      assert.ok(await tab.evaluate(async () => {
        const s = window.signals;
        return s.ready === 1 && s.suspensions.length === 1 && !await s.review!.check() && !await s.review!.end();
      }));
      assert.deepEqual(actions, startup);
    });
  }

  for (const outcome of ["during pause", "after resume", "denied"]) {
    test(side + " focus invalidates an outstanding Check " + outcome, async t => {
      const { page, context, actions } = await fixture(t);
      const tab = await launch(page);
      const request = Promise.withResolvers<Route>();
      await context.route(origin + "/api/build/review", route => request.resolve(route), { times: 1 });
      const result = tab.evaluate(() => window.signals.review!.check());
      const check = await request.promise;
      assert.equal(check.request().headers()["x-dearbuild-review-action"], "check");
      const held = await holdFocus(side === "DearBuild" ? page : tab);
      await paused(tab);
      if (outcome === "after resume") {
        await allow(held);
        await resumed(tab);
      }
      await check.fulfill({ status: outcome === "denied" ? 403 : 204 });
      assert.equal(await result, false);
      if (outcome !== "after resume") await allow(held);
      if (outcome === "denied") {
        assert.ok(await tab.evaluate(() => window.signals.stopped));
      } else {
        await resumed(tab);
        assert.ok(await tab.evaluate(() => window.signals.review!.check()));
      }
      assert.deepEqual(actions, outcome === "denied" ? startup : [...startup, "check"]);
    });
  }
}

test("overlapping rechecks require fresh matches from both tabs, including a superseding event", async t => {
  const { page, actions } = await fixture(t);
  const tab = await launch(page);
  const first = await holdFocus(page), second = await holdFocus(tab);
  const next = Promise.withResolvers<Route>();
  await page.route(tenant, route => next.resolve(route), { times: 1 });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await allow(first);
  const third = await next.promise;
  await allow(second);
  await current(tab);
  await paused(tab);
  await allow(third);
  await resumed(tab);
  assert.deepEqual(actions, startup);
});

for (const loss of ["exit", "closed opener", "session expiry", "suspension timeout"]) {
  test("a pending opener cannot prevent " + loss, async t => {
    const { page, actions } = await fixture(t);
    const tab = await launch(page);
    const held = await holdFocus(page);
    await paused(tab);
    if (loss === "closed opener") await page.close();
    else if (loss === "exit") assert.equal(await tab.evaluate(() => window.signals.review!.end()), false);
    else await tab.evaluate(loss => {
      const now = Date.now;
      Date.now = () => now() + (loss === "session expiry" ? 600_000 : 15_000);
    }, loss);
    await tab.waitForFunction(() => window.signals.stopped);
    if (!page.isClosed()) await allow(held);
    assert.equal(await tab.evaluate(() => window.signals.review!.check()), false);
    assert.deepEqual(actions, startup);
  });
}

for (const stage of ["issue", "check"]) {
  test("a focus recheck during initial " + stage + " prevents stale delivery", async t => {
    const { page, context, actions } = await fixture(t);
    await current(page);
    const request = Promise.withResolvers<Route>();
    await context.route(origin + "/api/build/review", async route => {
      if (route.request().headers()["x-dearbuild-review-action"] === stage) request.resolve(route);
      else await route.fallback();
    });
    const [tab] = await Promise.all([page.waitForEvent("popup"), page.getByRole("button").click()]);
    const response = await request.promise;
    const target = stage === "issue" ? page : tab;
    const held = await holdFocus(target);
    await allow(held);
    await current(target);
    await response.fulfill({ status: 204,
      headers: stage === "issue" ? { "x-dearbuild-review-launch": "a".repeat(32) } : {} });
    await tab.waitForFunction(() => window.signals.finished);
    assert.ok(await tab.evaluate(() => !window.signals.ready && !window.signals.review));
    assert.deepEqual(actions, stage === "issue" ? [] : ["issue", "exchange"]);
  });
}
