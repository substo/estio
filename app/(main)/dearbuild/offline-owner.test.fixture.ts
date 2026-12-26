import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import type { TestContext } from "node:test";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { buildTestAdmin, buildTestDatabase } from "@/lib/build/test-postgres";
import { open, reply } from "./offline-browser";

export async function openOwner(t: TestContext, bin: string, width: number) {
  return openOwnerWith(t, width, async () => {
    const fixture = await buildTestDatabase(t, bin);
    return { db: fixture.db, ...await buildTestAdmin(t, fixture) };
  });
}

type Owner = Pick<Awaited<ReturnType<typeof buildTestAdmin>>, "admin" | "session"> & {
  db: Awaited<ReturnType<typeof buildTestDatabase>>["db"];
  guidance?: Record<"share" | "review", (request: Request) => Promise<Response>>;
};

/** Share one synthetic sign-in and database across independent Workspace visits. */
export async function ownerSession<T extends Owner>(t: TestContext, prepare: () => Promise<T>) {
  const fetch = t.mock.method(globalThis, "fetch", async () => assert.fail("Unexpected external request"));
  t.after(() => assert.equal(fetch.mock.callCount(), 0));
  for (const [key, value] of Object.entries({
    NEXT_PUBLIC_APP_DOMAIN: "estio.co", NEXT_PUBLIC_CLERK_DOMAIN: "",
    ESTIO_APP_HOSTS: "estio.co", SUBSTO_APP_HOSTS: "substo.com",
    DEARBUILD_OWNER_IDENTITY_ENABLED: "1", DEARBUILD_OWNER_MEMORY_ENABLED: "1",
  })) {
    const saved = process.env[key];
    process.env[key] = value;
    t.after(() => { if (saved === undefined) delete process.env[key]; else process.env[key] = saved; });
  }

  const { createRouteMatcher } = await import("@clerk/nextjs/server");
  const fixture = await prepare();
  const { session, admin, guidance } = fixture;
  const requestHeaders = new AsyncLocalStorage<Headers>();
  const nextHeaders = require("next/headers");
  const ambient = nextHeaders.headers;
  nextHeaders.headers = async () => requestHeaders.getStore() ?? ambient();
  // Extend only buildTestAdmin's temporary module. It restores the real module on teardown.
  const auth = Object.assign(async () => session, {
    protect: async () => assert.fail("Build APIs authorize in the handler"),
  });
  const visits = new WeakMap<NextRequest,number>();
  Object.assign(require("@clerk/nextjs/server"), {
    createRouteMatcher,
    clerkMiddleware: (callback: (authContext: typeof auth, req: NextRequest) => Promise<Response>) =>
      (req: NextRequest) => { visits.set(req,(visits.get(req) ?? 0)+1); return callback(auth, req); },
  });
  const { default: middleware, config } = await import("../../../middleware");
  const workspace = await import("../../api/build/route");
  const handlers = {
    "GET /api/build": workspace.GET,
    "POST /api/build/owner-chat": async (req: NextRequest) => (await import("../../api/build/owner-chat/route")).POST(req),
    "GET /api/build/owner-panels": (await import("../../api/build/owner-panels/route")).GET,
    "POST /api/build/pilot-setup": (await import("../../api/build/pilot-setup/route")).POST,
    "POST /api/build": workspace.POST,
    "POST /api/build/product-link": (await import("../../api/build/product-link/route")).POST,
    "POST /api/build/review-note-association": (await import("../../api/build/review-note-association/route")).POST,
    "POST /api/build/review-guidance": guidance?.review,
    "POST /api/build/review-guidance-share": guidance?.share,
    "POST /api/build/product-memory": (await import("../../api/build/product-memory/route")).POST,
    "POST /api/build/product-identity": (await import("../../api/build/product-identity/route")).POST,
  };
  type Route = keyof typeof handlers;
  type PostRoute = Extract<Route, `POST ${string}`>;

  async function dispatch(route: Route, call: { method: string; url: string; body?: string; headers: Record<string, string> },
    status: number | readonly number[]) {
    const origin = "https://estio.co";
    const req = new NextRequest(origin + call.url, {
      method: call.method, body: call.body,
      headers: { ...call.headers, host: "estio.co", origin, "sec-fetch-site": "same-origin",
        "x-forwarded-host": "estio.co", "x-forwarded-proto": "https", "x-forwarded-port": "443" },
    });
    const result = await requestHeaders.run(req.headers, async () => {
      assert.equal(unstable_doesMiddlewareMatch({ config, url: req.url }), true);
      const pass = await middleware(req, undefined);
      assert.equal(pass?.status, 200, route);
      assert.equal(pass.headers.get("x-middleware-next"), "1");
      assert.equal(pass.headers.get("location"), null);
      assert.equal(pass.headers.get("x-middleware-rewrite"), null);
      assert.equal(visits.get(req),1);
      const handler = handlers[route];
      assert.ok(handler, route);
      return handler(req);
    });
    if (typeof status === "number") assert.equal(result.status, status, route);
    else assert.ok(status.includes(result.status), route);
    assert.equal(result.headers.get("cache-control"), route.includes("/api/build/") ? "private, no-store" : "no-store");
    const text = await result.text();
    const output: unknown = JSON.parse(text);
    return { status: result.status, text, output };
  }

  // Keep setup and direct denial probes separate from the browser request trace.
  async function post(route: PostRoute, input: unknown, status = 200) {
    const { output } = await dispatch(route, {
      method: "POST", url: route.slice("POST ".length), body: JSON.stringify(input),
      headers: { "content-type": "application/json" },
    }, status);
    return output;
  }

  return { fixture, post, dispatch, db: fixture.db, session, admin, project: admin.project };
}

export async function openOwnerWith<T extends Owner>(t: TestContext, width: number, prepare: () => Promise<T>) {
  const owner = await ownerSession(t, prepare);
  return { ...owner, ...await openOwnerVisit(t, width, owner) };
}

export async function openOwnerVisit(t: TestContext, width: number,
  { dispatch, fixture }: Awaited<ReturnType<typeof ownerSession>>, search = "") {
  const { page, documents } = await open(t, { width, search, guidance: !!fixture.guidance });
  // Keep interval polls out of the deliberate request sequence.
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  let documentNumber = 0, index = 0;
  async function next(route: Parameters<typeof dispatch>[0], { status = 200, loseReceipt = false, talkId = "", hold = false } = {}) {
    if (documents() !== documentNumber) {
      documentNumber = documents();
      index = 0;
    }
    const i = index++;
    await page.waitForFunction(i => window.dearBuildFixture?.calls.length > i, i);
    const call = await page.evaluate(i => {
      const { method, url, headers, body, input } = window.dearBuildFixture.calls[i];
      return { method, url, headers, body, input };
    }, i);
    if (talkId) assert.equal(route, "GET /api/build");
    assert.equal(call.method + " " + call.url, route + (talkId ? "?talk=" + encodeURIComponent(talkId) : ""));
    if (route === "POST /api/build") assert.partialDeepStrictEqual(call.input, { action: "talk" });
    const result = await dispatch(route, call, status);
    const deliver = () => reply(page, i, result.status, result.text, true);
    if (loseReceipt) await page.evaluate(i => window.dearBuildFixture.disconnect(i), i);
    else if (!hold) await deliver();
    return { ...call, output: result.output, deliver };
  }
  async function noMoreCalls() {
    await page.clock.runFor(250);
    assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), index);
    return index;
  }
  return { page, next, noMoreCalls };
}
