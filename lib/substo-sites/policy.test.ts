import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import middleware from "@/middleware";
import { classifySubstoRoute } from "@/lib/auth/host-routing-policy";
import { SUBSTO_PLATFORM_SITE_SLUG, isPlatformSiteDirectPath, isSubstoSitePath, siteSlug, siteLink, sitePath, websiteSettings } from "./policy";
import { saveWebsiteSettings, type SiteDatabase } from "./service";

test("public website paths are an exact read-only surface with no auth, properties or operational nesting", () => {
  for (const path of ["/sites/my-brand", "/sites/my-brand/about", "/sites/my-brand/blog", "/sites/my-brand/blog/post-one", "/sites/my-brand/sitemap.xml"]) {
    assert.equal(isSubstoSitePath(path), true);
    assert.equal(classifySubstoRoute(path), "site");
  }
  for (const path of ["/sites", "/sites-x/foo", "/sites/foo/api/private", "/sites/foo/sign-in/x", "/sites/foo/blog/post/extra", "/sites/foo/properties/search", "/sites/foo/a.json", "/sites/foo/../admin", "/sites/%2fadmin"]) assert.equal(isSubstoSitePath(path), false, path);
});

test("website reads bypass Clerk readiness while writes are rejected before auth or actions", async () => {
  const before = process.env.SUBSTO_APP_HOSTS;
  process.env.SUBSTO_APP_HOSTS = "substo.example.com";
  try {
    for (const host of ["estio.co", "tenant.example.com"]) {
      const result = await middleware(new NextRequest(`https://${host}/sites/my-brand/about`, { headers: { host } }), undefined);
      assert.equal(result?.status, 404);
    }
    for (const method of ["GET", "HEAD", "POST", "PUT", "DELETE"]) {
      const result = await middleware(new NextRequest("https://substo.example.com/sites/my-brand/about", { method, headers: { host: "substo.example.com", "next-action": "forged-action" } }), undefined);
      assert.equal(result?.status, ["GET", "HEAD"].includes(method) ? 200 : 405);
      if (method === "GET") {
        assert.equal(result?.headers.get("cache-control"), "no-store");
        assert.match(result?.headers.get("content-security-policy") || "", /script-src 'self' 'unsafe-inline'/);
      }
    }
  } finally { if (before === undefined) delete process.env.SUBSTO_APP_HOSTS; else process.env.SUBSTO_APP_HOSTS = before; }
});

test("website settings strip unknown/private fields and reject executable URLs and CSS", () => {
  assert.equal(siteSlug(" My-Brand "), "my-brand");
  for (const slug of ["x", "has space", "has--hyphens", "../admin", "a".repeat(64)]) assert.equal(siteSlug(slug), null);
  const result = websiteSettings({ title: "Public", googleAiApiKey: "SECRET", accent: "red;display:none", logoUrl: "javascript:alert(1)", email: "bad\r\nvalue@example.com" });
  assert.equal(result.accent, "#111827");
  assert.equal(result.logoUrl, "");
  assert.equal(result.email, "");
  assert.doesNotMatch(JSON.stringify(result), /SECRET|display/);
});

test("authored root links stay inside the brand website and active schemes are denied", () => {
  assert.equal(siteLink("/about", "my-brand"), "/sites/my-brand/about");
  assert.equal(siteLink("/blog/news", "my-brand"), "/sites/my-brand/blog/news");
  assert.equal(siteLink("/../admin", "my-brand"), "/sites/my-brand/admin");
  for (const link of ["javascript:alert(1)", "data:text/html,x", "//other.example", "\\other.example", "java\nscript:alert(1)"]) assert.equal(siteLink(link, "my-brand"), null);
  assert.equal(siteLink("mailto:team@example.com", "my-brand"), "mailto:team@example.com");
});

test("the reserved platform slug is the root of substo.com: its base path is empty and home links fall back to /", () => {
  assert.equal(SUBSTO_PLATFORM_SITE_SLUG, "substo");
  assert.equal(sitePath("substo"), "");
  assert.equal(sitePath("substo") || "/", "/");
  assert.equal(sitePath("my-brand"), "/sites/my-brand");
  assert.equal(sitePath("substo-two"), "/sites/substo-two");
  assert.equal(siteLink("/", "substo"), "/");
  assert.equal(siteLink("/studio", "substo"), "/studio");
  assert.equal(siteLink("/blog/news", "substo"), "/blog/news");
  assert.equal(siteLink("/", "my-brand"), "/sites/my-brand");
  assert.equal(isPlatformSiteDirectPath("/sites/substo"), true);
  assert.equal(isPlatformSiteDirectPath("/sites/substo/about"), true);
  assert.equal(isPlatformSiteDirectPath("/sites/substo-two"), false);
});

test("only the substo platform Location may take the reserved website address", async () => {
  const updates: unknown[] = [];
  const stub = (isPlatformMaster: boolean) => ({
    location: { findFirst: async () => ({ name: "Brand", websiteSlug: null, isPlatformMaster }), update: async (args: unknown) => { updates.push(args); return {}; } },
  }) as unknown as SiteDatabase;
  const actor = { userId: "u", locationId: "l", role: "ADMIN" };
  const input = { slug: "substo", published: true, settings: {} };
  const refused = await saveWebsiteSettings(stub(false), actor, input);
  assert.match((refused as { error: string }).error, /reserved/);
  assert.equal(updates.length, 0);
  const accepted = await saveWebsiteSettings(stub(true), actor, input);
  assert.equal("error" in accepted, false);
  assert.equal(updates.length, 1);
  assert.equal("error" in await saveWebsiteSettings(stub(false), actor, { ...input, slug: "substo-two" }), false);
});
