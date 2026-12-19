import assert from "node:assert/strict";
import test from "node:test";
import { hasRedirectCycle, isRedirectRequest, redirectSource, validateLocalRedirectTarget, validateRedirectDestination } from "./policy";

test("redirect paths match exactly and exclude application, renderer and protected website routes", () => {
  for (const realm of ["estio", "substo"] as const) {
    for (const path of ["/", "/blog", "/sitemap.xml", "/Settings/website", "/api/health", "/_next/static/a", "/images/logo",
      "/live-assist/join/token", "/viewings/session/token", "/device-tunnel/name", "/admin/content/pages/a/preview",
      "/sites/my-site", "/SITES/my-site", "//other.com", "/old/", "/a//b", "/a/../b", "/b%2fc", "/old?q=1", "/old#part"]) {
      assert.equal(redirectSource(path, realm), null, path);
    }
    assert.equal(redirectSource("/blog/old-post", realm), "/blog/old-post");
    assert.equal(isRedirectRequest("HEAD", "/old", realm), true);
    assert.equal(isRedirectRequest("POST", "/old", realm), false);
  }
  assert.equal(redirectSource("/Old", "estio"), "/Old");
  assert.equal(redirectSource("/old/nested", "substo"), null);
});

test("destination validation preserves explicit queries and rejects ambiguous or unsafe URLs", () => {
  const hosts = new Set(["site.example", "www.site.example"]);
  for (const value of ["javascript:alert(1)", "//example.com", "/\\example.com", "https:///example.com",
    "https://a:b@example.com", "https://@example.com", "/new\r\nfoo", "/new?x=%xx"]) {
    assert.throws(() => validateRedirectDestination(value), value);
  }
  for (const value of ["/sites/brand", "/new/../admin", "https://www.site.example/settings", "https://site.example./%61pi"]) {
    assert.throws(() => validateLocalRedirectTarget(validateRedirectDestination(value), hosts), value);
  }
  for (const value of ["/new?x=kept#part", "http://other.example/new?x=kept", "https://site.example/new-page"]) {
    assert.equal(validateRedirectDestination(value), value);
    assert.doesNotThrow(() => validateLocalRedirectTarget(value, hosts));
  }
});

test("redirect cycles include aliases and ignore query strings and disabled edges", () => {
  const hosts = new Set(["site.example", "www.site.example"]);
  const rules = [
    { source: "/one", destination: "/two#part", enabled: true, status: 301 },
    { source: "/two", destination: "http://www.site.example/one?x=1", enabled: true, status: 302 },
  ];
  assert.equal(hasRedirectCycle("/one", rules, hosts), true);
  assert.equal(hasRedirectCycle("/one", rules, new Set()), false);
  rules[1].enabled = false;
  assert.equal(hasRedirectCycle("/one", rules, hosts), false);
});
