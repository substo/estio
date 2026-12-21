import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type IncomingMessage } from "node:http";
import { request } from "node:https";
import type { TestContext } from "node:test";
import { getServerActionRequestMetadata } from "next/dist/server/lib/server-action-request-meta";
import { proxy, type build, type Slot } from "./runtime.fixture";

// Observe separate upstream fields before Next can replace the missing port or normalize the URL.
export async function checkProxy(t: TestContext, fixture: ReturnType<typeof build>, slot: Slot) {
  let upstream: IncomingMessage | undefined;
  const server = createServer((req, res) => {
    upstream = req;
    req.resume();
    res.end();
  });
  server.listen(slot, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const tls = await proxy(t, fixture, slot, "candidate");
  async function send(path: string, method = "POST", headers: Record<string, string | string[]> = {}, servername = "estio.co") {
    upstream = undefined;
    const req = request({ ...tls, host: "127.0.0.1", servername, agent: false, method, path,
      headers: { host: "estio.co", ...headers } });
    req.setTimeout(8000, () => req.destroy(new Error("Fixture timeout")));
    const response = once(req, "response");
    req.end();
    const [res] = await response;
    res.resume();
    assert.equal(res.statusCode, 200);
    const received = upstream as IncomingMessage | undefined;
    assert.ok(received);
    assert.equal(received.method, method);
    return received;
  }

  const port = "x-forwarded-port";
  const spoof = { [port]: "443" };
  const callers: Record<string, string | string[]>[] = [{}, spoof, { [port]: ["80", "8443"],
    "x-forwarded-host": ["fake", "other.invalid"], "x-forwarded-proto": "http", "x-forwarded-for": "192.0.2.1" }];
  for(const headers of callers) {
    const home=await send("/dearbuild","GET",headers);
    assert.deepEqual(home.headersDistinct[port],["443"]);
  }
  for(const alias of ["/dearbuild?", "/dearbuild?x=1", "/dearbuild/", "/dearb%75ild", "//dearbuild",
    "/other/../dearbuild", "/DEARBUILD", "https://estio.co/dearbuild"]) {
    assert.equal((await send(alias,"GET",spoof)).headers[port],undefined,alias);
  }
  for(const method of ["HEAD","POST","OPTIONS"]) assert.equal((await send("/dearbuild",method)).headers[port],undefined);
  assert.equal((await send("/dearbuild","GET",spoof,"other.invalid")).headers[port],undefined);
  assert.equal((await send("/dearbuild","GET",{...spoof,host:"estio.co:443"})).headers[port],undefined);
  const normalized = ["/api/build/review", "/studio/library", "/api/build/review-guidance", "/api/build/review-guidance-share"];
  for (const path of ["/api/build/review-note-association", "/api/build/product-memory", ...normalized]) {
    for (const headers of callers) {
      const req = await send(path, "POST", headers);
      assert.equal(req.url, path);
      assert.deepEqual(req.headersDistinct["x-forwarded-host"], ["estio.co"]);
      assert.deepEqual(req.headersDistinct["x-forwarded-proto"], ["https"]);
      assert.deepEqual(req.headersDistinct["x-forwarded-for"], ["127.0.0.1"]);
      assert.deepEqual(req.headersDistinct[port], ["443"]);
    }
    for (const method of ["GET", "PUT", "OPTIONS"]) assert.equal((await send(path, method)).headers[port], undefined);
    for (const variant of [path + "?", path + "?q=1", path + "/", path + "/child", path.toUpperCase(),
      path.replace("i", "%69"), "/." + path, "/" + path]) {
      assert.equal((await send(variant)).headers[port], undefined, variant);
    }
    if (normalized.includes(path)) {
      for (const alias of [path + "?", path + "?_rsc=test", path + "?x=1", path + "/", path.toUpperCase(),
        path.replace("i", "%69"), path.replace("/build", "%2Fbuild").replace("/library", "%2Flibrary"),
        "/other/.." + path, "/" + path, path + "%2F", path + "/."]) {
        assert.equal((await send(alias, "POST", spoof)).headers[port], undefined, alias);
      }
    }
    for (const host of ["ESTIO.CO", "estio.co:443", "estio.co:8443"]) {
      assert.equal((await send(path, "POST", { ...spoof, host })).headers[port], undefined);
    }
    assert.equal((await send(path, "POST", spoof, "other.invalid")).headers[port], undefined);
    assert.equal((await send("https://estio.co" + path, "POST", spoof)).headers[port], undefined);
  }

  for (const path of ["/studio/library", "/studio/library?view=channels", "/studio/library/source", "/api/studio/library"]) {
    const page = await send(path, "GET", { rsc: "1" });
    assert.equal(page.url, path);
    assert.equal(page.headers.rsc, "1");
    assert.equal(page.headers[port], undefined);
    const action = await send(path, "POST", { origin: "https://estio.co", "next-action": "example" });
    assert.equal(action.url, path);
    assert.equal(action.headers.origin, "https://" + action.headers["x-forwarded-host"]);
    assert.equal(getServerActionRequestMetadata(action).actionId, "example");
    assert.equal(action.headers[port], path === "/studio/library" ? "443" : undefined);
    const form = await send(path, "POST", { "content-type": "multipart/form-data; boundary=example" });
    assert.ok(getServerActionRequestMetadata(form).isMultipartAction);
  }
}
