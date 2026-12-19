import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { request, type IncomingHttpHeaders } from "node:http";
import type { TestContext } from "node:test";
import { dirname, join, resolve } from "node:path";
import { build } from "esbuild";

const root = "tests/dearbuild-ingress/delivery";
const read = (file: string) => readFileSync(join(root, file), "utf8");

// Adapt only the two transport seams in memory. Keep the existing browser checks,
// independent receiver proof, Issue, Exchange, cookie handling and Check.
async function bundle() {
  const result = await build({
    entryPoints: [join(root, "client.fixture.ts")], bundle: true, write: false, format: "iife", platform: "browser",
    plugins: [{ name: "form-delivery", setup(plugin) {
      plugin.onLoad({ filter: /review-handshake\.ts$/ }, args => {
        let source = readFileSync(args.path, "utf8");
        function edit(before: string, after: string) {
          assert.equal(source.split(before).length, 2);
          source = source.replace(before, after);
        }
        edit('const tab = window.open(library, "_blank");', "let { tab, seed } = await submitForm(library, active); active.verify();");
        edit("const { data } = await message(port, active.signal);", `
          const ack = await message(port, active.signal);
          active.verify();
          requireValid(ack.data === challenge);
          port.postMessage(seed);
          seed = "";
          const { data } = await message(port, active.signal);`);
        edit("if (documentBound) requireValid(typeof reference === \"string\" && proofFormat.test(reference));",
          "requireValid(documentBound && reference === undefined);");
        edit("const documentBound = data?.commitment !== undefined;",
          "const documentBound = data?.commitment !== undefined; requireValid(documentBound);");
        edit("proof = randomHex();", `
          port.start();
          port.postMessage(challenge);
          const delivery = await message(port, active.signal);
          active.verify();
          reference = await collect(delivery.data, active.signal);
          active.verify();
          proof = randomHex();`);
        return { loader: "ts", contents: 'import { submitForm, collect } from "' +
          resolve(root, "client.fixture.ts") + '";\n' + source };
      });
    } }],
  });
  return result.outputFiles[0].text;
}

export type Reply = { status: number; headers: IncomingHttpHeaders; body: Buffer };
export async function fixture(t: TestContext, logs: string[]) {
  const cwd = mkdtempSync("/tmp/dearbuild-delivery-");
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const write = (file: string, data: string) => {
    mkdirSync(dirname(join(cwd, file)), { recursive: true });
    writeFileSync(join(cwd, file), data);
  };
  symlinkSync(realpathSync("node_modules"), join(cwd, "node_modules"));
  for (const name of ["review-navigation", "dearbuild-review-http", "host-brand", "host-routing-policy",
    "settings-route-policy", "estio-public-site-policy", "substo-crm-policy", "../substo-sites/policy"]) {
    const file = join("lib/auth", name + ".ts");
    write(file, readFileSync(file, "utf8"));
  }
  write("package.json", '{"name":"offline-delivery","private":true}');
  write("tsconfig.json", JSON.stringify({
    compilerOptions: { paths: { "@/*": ["./*"] }, target: "ES2022", strict: true, moduleResolution: "bundler" },
  }));
  write("next.config.js", "module.exports={experimental:{cpus:1},webpack(c){c.cache=false;return c}}");
  write("app/layout.jsx", "export default function Layout({children}) {return <html><body>{children}</body></html>}");
  write("app/dearbuild/page.jsx", `import Script from "next/script"; import { headers } from "next/headers"; import { openerAuthority } from "@/store.fixture";
    export default async function Page() {
      const owner = openerAuthority(await headers());
      return owner ? <><button id="original" disabled>Launch</button>
        <button id="reserved" disabled>Open review</button><button id="cancel" hidden>Cancel</button><Script src="/launcher.js" /></> : <main>Denied</main>;
    }`);
  write("instrumentation.ts", read("instrumentation.fixture.ts"));
  write("middleware.ts", read("middleware.fixture.ts") + '\nexport const config={matcher:["/studio/library"]};');
  write("store.fixture.ts", read("store.fixture.ts"));
  for (const [source, target] of [["page.fixture.tsx", "studio/library/page.tsx"], ["route.fixture.ts", "api/build/review/route.ts"]]) {
    write("app/" + target, read(source).replace('"./store.fixture"', '"@/store.fixture"'));
  }
  const client = await bundle();
  write("public/launcher.js", client);
  write("public/receiver.js", client);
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
    NODE_ENV: "production", NPM_CONFIG_OFFLINE: "true", NEXT_TELEMETRY_DISABLED: "1",
    NODE_OPTIONS: "--dns-result-order=ipv4first --require " + join(cwd, "offline.cjs"),
  };
  const cli = require.resolve("next/dist/bin/next");
  execFileSync(process.execPath, [cli, "build", "--no-lint"], { cwd, env, timeout: 90000, stdio: "inherit" });
  const server = spawn(process.execPath, [cli, "start", "-H", "localhost", "-p", "0"], {
    cwd, env, stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(async () => {
    if (server.exitCode === null && server.signalCode === null) {
      const done = once(server, "exit");
      server.kill("SIGTERM");
      await done;
    }
  });
  server.stderr.on("data", chunk => logs.push(chunk.toString()));
  const port = await new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Startup timeout")), 15000);
    server.once("exit", () => { clearTimeout(timer); reject(new Error("Next stopped")); });
    server.stdout.on("data", chunk => {
      logs.push(chunk.toString());
      if (!logs.join("").includes("Ready in")) return;
      clearTimeout(timer);
      resolve(Number(logs.join("").match(/Local:\s+http:\/\/[^:]+:(\d+)/)?.[1]));
    });
  });
  assert.ok(port);
  return (path: string, method: string, fields: Record<string, string>, body?: Buffer | null) =>
    new Promise<Reply>((resolve, reject) => {
      const headers = new Headers(fields);
      for (const name of ["content-length", "accept-encoding", "connection"]) headers.delete(name);
      headers.set("host", "estio.co");
      headers.set("x-forwarded-host", "estio.co");
      headers.set("x-forwarded-proto", "https");
      headers.set("x-forwarded-port", "443");
      const req = request({ host: "127.0.0.1", port, path, method, headers: Object.fromEntries(headers) }, res => {
        const chunks: Buffer[] = [];
        res.on("data", chunk => chunks.push(chunk));
        res.on("error", reject);
        res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(chunks) }));
      });
      req.on("error", reject);
      req.setTimeout(8000, () => req.destroy(new Error("Timeout")));
      req.end(body);
    });
}
