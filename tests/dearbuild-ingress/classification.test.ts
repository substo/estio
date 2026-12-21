import assert from "node:assert/strict";
import test from "node:test";
import { classifyReviewIngress } from "../../lib/auth/review-ingress";

const workspace = "/dearbuild", library = "/studio/library";
const original = "GET https://estio.co";
const direct = [
  "Host", "estio.co", "X-Forwarded-Host", "estio.co", "X-Forwarded-Proto", "https", "X-Forwarded-Port", "443",
  "Sec-Fetch-Dest", "document", "Sec-Fetch-Mode", "navigate", "Accept", "text/html", "Sec-Fetch-Site", "none",
];
const launch = [
  ...direct.slice(0, -1), "same-origin", "Sec-Fetch-User", "?1", "Referer", "https://estio.co/dearbuild",
];
const request = (url: string, rawHeaders = direct, method = "GET") => ({ method, url, rawHeaders });

test("direct workspace and Library launch have different navigation requirements", () => {
  assert.equal(classifyReviewIngress(request(workspace), original + workspace), workspace);
  assert.equal(classifyReviewIngress(request(workspace, launch), original + workspace), workspace);
  assert.equal(classifyReviewIngress(request(library, launch), original + library), library);
  assert.equal(classifyReviewIngress(request(library), original + library), null);
  assert.equal(classifyReviewIngress(request(library, launch.slice(0, -2)), original + library), null);
});

test("only the verified dashboard tolerates one Caddy hop", () => {
  for (const value of ["1.1 Caddy","2.0 Caddy"]) {
    const home = request(workspace,[...direct,"Via",value]);
    assert.equal(classifyReviewIngress(home),null);
    assert.equal(classifyReviewIngress(home,original+workspace),workspace);
    assert.equal(classifyReviewIngress(request(library,[...launch,"Via",value]),original+library),null);
  }
  for(const extra of [["Via","1.1 Other"],["Via","1.1 Caddy, 1.1 Caddy"],["Via","1.1 Caddy","via","2.0 Caddy"]]) {
    assert.equal(classifyReviewIngress(request(workspace,[...direct,...extra]),original+workspace),null);
  }
});

test("identical Node inputs cannot identify upstream normalization or prove HTTPS", () => {
  const local = request(workspace);
  for (const upstream of [undefined, null, "GET http://estio.co/dearbuild", "GET https://www.estio.co/dearbuild",
    "POST https://estio.co/dearbuild", original + library, original + "/dearbuild?", original + "/alias"]) {
    assert.equal(classifyReviewIngress(local, upstream), null);
  }
  assert.equal(classifyReviewIngress(local, original + workspace), workspace);
});

test("compare method and origin-form target before URL parsing", () => {
  for (const path of ["/admin/platform/build", "/dearbuild/", "/dearbuild?", "/dearbuild?_rsc=x",
    "/dearbuild#fragment", "/dearbuild/design", "/%64earbuild", "/a/../dearbuild", "//dearbuild",
    "/studio%2Flibrary", "/studio/library.rsc", "/studio/./library", "https://estio.co/dearbuild"]) {
    assert.equal(classifyReviewIngress(request(path, launch), original + path), null, path);
  }
  for (const method of ["HEAD", "OPTIONS", "POST", "get"]) {
    assert.equal(classifyReviewIngress(request(workspace, direct, method), original + workspace), null);
  }
});

test("reject duplicates before coalescing and reject unsupported request controls", () => {
  for (const extra of [
    ["host", "estio.co"], ["SEC-FETCH-MODE", "navigate"], ["cookie", "a=1", "Cookie", "b=2"],
    ["x-forwarded-host", "estio.co"], ["X_Forwarded_Proto", "https"], ["x-middleware-subrequest", "1"],
    ["x-estio-initial-document", workspace], ["x-estio-verified-document", original + workspace],
    ["x-middleware-override-headers", "host"], ["x-middleware-cache", "no-cache"], ["x-nextjs-data", "1"],
    ["X-Review-Actor", "fixture"], ["Authorization", "synthetic"], ["Next-Action", "fixture"],
    ["rsc", "1"], ["Next-Router-Segment-Prefetch", "/"], ["Sec-Purpose", "prefetch"],
    ["cache-control", "public"], ["If-None-Match", "*"], ["Connection", "x-forwarded-host"],
    ["x-unknown", "1"], ["cookie"],
  ]) assert.equal(classifyReviewIngress(request(workspace, [...direct, ...extra]), original + workspace), null, extra[0]);
});
