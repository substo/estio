import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { Agent, request } from "node:http";
import { createConnection } from "node:net";
import { dirname, join } from "node:path";
import test, { type TestContext } from "node:test";

const cli = require.resolve("next/dist/bin/next");
const workspace = "/dearbuild", library = "/studio/library";
const navigation = {
  host: "estio.co", "x-forwarded-host": "estio.co", "x-forwarded-proto": "https", "x-forwarded-port": "443",
  "sec-fetch-site": "same-origin", "sec-fetch-mode": "navigate", "sec-fetch-dest": "document", "sec-fetch-user": "?1",
  referer: "https://estio.co/dearbuild", accept: "text/html",
};
type Changes = Record<string, string | string[] | null>;
const enabled = { DEARBUILD_REVIEW_ENABLED: "1", DEARBUILD_REVIEW_ENVIRONMENT: "production" };

function build(t: TestContext) {
  const cwd = mkdtempSync("/tmp/dearbuild-ingress-");
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const write = (file: string, data: string) => {
    mkdirSync(dirname(join(cwd, file)), { recursive: true });
    writeFileSync(join(cwd, file), data);
  };
  symlinkSync(realpathSync("node_modules"), join(cwd, "node_modules"));
  for (const name of ["review-ingress", "review-continuation", "review-navigation", "review-document",
    "dearbuild-review-http", "host-brand", "host-routing-policy", "settings-route-policy",
    "estio-public-site-policy", "substo-crm-policy", "../substo-sites/policy"]) {
    const file = join("lib/auth", name + ".ts");
    write(file, readFileSync(file, "utf8"));
  }
  write("package.json", '{"name":"document-probe","private":true}');
  write("tsconfig.json", JSON.stringify({
    compilerOptions: { paths: { "@/*": ["./*"] }, target: "ES2022", strict: true, moduleResolution: "bundler" },
  }));
  write("next.config.js", `module.exports = {
    experimental: { cpus: 1 },
    webpack(config) { config.cache = false; return config },
    async rewrites() { return [{source:"/alias", destination:"/dearbuild"}] }
  }`);
  write("app/layout.jsx", "export default function Layout({children}) {return <html><body>{children}</body></html>}");
  for (const file of ["instrumentation", "middleware"]) {
    copyFileSync("tests/dearbuild-ingress/" + file + ".fixture.ts", join(cwd, file + ".ts"));
  }
  const page = readFileSync("tests/dearbuild-ingress/page.fixture.tsx", "utf8");
  for (const path of [workspace, library]) write("app" + path + "/page.tsx", page.replace("FIXTURE_PATH", path));
  write("offline.cjs", `
    const net = require("node:net");
    const connect = net.Socket.prototype.connect;
    net.Socket.prototype.connect = function(...args) {
      const [options, host] = Array.isArray(args[0]) ? args[0] : args;
      if ((typeof options === "object" ? options.host : host) !== "127.0.0.1")
        throw new Error("Blocked non-loopback connection");
      return connect.apply(this, args);
    };
  `);
  const env = {
    HOME: cwd, TMPDIR: cwd, PATH: dirname(process.execPath) + ":/usr/bin:/bin",
    NODE_ENV: "production" as const, NPM_CONFIG_OFFLINE: "true", NEXT_TELEMETRY_DISABLED: "1",
    NODE_OPTIONS: "--dns-result-order=ipv4first --require " + join(cwd, "offline.cjs"),
  };
  execFileSync(process.execPath, [cli, "build", "--no-lint"], { cwd, env, timeout: 90000, stdio: "inherit" });
  return { cwd, env };
}

async function start(t: TestContext, fixture: ReturnType<typeof build>, settings: Record<string, string>) {
  const server = spawn(process.execPath, [cli, "start", "-H", "localhost", "-p", "0"], {
    cwd: fixture.cwd, env: { ...fixture.env, ...settings }, stdio: ["ignore", "pipe", "inherit"],
  });
  const agent = new Agent({ keepAlive: true });
  t.after(async () => {
    agent.destroy();
    if (server.exitCode === null && server.signalCode === null) {
      const done = once(server, "exit");
      server.kill("SIGTERM");
      await done;
    }
  });
  let log = "";
  const port = await new Promise<number>((resolve, reject) => {
    server.once("error", reject);
    const timer = setTimeout(() => reject(new Error(log || "No startup output")), 15000);
    server.once("exit", () => { clearTimeout(timer); reject(new Error(log)); });
    server.stdout.on("data", chunk => {
      log += chunk;
      if (log.includes("Ready in")) {
        clearTimeout(timer);
        const match = log.match(/Local:\s+http:\/\/[^:]+:(\d+)/);
        if (!match || !Number(match[1])) return reject(new Error(log));
        resolve(Number(match[1]));
      }
    });
  });
  const send = (path: string, changes: Changes = {}, method = "GET") =>
    new Promise<{ status: number, body: string, cache?: string, type?: string, reused: boolean }>((resolve, reject) => {
      const headers: Record<string, string | string[]> = { ...navigation };
      for (const [name, value] of Object.entries(changes)) {
        if (value === null) delete headers[name];
        else headers[name] = value;
      }
      const req = request({ host: "127.0.0.1", port, agent, method, path, headers }, res => {
        let body = "";
        res.on("data", chunk => { body += chunk; });
        res.on("error", reject);
        res.on("end", () => {
          try {
            assert.doesNotMatch(JSON.stringify(res.headers), /x-estio-initial-document|x-middleware-(?:override|request|cache)|x-clerk-|x-fixture-|continued:/i);
            assert.doesNotMatch(body, /x-estio-initial-document|continued:/i);
            resolve({ status: res.statusCode!, body, type: res.headers["content-type"], cache: res.headers["cache-control"],
              reused: req.reusedSocket });
          } catch (error) { reject(error); }
        });
      });
      req.on("error", reject);
      req.setTimeout(8000, () => req.destroy(new Error("Fixture timeout")));
      req.end();
    });
  return { send, port };
}

// Queue the next raw request before the previous render can finish.
async function pipeline(port: number) {
  const socket = createConnection({ port, host: "127.0.0.1" });
  socket.setTimeout(8000, () => socket.destroy(new Error("Pipelined requests timed out")));
  const fields = Object.entries(navigation).map(([name, value]) => name + ": " + value);
  const paths = [workspace, workspace + "?", library + "?", library];
  socket.write(paths.map((path, i) => [
    "GET " + path + " HTTP/1.1", ...fields, "Connection: " + (i === paths.length - 1 ? "close" : "keep-alive"), "", "",
  ].join("\r\n")).join(""));
  let data = "";
  for await (const chunk of socket) data += chunk;
  const responses = data.split("HTTP/1.1 200 OK").slice(1);
  assert.deepEqual(responses.map(body => body.includes("probe-eligible")), [true, false, false, true]);
  assert.deepEqual(responses.map(body => body.includes("probe-closed")), [false, true, true, false]);
}

test("stock Next production dispatch with synthetic pages", async t => {
  const fixture = build(t);
  await t.test("both settings without a verified hop stay closed on identical inputs", async t => {
    const { send } = await start(t, fixture, enabled);
    for (const path of [workspace, library]) assert.match((await send(path)).body, /probe-closed/);
  });
  await t.test("identical inputs after upstream loss of an empty query stay closed", async t => {
    const { send } = await start(t, fixture, { ...enabled, FIXTURE_SOURCE: "query-lost" });
    for (const path of [workspace, library]) assert.match((await send(path)).body, /probe-closed/);
  });
  await t.test("verified hop with default settings stays closed", async t => {
    const { send } = await start(t, fixture, { FIXTURE_SOURCE: "direct" });
    for (const path of [workspace, library]) assert.match((await send(path)).body, /probe-closed/);
  });
  await t.test("raw request, Edge continuation and App Router render agree", async t => {
    const { send, port } = await start(t, fixture, { ...enabled, FIXTURE_SOURCE: "direct" });
    async function check(path: string, eligible: boolean, changes: Changes = {}) {
      const result = await send(path, changes);
      const label = JSON.stringify({ path, changes });
      assert.equal(result.status, 200, label);
      assert.match(result.cache ?? "", /\bprivate\b/, label);
      assert.match(result.cache ?? "", /\bno-store\b/, label);
      assert.doesNotMatch(result.cache!, /\bpublic\b|s-maxage/i);
      assert.equal(result.body.includes("probe-eligible"), eligible, label);
      if (eligible) assert.match(result.body, /local-url/);
      else if (changes["next-router-prefetch"]) assert.match(result.type!, /text\/x-component/);
      else assert.match(result.body, /probe-closed/, label);
      return result;
    }
    for (const path of [workspace, library]) {
      await check(path, true);
      const emptyQuery = await check(path + "?", false);
      assert.ok(emptyQuery.reused);
      assert.match(emptyQuery.body, /local-url/);
      const internalQuery = await check(path + "?_rsc=test", false);
      assert.match(internalQuery.body, /local-url/);
      await check(path + "?view=sources", false);
      const denied: Changes[] = [
        { "user-agent": "fixture-change-query" }, { "cache-control": "public" },
        { "sec-fetch-mode": "cors" }, { "sec-fetch-dest": "iframe" }, { "sec-fetch-site": "cross-site" },
        { purpose: "prefetch" }, { "sec-purpose": "prefetch" }, { rsc: "1", "next-router-prefetch": "1" },
        { rsc: "1", "next-router-state-tree": encodeURIComponent('["",{}]') }, { "next-url": path }, { "next-action": "synthetic" },
        { "x-estio-initial-document": "continued:" + path }, { x_estio_initial_document: path },
        { "x-middleware-request-x-estio-initial-document": path }, { "x-clerk-auth-status": "fake" },
        { "x-middleware-cache": "force-cache" }, { "x-forwarded-proto": ["https", "https"] },
        { "x-forwarded-port": null }, { "x-original-url": path }, { "x-forwarded-host": "other.invalid" }, { host: "substo.com" },
      ];
      for (const changes of denied) await check(path, false, changes);
      const flight = await check(path, false, { rsc: "1", accept: "text/x-component" });
      assert.match(flight.type!, /text\/x-component/);
      assert.equal((await send(path, {}, "HEAD")).body, "");
    }
    await check(workspace, true, { "sec-fetch-site": "none", referer: null });
    await check(library, false, { "sec-fetch-site": "none", referer: null });
    await check(library, false, { referer: "https://estio.co/" });
    await check(library, false, { "sec-fetch-user": "?0" });
    await check("/alias", false, { "x-estio-initial-document": "continued:" + workspace });
    await check("/alias", false);
    assert.equal((await send(workspace + "/")).status, 308);
    await pipeline(port);
    await Promise.all(Array.from({ length: 16 }, (_, n) =>
      check((n % 2 ? library : workspace) + (n % 4 < 2 ? "?" : ""), n % 4 >= 2)));
  });
});
