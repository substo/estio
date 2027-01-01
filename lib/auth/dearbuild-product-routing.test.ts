import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";

const origin = "https://estio.co";
const root = "/api/build";
const feedbackPath = `${root}/library-feedback`;
const contextPath = `${root}/context`;
const existingPaths = [root, `${root}/worker`, `${root}/external`];
const productRoutes = [
  {
    path: `${root}/product-link`,
    load: () => import("../../app/api/build/product-link/route"),
    adminStatus: 400,
    adminError: "Invalid product link",
  },
  {
    path: `${root}/product-memory`,
    load: () => import("../../app/api/build/product-memory/route"),
    adminStatus: 404,
    adminError: "Product memory disabled",
  },
  {
    path: `${root}/product-identity`,
    load: () => import("../../app/api/build/product-identity/route"),
    adminStatus: 404,
    adminError: "Product identity disabled",
  },
];

test("the DearBuild API filesystem routes all have middleware coverage", () => {
  const routeFile = /\/route\.[jt]sx?$/;
  const routes = readdirSync(join(__dirname, "../../app/api/build"), { recursive: true })
    .map(file => `${root}/${file}`)
    .filter(file => routeFile.test(file))
    .map(file => file.replace(routeFile, ""));
  // Review, filing and guidance have separate exact POST-only middleware fixtures.
  assert.deepEqual(routes.sort(), [...existingPaths, contextPath, feedbackPath, ...productRoutes.map(route => route.path),
    `${root}/pilot-setup`, `${root}/owner-panels`, `${root}/owner-chat`, `${root}/chat-relay`, `${root}/review`, `${root}/review-note-association`, `${root}/review-guidance-share`, `${root}/review-guidance`].sort());
});

test("DearBuild Product API middleware and handler boundaries", async t => {
  for (const [key, value] of Object.entries({
    NEXT_PUBLIC_APP_DOMAIN: "estio.co",
    NEXT_PUBLIC_CLERK_DOMAIN: "",
    ESTIO_APP_HOSTS: "estio-app.example",
    SUBSTO_APP_HOSTS: "substo.com",
    DEARBUILD_OWNER_FEEDBACK_ENABLED: undefined,
    DEARBUILD_OWNER_MEMORY_ENABLED: undefined,
    DEARBUILD_OWNER_IDENTITY_ENABLED: undefined,
    DEARBUILD_OWNER_PILOT_SETUP_ENABLED: undefined,
  })) {
    const saved = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
    t.after(() => {
      if (saved === undefined) delete process.env[key];
      else process.env[key] = saved;
    });
  }

  function mockModule(name: string, exports: object) {
    const path = require.resolve(name);
    const saved = require.cache[path];
    require.cache[path] = { exports } as NodeModule;
    t.after(() => {
      if (saved) require.cache[path] = saved;
      else delete require.cache[path];
    });
  }

  const { createRouteMatcher } = await import("@clerk/nextjs/server");
  const session = { userId: null as string | null, actor: null as object | null,
    isAuthenticated: true, sessionStatus: "active", tokenType: "session_token", sessionId: "fixture-session" };
  const auth = Object.assign(async () => session, {
    protect: async () => assert.fail("Product APIs use handler authorization"),
  });
  const clerk = t.mock.fn();
  mockModule("@clerk/nextjs/server", {
    auth,
    createRouteMatcher,
    clerkMiddleware: (callback: (authContext: typeof auth, req: NextRequest) => Promise<Response>) =>
      (req: NextRequest) => {
        clerk();
        return callback(auth, req);
      },
  });
  mockModule("server-only", {});
  mockModule("next/headers", { headers: async () => new Headers({ host: "estio.co" }) });
  let platformRole = "PLATFORM_ADMIN";
  const findUnique = t.mock.fn(async (query: unknown) => {
    assert.deepEqual(query, {
      where: { authRealm_clerkId: { authRealm: "estio", clerkId: "fixture-account" } },
      select: { id: true, authRealm: true, clerkId: true, platformRole: true },
    });
    return { id: "fixture-owner", authRealm: "estio", clerkId: "fixture-account", platformRole };
  });
  let accountState = "active";
  async function $queryRaw(parts: TemplateStringsArray, ...values: unknown[]) {
    assert.match(parts.join("?"), /from access_request a [\s\S]*where a.realm=\? and a.subject=\?/i);
    assert.deepEqual(values, ["estio", "fixture-account"]);
    return [{ state: accountState, usable: true, id: "fixture-request" }];
  }
  mockModule("../db", { __esModule: true, default: { user: { findUnique }, $queryRaw } });
  const fetch = t.mock.method(globalThis, "fetch", async () => assert.fail("Unexpected site lookup"));

  const { default: middleware, config } = await import("../../middleware");
  function request(path: string, host = "estio.co", method = "POST", extra: Record<string, string> = {}) {
    return new NextRequest(`https://${host}${path}`, {
      method,
      headers: { host, origin, "content-type": "application/json", "sec-fetch-site": "same-origin", ...extra },
      body: method === "POST" ? "{" : undefined,
    });
  }

  async function checkBlocked(req: NextRequest) {
    const label = `${req.method} ${req.url}`;
    assert.equal(unstable_doesMiddlewareMatch({ config, url: req.url }), true, label);
    const result = await middleware(req, undefined);
    assert.ok(result, label);
    assert.equal(result.status, 404, label);
    assert.equal(await result.text(), "Not Found", label);
    for (const header of ["location", "x-middleware-rewrite", "x-middleware-next"]) {
      assert.equal(result.headers.get(header), null, label);
    }
  }

  async function checkPass(req: NextRequest) {
    assert.equal(unstable_doesMiddlewareMatch({ config, url: req.url }), true, req.url);
    const before = clerk.mock.callCount();
    const result = await middleware(req, undefined);
    assert.ok(result, req.url);
    assert.equal(result.status, 200, req.url);
    assert.equal(result.headers.get("x-middleware-next"), "1", req.url);
    assert.equal(result.headers.get("location"), null);
    assert.equal(result.headers.get("x-middleware-rewrite"), null);
    assert.equal(clerk.mock.callCount(), before + 1, req.url);
  }

  await t.test("reserved variants and non-Estio hosts stop before Clerk and site lookup", async () => {
    for (const { path } of productRoutes) {
      for (const variant of [path.toUpperCase(), path.replace("/api/", "/%61pi/"), path.replace("/product-", "/%70roduct-"),
        path.replace("/product-", "%2Fproduct-"), `${path}%2F`, `${path}//`, `${path}.js`, `${path}-extra`, `${path}/child`, `${path}/file.js`]) {
        await checkBlocked(request(variant, "estio.co", "GET"));
      }
      for (const host of ["substo.com", "customer.example", "estio.co.example"]) {
        for (const method of ["GET", "HEAD", "POST"]) {
          for (const suffix of ["", "/"]) {
            await checkBlocked(request(path + suffix, host, method, { "x-forwarded-host": "estio.co" }));
          }
        }
      }
    }
    for (const path of [`${root}/other`, `${root}/worker/child`, `${root}/external/child`]) {
      await checkBlocked(request(path));
    }
    assert.equal(clerk.mock.callCount(), 0);
    assert.equal(fetch.mock.callCount(), 0);
  });

  await t.test("existing DearBuild API entries still pass through Clerk", async () => {
    for (const path of existingPaths) {
      for (const suffix of ["", "/"]) await checkPass(request(path + suffix));
    }
  });

  await t.test("project context requires the exact Estio path and rejects a browser session", async () => {
    const before = clerk.mock.callCount();
    for (const host of ["substo.com", "customer.example"]) await checkBlocked(request(contextPath, host));
    for (const suffix of ["/", "/child", "%2F", ".js"]) await checkBlocked(request(contextPath + suffix));
    assert.equal(clerk.mock.callCount(), before);
    const req = request(contextPath, "estio.co", "POST", {
      authorization: "Bearer dbctx_" + "0".repeat(64),
      cookie: "fixture=browser",
    });
    session.userId = "fixture-account";
    try {
      await checkPass(req);
    } finally {
      session.userId = null;
    }
    const { POST } = await import("../../app/api/build/context/route");
    const response = await POST(req);
    assert.equal(response.status, 404);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.equal(req.bodyUsed, false);
  });

  await t.test("account approval precedes Product authorization even for platform administrators", async () => {
    const before = findUnique.mock.callCount();
    session.userId = "fixture-account";
    try {
      for (const state of ["pending", "suspended", "revoked"]) {
        accountState = state;
        for (const { path } of productRoutes) {
          const req = request(path);
          const result = await middleware(req, undefined);
          assert.ok(result);
          assert.equal(result.status, 403);
          assert.deepEqual(await result.json(), { error: "Access requires approval" });
          assert.equal(result.headers.get("x-middleware-next"), null);
          assert.equal(req.bodyUsed, false);
        }
      }
      assert.equal(findUnique.mock.callCount(), before);
    } finally {
      accountState = "active";
      session.userId = null;
    }
  });

  await t.test("owner feedback uses the exact Estio path, checks account approval and defaults off", async () => {
    for (const host of ["substo.com", "customer.example", "estio.co.example"])
      await checkBlocked(request(feedbackPath, host, "POST", {"x-forwarded-host":"estio.co"}));
    for (const suffix of ["/", "/child", "%2F", ".js"]) await checkBlocked(request(feedbackPath + suffix));
    session.userId = "fixture-account";
    try {
      accountState = "revoked";
      const denied = request(feedbackPath);
      assert.equal((await middleware(denied, undefined))?.status,403);
      assert.equal(denied.bodyUsed,false);
      accountState = "active";
      const req = request(feedbackPath, "estio.co", "POST", {
        "x-forwarded-host":"estio.co", "x-forwarded-proto":"https", "x-forwarded-port":"443",
      });
      await checkPass(req);
      const { POST } = await import("../../app/api/build/library-feedback/route");
      const result = await POST(req);
      assert.equal(result.status,403);
      assert.equal(result.headers.get("cache-control"),"private, no-store");
      assert.equal(req.bodyUsed,false);
    } finally {
      accountState = "active";
      session.userId = null;
    }
  });

  await t.test("pilot setup has one Estio path and is off by default", async () => {
    const path = `${root}/pilot-setup`;
    for (const host of ["substo.com", "customer.example"]) await checkBlocked(request(path, host));
    for (const suffix of ["/", "/child", "%2F", ".js"]) await checkBlocked(request(path + suffix));
    const req = request(path);
    await checkPass(req);
    const { POST } = await import("../../app/api/build/pilot-setup/route");
    assert.equal((await POST(req)).status, 404);
    assert.equal(req.bodyUsed, false);
  });

  for (const { path, load, adminStatus, adminError } of productRoutes) {
    await t.test(`${path} passes through Clerk to its own authorization and defaults`, async () => {
      for (const suffix of ["", "/"]) await checkPass(request(path + suffix));
      await checkPass(request(path, "estio-app.example", "GET"));
      const www = await middleware(request(path, "www.estio.co"), undefined);
      assert.equal(www?.status, 308);
      assert.equal(www?.headers.get("location"), origin + path);

      const before = clerk.mock.callCount();
      for (const [hop, status] of [["loop", 508], ["busy", 503]] as const) {
        const forwarded = await middleware(request(path, "estio.co", "POST", {
          "next-action": "fixture", "x-action-forwarded": "1", "x-estio-action-hop": hop,
        }), undefined);
        assert.equal(forwarded?.status, status);
        assert.equal(forwarded?.headers.get("cache-control"), "no-store");
      }
      assert.equal(clerk.mock.callCount(), before);

      const { POST } = await load();
      async function send(req: NextRequest, status: number, error: string) {
        await checkPass(req);
        const result = await POST(req);
        assert.equal(result.status, status);
        assert.equal(result.headers.get("cache-control"), "private, no-store");
        assert.deepEqual(await result.json(), { error });
        if (status !== 400) assert.equal(req.bodyUsed, false);
      }

      const beforeReads = findUnique.mock.callCount();
      session.userId = null;
      await send(request(path), 403, "Forbidden");
      session.userId = "fixture-account";
      session.actor = {};
      await send(request(path), 403, "Forbidden");
      assert.equal(findUnique.mock.callCount(), beforeReads);
      session.actor = null;
      platformRole = "STANDARD";
      await send(request(path), 403, "Forbidden");
      platformRole = "PLATFORM_ADMIN";
      await send(request(path, "estio.co", "POST", {
        origin: "https://other.example", "x-forwarded-host": "other.example",
      }), 403, "Forbidden");
      await send(request(path, "estio.co", "POST", { "sec-fetch-site": "cross-site" }), 403, "Forbidden");
      await send(request(path), adminStatus, adminError);
      assert.equal(findUnique.mock.callCount(), beforeReads + 4);
    });
  }
  assert.equal(fetch.mock.callCount(), 0);
});
