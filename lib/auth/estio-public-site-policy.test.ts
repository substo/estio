import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { ESTIO_APP_PATH_ROOTS, isEstioAppPath, isEstioPublicSiteRequest } from "./estio-public-site-policy";

const repo = path.resolve(__dirname, "../..");

/** Top-level route folders of a directory: skips route groups, dynamic segments and private folders. */
function folders(relative: string): string[] {
  return readdirSync(path.join(repo, relative), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !/^[([_]/.test(entry.name))
    .map((entry) => entry.name);
}

test("every top-level app route folder is an app path", () => {
  const names = [...folders("app/(main)"), ...folders("app/(main)/(auth)"), ...folders("app")];
  assert.ok(names.includes("admin") && names.includes("sign-in") && names.includes("api"), "folder scan found the known routes");
  for (const name of names) assert.equal(isEstioAppPath(`/${name}`), true, `/${name} is hidden by the builder rewrite`);
});

test("root files of app/ and public/ are app paths", () => {
  const appFiles = readdirSync(path.join(repo, "app"), { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name)
    .filter((name) => !/\.(tsx?|css)$/.test(name) || name === "robots.ts") // code and styles are not URLs; robots.ts serves /robots.txt
    .map((name) => (name === "robots.ts" ? "robots.txt" : name));
  const publicFiles = readdirSync(path.join(repo, "public"), { withFileTypes: true }).map((entry) => entry.name);
  assert.ok(appFiles.includes("favicon.ico") && publicFiles.includes("images"), "file scan found the known roots");
  for (const name of [...appFiles, ...publicFiles]) assert.equal(isEstioAppPath(`/${name}`), true, `/${name} is hidden by the builder rewrite`);
});

test("the root path list has no duplicates", () => {
  assert.equal(new Set(ESTIO_APP_PATH_ROOTS).size, ESTIO_APP_PATH_ROOTS.length);
});

test("nested app paths and the legal URLs are classified correctly", () => {
  for (const pathname of ["/admin/content/pages", "/api/health", "/_next/static/x.js", "/sign-in/factor-one", "/sso/handshake", "/v1/oauth_callback"]) {
    assert.equal(isEstioAppPath(pathname), true, pathname);
  }
  for (const pathname of ["/", "/privacy-policy", "/terms-of-service", "/support", "/marketing", "/sitemap.xml", "/about/team"]) {
    assert.equal(isEstioAppPath(pathname), false, pathname);
  }
});

test("only GET and HEAD on public paths are rewritten", () => {
  assert.equal(isEstioPublicSiteRequest("GET", "/support"), true);
  assert.equal(isEstioPublicSiteRequest("HEAD", "/"), true);
  assert.equal(isEstioPublicSiteRequest("POST", "/support"), false);
  assert.equal(isEstioPublicSiteRequest("GET", "/admin"), false);
});

test("no builder page or website redirect can take Platform or DearBuild paths", async () => {
  const { substoPlatformSiteRewrite } = await import("./host-routing-policy");
  const { redirectSource, validateLocalRedirectTarget } = await import("../website-redirects/policy");
  for (const path of ["/platform", "/platform/access/settings", "/platform/health", "/dearbuild", "/dearbuild/design", "/dearbuild/extra"]) {
    for (const method of ["GET", "HEAD"]) {
      assert.equal(isEstioPublicSiteRequest(method, path), false);
      assert.equal(substoPlatformSiteRewrite(method, path), null);
    }
    for (const realm of ["estio", "substo"] as const) assert.equal(redirectSource(path, realm), null);
    assert.throws(() => validateLocalRedirectTarget(path, new Set()), /unreserved/);
  }
  assert.equal(isEstioPublicSiteRequest("GET", "/dearbuild-news"), true);
  assert.equal(substoPlatformSiteRewrite("GET", "/dearbuild-news"), "/sites/substo/dearbuild-news");
  assert.equal(redirectSource("/blog/dearbuild", "estio"), "/blog/dearbuild");
});
