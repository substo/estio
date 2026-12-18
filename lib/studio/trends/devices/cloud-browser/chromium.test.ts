import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import type { RequestListener } from "node:http";
import { createServer } from "node:https";
import { connect, type AddressInfo, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import puppeteer from "puppeteer";
import { WebSocket, WebSocketServer } from "ws";
import { createTrendsRelayManager, type RelayFrame, type TrendsRelayRoute } from "../../../../device-tunnel/trends-relay";
import { DEVICE_ID, FakeAuthority, LEASE_ID, leaseCheck } from "../../../../device-tunnel/trends-relay.testkit";
import { createTrendsRelayClient } from "../../../companion/trends-relay";
import { createCloudChromium } from "./chromium";
import { launchOwnerChromium } from "./interactive-chromium";
import { openBrowserBridge, relaySocket } from "./interactive-bridge";
import type { InteractiveViewportKind } from "./interactive-protocol";
import { CloudBrowserRefusal } from "./session";

const CHROME = process.env.ESTIO_T4_TEST_CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const HOST = "www.instagram.com";
const URL = `https://${HOST}/p/EstioFixture/`;
const PUBLIC = "93.184.216.34";

async function fixture(t: TestContext, response: RequestListener, dns = () => [PUBLIC], interactive = false) {
  const root = await mkdtemp(join(tmpdir(), "estio-cloud-browser-fixture-"));
  const profilesRoot = join(root, "profiles");
  await mkdir(profilesRoot);
  t.after(() => rm(root, { recursive: true, force: true }));
  const keyFile = join(root, "fixture.key");
  const certFile = join(root, "fixture.pem");
  execFileSync("openssl", [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", `/CN=${HOST}`,
    "-addext", `subjectAltName=DNS:${HOST},DNS:static.instagram.com`, "-keyout", keyFile, "-out", certFile,
  ], { stdio: "ignore" });
  const [key, cert] = await Promise.all([readFile(keyFile), readFile(certFile)]);
  const spki = createHash("sha256").update(new X509Certificate(cert).publicKey.export({ type: "spki", format: "der" })).digest("base64");
  const sockets = new Set<Socket>();
  const http = createServer({ key, cert }, response);
  http.on("connection", socket => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const fixturePort = (http.address() as AddressInfo).port;
  t.after(() => {
    for (const socket of sockets) socket.destroy();
    http.close();
  });

  const authority = new FakeAuthority();
  authority.check = leaseCheck({ deviceKind: "mac_companion" });
  authority.check.lease.operation = "cloud_browser";
  authority.check.cloudTargetHost = HOST;
  authority.check.cloudInteractive = interactive;
  const manager = createTrendsRelayManager({ authority });
  t.after(() => manager.closeAll());

  const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await once(wss, "listening");
  t.after(() => {
    for (const socket of wss.clients) socket.terminate();
    wss.close();
  });

  const resolved: string[] = [];
  const dialed: string[] = [];
  const mac = createTrendsRelayClient({
    endpoint: `ws://127.0.0.1:${(wss.address() as AddressInfo).port}/v1/trends-device`,
    token: "fixture-token".padEnd(40, "x"), platform: "instagram", destinations: ["instagram.com"],
  }, {
    resolve: async host => { resolved.push(host); return dns(); },
    dial: (address, port) => {
      dialed.push(address);
      assert.equal(port, 443);
      assert.equal(address, PUBLIC);
      return connect({ host: "127.0.0.1", port: fixturePort });
    },
  });
  const ended = new AbortController();
  t.after(() => ended.abort());
  const socketAccepted = once(wss, "connection");
  const running = mac.run(ended.signal);
  t.after(() => running);
  const [ws] = await socketAccepted as [WebSocket];
  const route: TrendsRelayRoute = {
    kind: "mac_companion", deviceId: DEVICE_ID, locationId: "loc-a", boundLeaseId: LEASE_ID, relayProtocol: 1,
    isOpen: () => ws.readyState === WebSocket.OPEN,
    send: frame => ws.send(JSON.stringify(frame)),
  };
  ws.on("message", raw => {
    const frame = JSON.parse(raw.toString()) as RelayFrame;
    if (frame.type !== "hello") manager.handleFrame(route, frame);
  });
  ws.on("close", () => { void manager.routeLost(route); });
  const opened = await manager.open({ leaseId: LEASE_ID, expectedVersion: 1, route });
  assert.ok(opened.ok);
  const profiles: string[] = [];
  const launch = async (options: Parameters<typeof puppeteer.launch>[0] = {}) => {
    assert.ok(options.userDataDir);
    assert.equal((await stat(options.userDataDir)).mode & 0o777, 0o700);
    profiles.push(options.userDataDir);
    return puppeteer.launch({
      ...options, executablePath: CHROME,
      // Trust only this freshly generated fixture key, through the real loopback SOCKS listener.
      args: [...(options.args ?? []), `--ignore-certificate-errors-spki-list=${spki}`],
    });
  };
  const browser = createCloudChromium(profilesRoot, launch);
  const visit = () => browser.visit({
    url: URL, proxyPort: opened.relay.proxyPort, signal: new AbortController().signal, beforeNavigation: async () => {},
  });
  const control = async (viewport: InteractiveViewportKind = "desktop") => {
    const stopped = new AbortController();
    const bridge = await openBrowserBridge({ path: join("/tmp", `estio-trends-test-${process.pid}-${Math.random().toString(36).slice(2)}`) },
      async () => relaySocket(opened.relay.proxyPort), stopped.signal);
    const loopback = await openBrowserBridge({ host: "127.0.0.1", port: 0 },
      async () => connect({ path: bridge.address as string }), stopped.signal);
    const owner = await launchOwnerChromium({
      url: `https://${HOST}/`, platform: "instagram", viewport, suffixes: ["instagram.com"], requests: 40,
      proxyPort: (loopback.address as AddressInfo).port, signal: stopped.signal,
    }, profilesRoot, launch);
    void opened.relay.closed.then(() => stopped.abort());
    t.after(async () => { stopped.abort(); await owner.close(); });
    return owner;
  };
  return {
    manager, authority, resolved, dialed, profiles, profilesRoot, visit, control, relay: opened.relay, fixturePort,
    disconnect: () => ws.terminate(),
  };
}

const opts = { skip: !existsSync(CHROME) && "Set ESTIO_T4_TEST_CHROME to an installed Chrome executable", timeout: 25_000 };
const html = (body: string) => `<!doctype html><link rel="icon" href="data:,"><body>${body}</body>`;
const denied = (code: CloudBrowserRefusal["code"]) => (error: unknown) => error instanceof CloudBrowserRefusal && error.code === code;

test("Chromium uses the Mac's validated DNS and starts with empty state on each visit", opts, async t => {
  const seen: Array<{ path: string | undefined; cookie: string | undefined }> = [];
  const rig = await fixture(t, (request, response) => {
    seen.push({ path: request.url, cookie: request.headers.cookie });
    response.writeHead(200, { "content-type": "text/html", "set-cookie": "fixture=secret; Path=/; Secure" });
    response.end(html("fixture"));
  });
  await Promise.all([rig.visit(), rig.visit()]);
  assert.deepEqual(seen, [{ path: "/p/EstioFixture/", cookie: undefined }, { path: "/p/EstioFixture/", cookie: undefined }]);
  assert.ok(rig.resolved.length >= 2 && rig.resolved.every(host => host === HOST));
  assert.ok(rig.dialed.length >= 2 && rig.dialed.every(address => address === PUBLIC));
  assert.equal(new Set(rig.profiles).size, 2);
  assert.deepEqual(await readdir(rig.profilesRoot), []);
});

test("Chromium stops on a denied loopback subrequest without reaching the trap or a second destination", opts, async t => {
  const seen: (string | undefined)[] = [];
  const rig = await fixture(t, (request, response) => {
    seen.push(request.url);
    response.writeHead(200, { "content-type": "text/html" });
    response.end(html(`<img src="https://127.0.0.1:${rig.fixturePort}/trap"><img src="https://${HOST}/unrelated">`));
  });
  await assert.rejects(rig.visit(), denied("destination_not_allowed"));
  assert.deepEqual(seen, ["/p/EstioFixture/"]);
  assert.ok(rig.resolved.every(host => host === HOST));
  assert.deepEqual(await readdir(rig.profilesRoot), []);
});

test("Chromium terminates on redirects to sign-in and on a same-URL access prompt", opts, async t => {
  let accessPrompt = false;
  const seen: (string | undefined)[] = [];
  const rig = await fixture(t, (request, response) => {
    seen.push(request.url);
    if (!accessPrompt) {
      response.writeHead(302, { location: `https://${HOST}/accounts/login/` });
      response.end();
      return;
    }
    response.writeHead(200, { "content-type": "text/html" });
    response.end(html('<input type="password">'));
  });
  await assert.rejects(rig.visit(), denied("browser_access_required"));
  accessPrompt = true;
  await assert.rejects(rig.visit(), denied("browser_access_required"));
  assert.deepEqual(seen, ["/p/EstioFixture/", "/p/EstioFixture/"]);
  assert.deepEqual(await readdir(rig.profilesRoot), []);
});

test("Chromium refuses a media response at headers", opts, async t => {
  const rig = await fixture(t, (_request, response) => {
    response.writeHead(200, { "content-type": "video/mp4" });
    response.flushHeaders();
  });
  await assert.rejects(rig.visit(), denied("destination_not_allowed"));
  assert.deepEqual(await readdir(rig.profilesRoot), []);
});

test("a mixed private DNS answer closes the cloud listener without a dial", opts, async t => {
  const rig = await fixture(t, () => assert.fail("DNS denial reached the HTTPS fixture"), () => [PUBLIC, "127.0.0.1"]);
  await assert.rejects(rig.visit());
  assert.deepEqual(rig.resolved, [HOST]);
  assert.deepEqual(rig.dialed, []);
  assert.equal((await rig.relay.closed).reason, "destination_unreachable");
  assert.deepEqual(await readdir(rig.profilesRoot), []);
});

test("a committed owner revoke closes the running stream on a scoped gateway recheck", opts, async t => {
  let arrived!: () => void;
  const started = new Promise<void>(resolve => { arrived = resolve; });
  const rig = await fixture(t, (_request, response) => {
    response.writeHead(200, { "content-type": "text/html" });
    response.write("<html><body>in progress");
    arrived();
  });
  const ended = assert.rejects(rig.visit());
  await Promise.race([started, ended.then(() => assert.fail("Chrome stopped before the fixture received a request"))]);
  rig.authority.verifyReply = { ok: false, reason: "grant_revoked" };
  await rig.manager.recheck({ app: "substo", locationId: "loc-a" });
  assert.equal(rig.manager.status(LEASE_ID).state, "open");
  await rig.manager.recheck({ app: "estio", locationId: "loc-a" });
  await ended;
  const state = rig.manager.status(LEASE_ID);
  assert.ok(state.state === "closed");
  assert.equal(state.reason, "grant_revoked");
  assert.ok(rig.dialed.length > 0);
  assert.deepEqual(await readdir(rig.profilesRoot), []);
});

test("losing the Mac route during a document response stops Chrome without another dial", opts, async t => {
  let arrived!: () => void;
  const started = new Promise<void>(resolve => { arrived = resolve; });
  const rig = await fixture(t, (_request, response) => {
    response.writeHead(200, { "content-type": "text/html", "content-length": 4096 });
    response.write("<html><body>in progress");
    arrived();
  });
  const ended = assert.rejects(rig.visit());
  await Promise.race([started, ended.then(() => assert.fail("Chrome stopped before the fixture received a request"))]);
  const dials = rig.dialed.length;
  rig.disconnect();
  await ended;
  assert.equal((await rig.relay.closed).reason, "route_lost");
  assert.equal(rig.dialed.length, dials);
  assert.deepEqual(await readdir(rig.profilesRoot), []);
});

test("owner Chrome completes synthetic sign-in through the selected relay and erases its session on provider logout", opts, async t => {
  const seen: Array<{ host?: string; url?: string; cookie?: string }> = [];
  let posted = false;
  const rig = await fixture(t, (request, response) => {
    seen.push({ host: request.headers.host, url: request.url, cookie: request.headers.cookie });
    response.setHeader("Content-Type", "text/html");
    if (request.url === "/accounts/login/" && request.method === "POST") {
      let body = "";
      request.on("data", chunk => { body += chunk; });
      request.once("end", () => {
        posted = body === "fixture=abc";
        response.writeHead(303, { Location: "/p/OwnerFixture/", "Set-Cookie": "fixture=owner; Path=/; Secure; HttpOnly" });
        response.end();
      });
    } else if (request.url === "/p/OwnerFixture/") {
      response.end(html(`<body style="margin:0"><a style="display:block;width:200px;height:40px" href="/accounts/logout/">Sign out</a>
        <script>fetch("https://static.instagram.com/asset").catch(() => {}); fetch("https://127.0.0.1:${rig.fixturePort}/trap").catch(() => {});
        fetch("https://outside.invalid/trap").catch(() => {});</script>`));
    } else if (request.url === "/asset") response.end("fixture asset");
    else if (request.url === "/") {
      if (request.headers.cookie) { response.writeHead(303, { Location: "/p/OwnerFixture/" }); response.end(); return; }
      response.end(html('<form action="/accounts/login/" method="post"><input autofocus type="password" name="fixture"><button>Sign in</button></form>'));
    } else { response.writeHead(404); response.end(); }
  }, () => [PUBLIC], true);
  const waitFor = async (predicate: () => boolean | Promise<boolean>) => {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      if (await predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.fail("Synthetic browser state did not arrive");
  };
  const owner = await rig.control();
  assert.ok((await owner.frame()).length > 100);
  for (const value of "abc") await owner.input({ type: "character", value });
  await owner.input({ type: "key", key: "Enter" });
  await waitFor(async () => (await owner.currentUrl())?.endsWith("/p/OwnerFixture/") === true);
  await waitFor(() => seen.some(row => row.host === "static.instagram.com" && row.url === "/asset"));
  assert.equal(posted, true);
  assert.ok(seen.some(row => row.url === "/p/OwnerFixture/" && row.cookie === "fixture=owner"));
  assert.ok(rig.resolved.every(value => value === HOST || value === "static.instagram.com"));
  assert.ok(rig.dialed.every(value => value === PUBLIC));
  assert.equal(seen.some(row => row.url?.includes("/trap")), false);

  const other = await rig.control("phone");
  assert.equal(await other.currentUrl(), null);
  assert.ok((await other.frame()).length > 100);
  assert.equal(seen.at(-1)?.cookie, undefined);
  await other.close();
  assert.equal((await readdir(rig.profilesRoot)).length, 1);
  await owner.input({ type: "click", x: 25, y: 12 }).catch(() => undefined);
  await owner.closed;
  await owner.close();
  assert.equal(seen.some(row => row.url?.includes("/logout")), true);
  assert.deepEqual(await readdir(rig.profilesRoot), []);
});

test("interactive Chromium ends and rejects display after its selected device disconnects", opts, async t => {
  const rig = await fixture(t, (_request, response) => {
    response.setHeader("Content-Type", "text/html");
    response.end(html("Synthetic page"));
  }, () => [PUBLIC], true);
  const owner = await rig.control();
  rig.disconnect();
  await owner.closed;
  await assert.rejects(owner.frame());
  await owner.close();
  assert.deepEqual(await readdir(rig.profilesRoot), []);
});
