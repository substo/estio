import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { unstable_doesMiddlewareMatch, unstable_getResponseFromNextConfig } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import middleware, { config } from "../../middleware";
import { classifySubstoRoute, safeAuthRedirect, signedInHandoff, SIGNED_IN_HANDOFF_WINDOW_MS, skipsLegacyEstioMiddleware, substoPlatformSiteRewrite } from "./host-routing-policy";

test("API and application paths with file suffixes still run the brand firewall", () => {
  for (const pathname of [
    "/api/__clerk/npm/@clerk/clerk-js@latest/dist/clerk.browser.js",
    "/api/studio/workspaces/id/records/export.csv",
    "/studio/workspace/id/library/file.svg",
    "/admin/properties/id.js",
  ]) {
    assert.equal(unstable_doesMiddlewareMatch({ config, url: `https://studio.example.com${pathname}` }), true, pathname);
  }
  assert.equal(unstable_doesMiddlewareMatch({ config, url: "https://studio.example.com/_next/static/chunks/app.js" }), false);
});

test("Substo admits its app routes and exact profile webhook at path boundaries", () => {
  assert.equal(classifySubstoRoute("/api/webhooks/clerk-profile"), "webhook");
  for (const path of ["/api/webhooks/clerk", "/api/webhooks/clerk-profile/nested", "/api/webhooks/clerk-profile-malicious", "/api/webhooks/clerk-profile.json"]) assert.equal(classifySubstoRoute(path), "blocked");
  assert.equal(classifySubstoRoute("/"), "root");
  assert.equal(classifySubstoRoute("/sign-in/factor-one"), "auth");
  assert.equal(classifySubstoRoute("/studio/workspace/id/library"), "studio");
  assert.equal(classifySubstoRoute("/account/connections"), "profile");
  assert.equal(classifySubstoRoute("/account/connections/google-youtube/callback"), "profile");
  assert.equal(classifySubstoRoute("/account/connections-malicious"), "blocked");
  assert.equal(classifySubstoRoute("/account/billing"), "blocked");
  assert.equal(classifySubstoRoute("/api/studio/workspaces/id/records/export.csv"), "studio-api");
  for (const pathname of ["/admin/properties", "/studio-admin", "/api/studio-admin", "/sign-in-malicious", "/api/__clerk/v1/client.js", "/api/health"]) {
    assert.equal(classifySubstoRoute(pathname), "blocked", pathname);
  }
});

test("Substo rejects the Estio Clerk proxy before authentication even without runtime keys", async () => {
  const previousHosts = process.env.SUBSTO_APP_HOSTS;
  process.env.SUBSTO_APP_HOSTS = "studio.example.com";
  try {
    const response = await middleware(new NextRequest("https://studio.example.com/api/__clerk/v1/client.js", {
      headers: { host: "studio.example.com" },
    }), undefined);
    assert.equal(response?.status, 404);
  } finally {
    if (previousHosts === undefined) delete process.env.SUBSTO_APP_HOSTS;
    else process.env.SUBSTO_APP_HOSTS = previousHosts;
  }
});

test("Substo rejects shared Clerk routing configuration before initializing its realm", async (context) => {
  const previousHosts = process.env.SUBSTO_APP_HOSTS;
  const previousProxy = process.env.NEXT_PUBLIC_CLERK_PROXY_URL;
  process.env.SUBSTO_APP_HOSTS = "studio.example.com";
  process.env.NEXT_PUBLIC_CLERK_PROXY_URL = "/api/__clerk";
  const logged = context.mock.method(console, "error", () => {});
  try {
    const response = await middleware(new NextRequest("https://studio.example.com/studio", {
      headers: { host: "studio.example.com" },
    }), undefined);
    assert.equal(response?.status, 503);
    assert.match(await response!.text(), /configuration conflicts/);
    assert.deepEqual(logged.mock.calls[0].arguments[1], ["NEXT_PUBLIC_CLERK_PROXY_URL"]);
  } finally {
    if (previousHosts === undefined) delete process.env.SUBSTO_APP_HOSTS;
    else process.env.SUBSTO_APP_HOSTS = previousHosts;
    if (previousProxy === undefined) delete process.env.NEXT_PUBLIC_CLERK_PROXY_URL;
    else process.env.NEXT_PUBLIC_CLERK_PROXY_URL = previousProxy;
  }
});

test("Estio retains its prior static and health middleware behavior", () => {
  assert.equal(skipsLegacyEstioMiddleware("/api/health"), true);
  assert.equal(skipsLegacyEstioMiddleware("/some-image.png"), true);
  assert.equal(skipsLegacyEstioMiddleware("/admin/contacts"), false);
  assert.equal(skipsLegacyEstioMiddleware("/trpc/procedure.js"), false);
});

test("signed-out Estio Studio and DearBuild pages redirect to login while tenant /studio remains public content", () => {
  const script = `
    import assert from "node:assert/strict";
    import { NextRequest } from "next/server";
    const loaded = await import("./middleware.ts");
    const middleware = loaded.default.default ?? loaded.default;
    for (const pathname of ["/dearbuild", "/dearbuild/design", "/admin/platform/build", "/admin/platform/build/design", "/studio", "/studio/workspace/11111111-1111-4111-8111-111111111111/library", "/studio/workspace/11111111-1111-4111-8111-111111111111/content"]) {
      const response = await middleware(new NextRequest("https://estio.co" + pathname, { headers: { host: "estio.co", accept: "text/html" } }), undefined);
      assert.equal(response.status, 307);
      assert.equal(new URL(response.headers.get("location")).pathname, "/sign-in");
    }
    // estio.co public pages are the platform Location's builder site; app paths stay native.
    for (const [pathname, expected] of [["/", "/estio.co/"], ["/sim-relay", "/estio.co/sim-relay"], ["/support", "/estio.co/support"], ["/privacy-policy", "/estio.co/privacy-policy"], ["/sitemap.xml", "/estio.co/sitemap.xml"]]) {
      const page = await middleware(new NextRequest("https://estio.co" + pathname, { headers: { host: "estio.co", accept: "text/html" } }), undefined);
      assert.equal(new URL(page.headers.get("x-middleware-rewrite")).pathname, expected);
    }
    for (const pathname of ["/settings", "/robots.txt", "/sso/handshake"]) {
      const app = await middleware(new NextRequest("https://estio.co" + pathname, { headers: { host: "estio.co", accept: "text/html" } }), undefined);
      const rewrite = app.headers.get("x-middleware-rewrite");
      assert.ok(!rewrite || !new URL(rewrite).pathname.startsWith("/estio.co"), pathname);
    }
    const post = await middleware(new NextRequest("https://estio.co/support", { method: "POST", headers: { host: "estio.co" } }), undefined);
    const postRewrite = post.headers.get("x-middleware-rewrite");
    assert.ok(!postRewrite || !new URL(postRewrite).pathname.startsWith("/estio.co"));
    globalThis.fetch = async (value) => {
      assert.equal(new URL(value).pathname, "/api/public-site-domains/resolve");
      return Response.json({ realm: "estio", redirect: false });
    };
    const tenant = await middleware(new NextRequest("https://customer.example/studio", { headers: { host: "customer.example", accept: "text/html" } }), undefined);
    assert.equal(tenant.status, 200);
    assert.equal(new URL(tenant.headers.get("x-middleware-rewrite")).pathname, "/customer.example/studio");
    for (const path of ["/live-assist/join/test-token", "/viewings/session/test-token"]) {
      const session = await middleware(new NextRequest("https://customer.example" + path, { headers: { host: "customer.example" } }), undefined);
      assert.equal(session.status, 200);
      assert.equal(new URL(session.headers.get("x-middleware-rewrite")).pathname, "/customer.example" + path);
    }
    const signIn = await middleware(new NextRequest("https://customer.example/sign-in?redirect_url=/settings", { headers: { host: "customer.example" } }), undefined);
    assert.equal(signIn.status, 307);
    assert.equal(new URL(signIn.headers.get("location")).searchParams.get("redirect_url"), "/settings");
    globalThis.fetch = async () => Response.json({ realm: "substo", siteSlug: "brand-one", published: true });
    for (const path of ["/admin", "/studio", "/sites", "/api/admin/public-site-domains"]) {
      const result = await middleware(new NextRequest("https://brand.example" + path, { headers: { host: "brand.example" } }), undefined);
      assert.equal(result.status, 404);
    }
    for (const path of ["/", "/blog/post", "/sitemap.xml"]) {
      const result = await middleware(new NextRequest("https://brand.example" + path, { headers: { host: "brand.example" } }), undefined);
      assert.equal(new URL(result.headers.get("x-middleware-rewrite")).pathname, "/sites/brand-one" + (path === "/" ? "" : path));
    }
  `;
  const result = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], {
    cwd: process.cwd(), encoding: "utf8",
    env: {
      ...process.env,
      NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: `pk_live_${Buffer.from("clerk.example.com$").toString("base64")}`,
      CLERK_SECRET_KEY: "sk_live_example_not_a_real_key",
      NEXT_PUBLIC_CLERK_SIGN_IN_URL: "/sign-in",
      SUBSTO_APP_HOSTS: "studio.example.com",
      ESTIO_APP_HOSTS: "",
    },
  });
  assert.equal(result.status, 0, result.stderr);
});

test("ticket redirects stay on origin and use the active brand's landing page", () => {
  assert.equal(safeAuthRedirect(null, "substo"), "/studio");
  assert.equal(safeAuthRedirect("/admin", "substo"), "/admin");
  assert.equal(safeAuthRedirect("/studio/workspace/id?from=invite", "substo"), "/studio/workspace/id?from=invite");
  assert.equal(safeAuthRedirect("/studio/../admin", "substo"), "/admin");
  assert.equal(safeAuthRedirect("/\\evil.example", "estio"), "/admin");
  assert.equal(safeAuthRedirect("//evil.example", "estio"), "/admin");
  assert.equal(safeAuthRedirect("/admin/contacts", "estio"), "/admin/contacts");
});

test("Substo sign-in returns may target only its own profile connections or Studio", () => {
  assert.equal(safeAuthRedirect("/account/connections", "substo"), "/account/connections");
  assert.equal(safeAuthRedirect("/account/connections-malicious", "substo"), "/studio");
  assert.equal(safeAuthRedirect("/account/billing", "substo"), "/studio");
});

test("exact signed webhooks bypass browser authentication only on first-party realms", async () => {
  const previous = process.env.SUBSTO_APP_HOSTS;
  process.env.SUBSTO_APP_HOSTS = "studio.example.com";
  try {
    for (const path of ["/api/webhooks/clerk-profile", "/api/webhooks/youtube-trends"]) {
      assert.equal(classifySubstoRoute(path), "webhook");
      assert.equal(classifySubstoRoute(path + "/nested"), "blocked");
      for (const host of ["estio.co", "studio.example.com"]) {
        const response = await middleware(new NextRequest(`https://${host}${path}`, { method: "POST", headers: { host } }), undefined);
        assert.equal(response?.status, 200);
        assert.equal(response?.headers.get("x-middleware-next"), "1");
      }
      const host = "customer.example";
      const response = await middleware(new NextRequest(`https://${host}${path}`, { method: "POST", headers: { host } }), undefined);
      assert.equal(response?.status, 404);
    }
  } finally { if (previous === undefined) delete process.env.SUBSTO_APP_HOSTS; else process.env.SUBSTO_APP_HOSTS = previous; }
});

test("the coding reader reaches bearer authentication only on first-party hosts", async () => {
  const previous = process.env.SUBSTO_APP_HOSTS;
  process.env.SUBSTO_APP_HOSTS = "studio.example.com";
  try {
    for (const host of ["estio.co", "studio.example.com", "customer.example"]) {
      const firstParty = host !== "customer.example";
      const response = await middleware(new NextRequest(`https://${host}/api/studio/knowledge/coding-reader`,
        { method: "POST", headers: { host } }), undefined);
      assert.ok(response);
      assert.equal(response.status, firstParty ? 200 : 404);
      assert.equal(response.headers.get("x-middleware-next"), firstParty ? "1" : null);
    }
  } finally {
    if (previous === undefined) delete process.env.SUBSTO_APP_HOSTS;
    else process.env.SUBSTO_APP_HOSTS = previous;
  }
});

test("signed-in Substo sign-in pages hand off once with a full load, then stop", () => {
  const now = 1_000_000;
  assert.equal(signedInHandoff("estio", null, now), "none");
  assert.equal(signedInHandoff("tenant", null, now), "none");
  assert.equal(signedInHandoff("substo", null, now), "redirect");
  assert.equal(signedInHandoff("substo", now - 2_000, now), "stalled");
  assert.equal(signedInHandoff("substo", now - SIGNED_IN_HANDOFF_WINDOW_MS, now), "redirect");
  assert.equal(signedInHandoff("substo", now + 5_000, now), "redirect");
});


test("Clerk's absolute same-origin return preserves CRM while cross-app/open redirects are rejected", () => {
  assert.equal(safeAuthRedirect("https://substo.com/admin", "substo", "https://substo.com"), "/admin");
  assert.equal(safeAuthRedirect("https://substo.com/admin/contacts?view=pipeline", "substo", "https://substo.com"), "/admin/contacts?view=pipeline");
  assert.equal(safeAuthRedirect("https://estio.co/admin", "substo", "https://substo.com"), "/studio");
  for (const target of ["https://evil.example/admin", "//evil.example/admin", "https://evil.example@substo.com/admin", "https://substo.com/admin/properties", "javascript:alert(1)", "/\\evil.example/admin"]) assert.equal(safeAuthRedirect(target, "substo", "https://substo.com"), "/studio");
});

test("Substo reaches the shared /settings pages and may return to them after sign-in", () => {
  assert.equal(classifySubstoRoute("/settings"), "settings");
  assert.equal(classifySubstoRoute("/settings/ai"), "settings");
  // AI settings by type: voice, music and sound effects, images. Anything else under /settings/ai stays closed.
  for (const path of ["/settings/ai/connections", "/settings/ai/voice", "/settings/ai/audio", "/settings/ai/images", "/settings/ai/character"]) assert.equal(classifySubstoRoute(path), "settings", path);
  for (const path of ["/settings-malicious", "/settings/connections/extra", "/settings/integrations", "/settings/ai/extra", "/settings/website/navigation", "/settings/website/domains/extra", "/settings/website/redirects/extra", "/settings/website/redirects-extra", "/settings/website-extra", "/settings/integrations/ghl", "/settings/prospecting", "/settings/location-data"]) {
    assert.equal(classifySubstoRoute(path), "blocked", path);
    assert.equal(safeAuthRedirect(path, "substo"), "/studio");
  }
  for (const path of ["/settings/connections", "/settings/computer", "/settings/automation", "/settings/general", "/settings/general/profile", "/settings/team", "/settings/notifications", "/settings/website", "/settings/website/domains", "/settings/website/redirects"]) {
    assert.equal(classifySubstoRoute(path), "settings", path);
    assert.equal(safeAuthRedirect(path, "substo"), path);
  }
  assert.equal(safeAuthRedirect("/settings/ai?from=studio", "substo"), "/settings/ai");
});

test("substo.com serves the platform site at the root: only GET/HEAD site paths that are not app routes are rewritten", () => {
  assert.equal(substoPlatformSiteRewrite("GET", "/"), "/sites/substo");
  assert.equal(substoPlatformSiteRewrite("HEAD", "/"), "/sites/substo");
  assert.equal(substoPlatformSiteRewrite("GET", "/about"), "/sites/substo/about");
  assert.equal(substoPlatformSiteRewrite("GET", "/blog"), "/sites/substo/blog");
  assert.equal(substoPlatformSiteRewrite("GET", "/blog/first-post"), "/sites/substo/blog/first-post");
  assert.equal(substoPlatformSiteRewrite("GET", "/sitemap.xml"), "/sites/substo/sitemap.xml");
  // Writes are never rewritten.
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    assert.equal(substoPlatformSiteRewrite(method, "/"), null, method);
    assert.equal(substoPlatformSiteRewrite(method, "/about"), null, method);
  }
});

test("app routes, APIs and non-site shapes are never rewritten to the platform site", () => {
  for (const pathname of [
    "/studio", "/studio/workspace/id/library", "/settings", "/settings/ai", "/sign-in", "/sign-in/factor-one", "/sign-up", "/account/connections",
    "/select-location", "/api/studio/workspaces/id/records/export.csv", "/api/webhooks/clerk-profile", "/api/health",
    "/blog/a/b", "/about/team", "/robots.txt", "/_next/static/x.js", "/a.json", "/sites", "/sites/other-brand", "/sites/other-brand/about", "/sites/substo/sites",
  ]) assert.equal(substoPlatformSiteRewrite("GET", pathname), null, pathname);
});

test("the internal platform site route is a 404, so each page has one URL", () => {
  for (const pathname of ["/sites/substo", "/sites/substo/about", "/sites/substo/blog", "/sites/substo/blog/post", "/sites/substo/sitemap.xml"]) {
    assert.equal(classifySubstoRoute(pathname), "blocked", pathname);
    assert.equal(substoPlatformSiteRewrite("GET", pathname), null, pathname);
  }
  // Customer sites also use root-only paths.
  assert.equal(classifySubstoRoute("/sites/substo-two"), "blocked");
  assert.equal(classifySubstoRoute("/sites/my-brand/about"), "blocked");
});

test("middleware rewrites substo.com root pages to the platform site with the public-site headers and 404s the internal route", async () => {
  const before = process.env.SUBSTO_APP_HOSTS;
  process.env.SUBSTO_APP_HOSTS = "substo.example.com";
  try {
    const call = (method: string, path: string) => middleware(new NextRequest(`https://substo.example.com${path}`, { method, headers: { host: "substo.example.com" } }), undefined);
    for (const [path, target] of [["/", "/sites/substo"], ["/about", "/sites/substo/about"], ["/blog/post-one?x=1", "/sites/substo/blog/post-one?x=1"], ["/sitemap.xml", "/sites/substo/sitemap.xml"]] as const) {
      const result = await call("GET", path);
      assert.equal(result?.status, 200, path);
      assert.equal(new URL(result?.headers.get("x-middleware-rewrite") || "https://none.invalid").pathname + new URL(result?.headers.get("x-middleware-rewrite") || "https://none.invalid").search, target, path);
      assert.equal(result?.headers.get("cache-control"), "no-store");
      assert.match(result?.headers.get("content-security-policy") || "", /script-src 'self' 'unsafe-inline'/);
      assert.equal(result?.headers.get("x-content-type-options"), "nosniff");
    }
    for (const path of ["/sites/substo", "/sites/substo/about", "/sites/substo/blog"]) assert.equal((await call("GET", path))?.status, 404, path);
    assert.equal((await call("POST", "/about"))?.status, 404);

  } finally { if (before === undefined) delete process.env.SUBSTO_APP_HOSTS; else process.env.SUBSTO_APP_HOSTS = before; }
});


test("legacy paths are blocked before canonical redirects and private previews stay on the app", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Route should not resolve a customer domain");
  });
  const call = (host: string, path: string, method = "GET") =>
    middleware(new NextRequest(`https://${host}${path}`, { method, headers: { host } }), undefined);
  for (const host of ["estio.co", "www.estio.co", "substo.com", "customer.example", "www.customer.example"]) {
    for (const path of ["/sites", "/sites/", "/sites/brand/blog/post?ref=old", "/%73ites/brand", "/sites%2Fbrand"]) {
      const result = await call(host, path, "HEAD");
      assert.equal(result?.status, 404, `${host}${path}`);
      assert.equal(result?.headers.get("location"), null);
    }
  }
  for (const kind of ["pages", "posts"]) {
    const path = `/admin/content/${kind}/some-id/preview`;
    assert.equal(classifySubstoRoute(path), "crm");
    assert.equal(classifySubstoRoute(path + "/other"), "blocked");
    assert.equal((await call("www.customer.example", path))?.status, 404);
  }
  assert.equal(fetchMock.mock.callCount(), 0);
});

test("customer redirects and Substo rewrites require a published site", async (t) => {
  let resolution: Record<string, unknown> | null = null;
  t.mock.method(globalThis, "fetch", async () => resolution
    ? Response.json(resolution)
    : new Response(null, { status: 404 }));
  const call = (host: string, path: string) =>
    middleware(new NextRequest(`https://${host}${path}`, { headers: { host } }), undefined);
  for (const realm of ["estio", "substo"]) {
    resolution = { realm, siteSlug: "brand-one", published: false, redirect: true, canonicalHostname: "customer.example" };
    for (const path of ["/", "/blog/post", "/about", "/sitemap.xml"]) {
      assert.equal((await call("www.customer.example", path))?.status, 404);
    }
    resolution.published = true;
    const alias = await call("www.customer.example", "/blog/post?ref=alias");
    assert.equal(alias?.status, 308);
    assert.equal(alias?.headers.get("location"), "https://customer.example/blog/post?ref=alias");
  }
  resolution = null;
  assert.equal((await call("unverified.example", "/"))?.status, 404);
});


test("Next leaves trailing slashes on legacy website paths for the 404 firewall", async () => {
  const nextConfig = require("../../next.config.js");
  for (const path of ["/sites/", "/sites/brand/", "/SITES/brand/", "/%73ites/brand/", "/sites%2Fbrand/"]) {
    const response = await unstable_getResponseFromNextConfig({ url: `https://estio.co${path}`, nextConfig });
    assert.equal(response.headers.get("location"), null, path);
  }
  const ordinary = await unstable_getResponseFromNextConfig({ url: "https://estio.co/about/", nextConfig });
  assert.equal(ordinary.status, 308);
  assert.equal(ordinary.headers.get("location"), "https://estio.co/about");
});

test("website rules redirect only public GET and HEAD and preserve the configured Location header", async (t) => {
  const before = process.env.SUBSTO_APP_HOSTS;
  process.env.SUBSTO_APP_HOSTS = "substo.com";
  const hosts = ["estio.co", "substo.com", "estio.customer.example", "substo.customer.example"];
  const fetchMock = t.mock.method(globalThis, "fetch", async (input: URL) => {
    const host = input.searchParams.get("hostname") || "";
    const path = input.searchParams.get("path");
    if (!hosts.includes(host)) return new Response(null, { status: 404 });
    return Response.json({
      realm: host.startsWith("substo") ? "substo" : "estio",
      published: true,
      siteSlug: "brand-one",
      websiteRedirect: path === "/old-page" ? { status: 301, destination: "/new-page?keep=1#heading" }
        : path === "/old-post" ? { status: 302, destination: "https://external.example/post" } : null,
    });
  });
  const call = (host: string, method: string, path: string) =>
    middleware(new NextRequest(`https://${host}${path}`, { method, headers: { host } }), undefined);
  try {
    for (const host of hosts) {
      const first = await call(host, "GET", "/old-page?drop=1");
      assert.equal(first?.status, 301, host);
      assert.equal(first?.headers.get("location"), "/new-page?keep=1#heading");
      assert.equal(first?.headers.get("cache-control"), "no-store");
      const second = await call(host, "HEAD", "/old-post");
      assert.equal(second?.status, 302);
      assert.equal(second?.headers.get("location"), "https://external.example/post");
      if (host.startsWith("substo")) assert.equal((await call(host, "GET", "/old-page-extra"))?.headers.get("location"), null);
    }
    assert.equal((await call("unverified.example", "GET", "/old-page"))?.status, 404);
    assert.equal((await call("substo.customer.example", "POST", "/old-page"))?.status, 405);
    const lastLookup = fetchMock.mock.calls.at(-1)?.arguments[0];
    assert.ok(lastLookup instanceof URL);
    assert.equal(lastLookup.searchParams.has("path"), false);
  } finally { if (before === undefined) delete process.env.SUBSTO_APP_HOSTS; else process.env.SUBSTO_APP_HOSTS = before; }
});

test("DearBuild rejects other hosts before public site lookup, Clerk, or redirects", async t => {
  const previous = process.env.SUBSTO_APP_HOSTS;
  process.env.SUBSTO_APP_HOSTS = "substo.com";
  const lookup = t.mock.method(globalThis, "fetch", async () => Response.json({ published: true, realm: "estio" }));
  try {
    for (const host of ["substo.com", "customer.example", "estio.co.example"]) {
      for (const path of ["/dearbuild", "/dearbuild/design", "/admin/platform/build", "/admin/platform/build/design",
        "/api/build", "/api/build/external", "/api/build/worker"]) {
        for (const method of ["GET", "HEAD", "POST"]) {
          const result = await middleware(new NextRequest(`https://${host}${path}`, { method, headers: { host } }), undefined);
          assert.equal(result?.status, 404, `${method} ${host}${path}`);
          assert.equal(result?.headers.get("location"), null);
          assert.equal(result?.headers.get("x-middleware-rewrite"), null);
        }
      }
    }
    for (const path of ["/DearBuild", "/%64earbuild", "/dearbuild%2Fdesign", "/dearbuild/demo", "/dearbuild/file.js"]) {
      const result = await middleware(new NextRequest(`https://estio.co${path}`, { headers: { host: "estio.co" } }), undefined);
      assert.equal(result?.status, 404, path);
    }
    assert.equal(lookup.mock.callCount(), 0);
  } finally {
    if (previous === undefined) delete process.env.SUBSTO_APP_HOSTS;
    else process.env.SUBSTO_APP_HOSTS = previous;
  }
});

test("old Settings links lose only product hints and keep device setup, status and anchors", async () => {
  for (const [input, expected] of [
    ["/settings?from=crm", "/settings"],
    ["/settings/general?from=studio&from=crm", "/settings/general"],
    ["/settings/computer?from=studio&trends=1", "/settings/computer?trends=1"],
    ["/settings/computer?code=ABCD-1234&from=crm&type=mobile", "/settings/computer?code=ABCD-1234&type=mobile"],
    ["/account/connections?trends=shared&from=crm", "/account/connections?trends=shared"],
  ]) {
    const response = await middleware(new NextRequest("https://estio.co" + input, { headers: { host: "estio.co" } }), undefined);
    assert.equal(response?.status, 307);
    assert.equal(response?.headers.get("location"), expected);
    for (const app of ["estio", "substo"] as const) {
      assert.equal(safeAuthRedirect(input + "#target", app), expected + "#target");
      assert.equal(safeAuthRedirect(expected, app), expected);
    }
  }
  for (const path of ["/settings?from=invite", "/account/connections/google-youtube/callback?from=crm&code=sample", "/studio?from=studio"]) {
    assert.equal(safeAuthRedirect(path, "substo"), path);
  }
});
