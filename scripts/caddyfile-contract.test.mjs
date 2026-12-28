import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("../Caddyfile", import.meta.url), "utf8");

/** Return top-level site blocks keyed by their address line. */
function siteBlocks(caddyfile) {
  const blocks = new Map();
  let depth = 0;
  let current = null;
  for (const line of caddyfile.split("\n")) {
    const trimmed = line.replace(/#.*$/, "").trim();
    if (depth === 0 && trimmed.endsWith("{")) {
      current = trimmed.slice(0, -1).trim();
      blocks.set(current, []);
    } else if (current && depth > 0) {
      blocks.get(current).push(trimmed);
    }
    depth += (trimmed.match(/{/g) ?? []).length - (trimmed.match(/}/g) ?? []).length;
    if (depth === 0) {
      if (current) blocks.get(current).pop();
      current = null;
    }
  }
  return blocks;
}

/** Mirror the port rewrite performed by deploy-local-build.sh. */
function renderForPort(caddyfile, port) {
  return caddyfile.replace(/localhost:(3001|3002)/g, `localhost:${port}`);
}

test("substo.com apex has an explicit site block proxying to the app", () => {
  const block = siteBlocks(source).get("substo.com");
  assert.ok(block, "substo.com site block is missing");
  assert.ok(block.some((line) => /^reverse_proxy localhost:300[12]$/.test(line)));
  assert.ok(!block.some((line) => line.startsWith("on_demand")), "apex must not depend on the ask gate");
});

test("www.substo.com is left to its external DNS owner", () => {
  for (const address of siteBlocks(source).keys()) {
    assert.ok(!/(^|[\s,])(https?:\/\/)?www\.substo\.com\b/.test(address), `unexpected ${address}`);
  }
});

test("both www listeners reject legacy sites before redirecting other URIs to Estio", () => {
  const blocks = siteBlocks(source);
  assert.ok(blocks.get("estio.co").includes("reverse_proxy localhost:3002"));
  for (const address of ["www.estio.co", "http://www.estio.co"]) {
    assert.deepEqual(blocks.get(address).filter(Boolean), [
      "@legacy_website path_regexp (?i)^/sites(/|$)",
      "route {",
      "respond @legacy_website 404",
      "redir https://estio.co{uri} 308",
      "}",
    ], address);
  }
  assert.ok(blocks.has(":443"));
});

test("only the exact Estio HTTPS dashboard GET and private filing, memory, Review, Library and guidance POSTs get a proxy-owned port", () => {
  for (const port of [3001, 3002]) {
    const rendered = renderForPort(source, port);
    const estio = siteBlocks(rendered).get("estio.co").filter(Boolean);
    const ownerPosts = estio.indexOf("@owner_posts {");
    assert.ok(ownerPosts >= 0);
    // Keep the delete before the conditional set. An absolute-form target can
    // have the same upstream URI as the allowed origin-form request.
    assert.deepEqual(estio.slice(ownerPosts), [
      "@owner_posts {",
      "method POST",
      'expression `{http.request.uri} in ["/api/build/review-note-association", "/api/build/product-memory", "/api/build/library-feedback"]',
      '|| path("/api/build/review", "/studio/library", "/api/build/review/", "/studio/library/")',
      '|| path("/api/build/review-guidance", "/api/build/review-guidance-share", "/api/build/review-guidance/", "/api/build/review-guidance-share/")`',
      "}",
      "route @owner_posts {",
      "request_header -X-Forwarded-Port",
      '@canonical expression `{scheme} == "https" && {http.request.hostport} == "estio.co" && {http.request.tls.server_name} == "estio.co" && {http.request.orig_uri} == {http.request.uri}',
      '&& {http.request.uri} in ["/api/build/review-note-association", "/api/build/product-memory", "/api/build/library-feedback", "/api/build/review", "/studio/library", "/api/build/review-guidance", "/api/build/review-guidance-share"]`',
      "request_header @canonical X-Forwarded-Port 443",
      "}",
      "@owner_home {",
      "method GET",
      "path /dearbuild /dearbuild/",
      "}",
      "route @owner_home {",
      "request_header -X-Forwarded-Port",
      '@dashboard expression `{scheme} == "https" && {http.request.hostport} == "estio.co" && {http.request.tls.server_name} == "estio.co" && {http.request.orig_uri} == "/dearbuild" && {http.request.uri} == "/dearbuild"`',
      "request_header @dashboard X-Forwarded-Port 443",
      "}",
      `reverse_proxy localhost:${port}`,
    ]);
    assert.equal(rendered.match(/X-Forwarded-Port/gi)?.length, 4);
    assert.equal(rendered.match(/@owner_posts/g)?.length, 2);
    assert.equal(rendered.match(/\/(?:api\/build\/review|studio\/library)(?=")/g)?.length, 4);
  }
});

test("deploy port rendering moves every upstream, including the apex, to the target slot", () => {
  for (const port of [3001, 3002]) {
    const rendered = renderForPort(source, port);
    const other = port === 3001 ? 3002 : 3001;
    assert.ok(!rendered.includes(`localhost:${other}`));
    const blocks = siteBlocks(rendered);
    for (const address of ["estio.co", "substo.com", ":443"]) {
      assert.ok(blocks.get(address).includes(`reverse_proxy localhost:${port}`));
    }
    assert.ok(rendered.includes(`ask http://localhost:${port}/api/verify-domain`));
    assert.equal(renderForPort(rendered, other), renderForPort(source, other));
  }
});
