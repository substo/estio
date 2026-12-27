import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { basename, dirname, join } from "node:path";
import type { TestContext } from "node:test";

const cli = require.resolve("next/dist/bin/next");
const root = "tests/dearbuild-review-runtime";
const host = "127.0.0.1";
export type Variant = "before-guidance" | "original" | "review-only" | "candidate";
export type Slot = 3001 | 3002;

export function build(t: TestContext, mode: "browser" | "review" | "guidance" | "lookup" | "reported") {
  const signedBrowser = mode === "reported" && process.env.REVIEW_BROWSER_SIGNED === "1";
  const browser = mode === "browser";
  const rootDir = realpathSync(mkdtempSync("/tmp/dearbuild-review-"));
  let cwd = join(rootDir, "estio-app-blue");
  mkdirSync(cwd);
  t.after(() => rmSync(rootDir, { force: true, recursive: true }));
  const write = (file: string, value: string | Buffer) => {
    mkdirSync(dirname(join(cwd, file)), { recursive: true });
    writeFileSync(join(cwd, file), value, { mode: 0o600 });
  };
  symlinkSync(realpathSync("node_modules"), join(cwd, "node_modules"));
  cpSync("lib", join(cwd, "lib"), { recursive: true });
  // Redirect only the fixed root in the private source copy. All process,
  // cwd, link, file and timestamp checks still run inside stock Next.
  const reader = "lib/build/release-evidence.ts";
  const source = readFileSync(reader, "utf8");
  assert.equal(source.match(/const root = "\/home\/martin";/g)?.length, 1);
  write(reader, source.replace('const root = "/home/martin";', 'const root = ' + JSON.stringify(rootDir) + ';'));
  copyFileSync("middleware.ts", join(cwd, "middleware.ts"));
  for (const file of ["artifact.fixture.ts", "ingress.fixture.ts", "evidence.fixture.ts", "library.fixture.ts", "offline.cjs"]) {
    copyFileSync(join(root, file), join(cwd, file));
  }
  let clerk = readFileSync("tests/dearbuild-association/clerk.fixture.ts", "utf8");
  if (browser || mode==="reported") {
    // The original two-route probe never visits the protected launcher page.
    clerk = clerk.replace('case "redirect":', 'case "redirect": if (req.method === "GET") return NextResponse.next({ request: { headers } });')
      .replace('sessionId: "fixture"', 'sessionId: mode === "owner" ? "fresh-owner" : "private-session"');
  }
  write("clerk.ts", clerk +
    '\nexport async function clerkClient(): Promise<never> { throw new Error("Offline Clerk"); }');
  copyFileSync("app/api/build/review/route.ts", join(cwd, "production.ts"));
  write("review.fixture.ts", readFileSync(join(root, "review.fixture.ts"), "utf8")
    .replace("@/app/api/build/review/route", "./production"));
  if (mode === "reported") {
    write("app/api/version/route.ts", readFileSync("app/api/version/route.ts"));
    const listener = "lib/build/reported-ingress.ts";
    write(listener,readFileSync(listener,"utf8").replace('"/home/martin/estio-app-"',JSON.stringify(rootDir+"/estio-app-")));
    write("app/api/build/review/route.ts",readFileSync("app/api/build/review/route.ts"));
    write("app/layout.jsx","export default function Layout({children}) {return <html><body>{children}</body></html>}");
    if (signedBrowser) {
      // This small Next fixture copies only the entry routes. Scan the complete
      // staged application before compiling the restricted server instead.
      const graph = require("../../scripts/build/source-graph.cjs").graph(process.cwd());
      write("lib/build/architecture-source.json",JSON.stringify(graph));
      for (const dir of ["components", "app/(main)/_review", "app/(main)/studio/_components"]) {
        cpSync(dir,join(cwd,dir),{recursive:true});
      }
      const ownerDir="app/(main)/dearbuild";
      cpSync(ownerDir,join(cwd,ownerDir),{recursive:true,
        filter:path=>path===ownerDir || (dirname(path)===ownerDir && !/^(?:page|layout)\.|\.test\./.test(basename(path)) && /\.tsx?$/.test(path))});
      for (const path of [
          "app/(main)/dearbuild/page.tsx", "app/api/build/route.ts", "app/api/build/owner-chat/route.ts",
          "app/api/build/owner-panels/route.ts",
          ...(process.env.REVIEW_GUIDANCE_SIGNED === "1" ? [
            "app/api/build/review-note-association/route.ts", "app/api/build/review-guidance/route.ts",
            "app/api/build/review-guidance-share/route.ts",
          ] : []),
          "app/(main)/studio/(tenant)/library/page.tsx", "app/(main)/studio/(tenant)/library/item-actions.ts",
          "app/api/studio/tenant-context/route.ts","app/api/build/product-memory/route.ts"]) {
        write(path,readFileSync(path));
      }
      write("clerk-client.ts",readFileSync(join(root,"clerk-client.fixture.ts")));
      write("app/(main)/studio/(tenant)/layout.tsx", readFileSync(join(root,"signed.layout.tsx")));
    } else {
      for (const path of ["/dearbuild","/studio/library"]) {
        write("app"+path+"/page.tsx", readFileSync(join(root,"reported.page.tsx"),"utf8").replace("FIXTURE_PATH",path));
      }
    }
  } else if (mode === "lookup") {
    for (const route of ["", "product-link/", "product-memory/", "product-identity/", "review-note-association/"]) {
      const file = "app/api/build/" + route + "route.ts";
      write(file, readFileSync(file));
    }
  } else if (mode === "guidance") {
    for (const route of ["review-note-association", "product-memory"]) {
      const file = "app/api/build/" + route + "/route.ts";
      write(file, readFileSync(file));
    }
    let adapter = readFileSync(join(root, "guidance.fixture.ts"), "utf8");
    for (const entry of ["review", "share"]) {
      const route = "app/api/build/review-guidance" + (entry === "share" ? "-share" : "") + "/route";
      write(entry + ".disabled.ts", readFileSync(route + ".ts"));
      adapter = adapter.replace("@/" + route + '"', "./" + entry + '.disabled"');
      write(route + ".ts", 'export { ' + entry + ' as POST } from "@/guidance.fixture";');
    }
    write("guidance.fixture.ts", adapter);
  } else if (browser) {
    copyFileSync(join(root, "browser-routes.fixture.ts"), join(cwd, "browser-routes.fixture.ts"));
    write("app/dearbuild/route.ts", 'export { opener as GET } from "@/browser-routes.fixture";');
    write("app/studio/assets/[file]/route.ts", 'export { asset as GET } from "@/browser-routes.fixture";');
    write("app/studio/library/route.ts", 'export { ordinary as GET, render as POST } from "@/browser-routes.fixture";');
    write("app/api/build/review/route.ts", 'export { review as POST } from "@/browser-routes.fixture";');
    const history = "app/api/build/product-memory/route.ts";
    write(history, readFileSync(history));
  } else {
    write("app/api/build/review/route.ts", 'export { POST } from "@/review.fixture";');
    write("app/studio/library/route.ts", 'export { POST } from "@/library.fixture";');
  }
  write("instrumentation.ts", `export async function register() {
    if (process.env.NEXT_RUNTIME === "nodejs") {
      (await import("./lib/ops/process-diagnostics")).installProcessDiagnostics();
      (await import("./ingress.fixture")).observe();
      ${mode === "reported" ? '(await import("./lib/build/reported-ingress")).installReportedIngress();' : ""}
    }
  }`);
  write("package.json", '{"name":"offline-review","private":true}');
  write("next.config.js", `module.exports = {
    experimental: {cpus: 1},
    ${mode === "guidance" ? 'async rewrites() { return [{source:"/alias/:name", destination:"/api/build/:name"}] },' : ""}
    webpack(config) {
      config.cache = false;
      ${signedBrowser ? 'config.resolve.alias["@clerk/nextjs$"] = require.resolve("./clerk-client.ts");' : ""}
      config.resolve.alias["@clerk/nextjs/server$"] = require.resolve("./clerk.ts");
      return config;
    }
  }`);
  write("base.json", readFileSync("tsconfig.json"));
  const inputs = signedBrowser ? ["app/api/**/*.ts", "app/(main)/dearbuild/page.tsx",
    "app/(main)/studio/(tenant)/layout.tsx", "app/(main)/studio/(tenant)/library/page.tsx"] : ["app/**/*.ts"];
  write("tsconfig.json", JSON.stringify({ extends: "./base.json", include: ["middleware.ts", "instrumentation.ts", ...inputs] }));
  const environment = () => ({
    HOME: cwd, TMPDIR: cwd, PATH: dirname(process.execPath) + ":/usr/bin:/bin",
    DATABASE_URL: "postgresql://127.0.0.1:1/dearbuild_fixture", NODE_ENV: "production" as const,
    NPM_CONFIG_OFFLINE: "true", NEXT_TELEMETRY_DISABLED: "1",
    NODE_OPTIONS: "--dns-result-order=ipv4first --require " + join(cwd, "offline.cjs"),
  });
  // The signed browser fixture compiles and type-checks both DearBuild and Studio Library.
  const buildEnv = environment();
  if (signedBrowser) buildEnv.NODE_OPTIONS += " --max-old-space-size=3072";
  execFileSync(process.execPath, [cli, "build", "--no-lint"], {
    cwd, env: buildEnv, timeout: signedBrowser ? 240000 : 90000, stdio: "inherit",
  });
  write("launch.key", randomBytes(32));
  write("assets.json", "{}");
  function selectSlot(port: Slot) {
    const target = join(rootDir, port === 3001 ? "estio-app-blue" : "estio-app-green");
    if (target !== cwd) renameSync(cwd, target);
    cwd = target;
  }
  return { get cwd() { return cwd; }, get env() { return environment(); }, write, browser, selectSlot };
}
type Fixture = ReturnType<typeof build>;

async function start(t: TestContext, command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, ready: string) {
  const child = spawn(command, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
  t.after(async () => {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
    const done = once(child, "exit");
    child.kill("SIGTERM");
    await done;
  });
  await new Promise<void>((resolve, reject) => {
    const fail = () => reject(new Error("Fixture startup failed. Check dependencies and free loopback ports."));
    const timer = setTimeout(fail, 15000);
    child.once("error", fail);
    child.once("exit", () => { clearTimeout(timer); fail(); });
    let startup = "";
    for (const pipe of [child.stdout, child.stderr]) pipe.on("data", chunk => {
      if (startup.includes(ready)) return;
      startup = (startup + chunk).slice(-4096);
      if (startup.includes(ready)) { clearTimeout(timer); resolve(); }
    });
  });
}

export const publishedAt = "2026-12-20T13:00:00.123456+00:00";

export async function next(t: TestContext, fixture: Fixture, port: Slot, url: string, mode: "disabled" | "null" | "reserved") {
  const env = { ...fixture.env, DATABASE_URL: url, DIRECT_URL: url, PROCESS_ROLE: "web", REVIEW_FIXTURE: mode,
    ESTIO_WEB_REVISION: process.env.REVIEW_TREE, PORT: String(port), REVIEW_AT: publishedAt,
    ...(fixture.browser && { DEARBUILD_OWNER_MEMORY_ENABLED: "1", REVIEW_BROWSER: "1" }),
    STUDIO_MERGE_STATE_FILE: join(fixture.cwd, "studio.json"),
    ...(mode !== "disabled" && { DEARBUILD_REVIEW_ENABLED: "1", DEARBUILD_REVIEW_ENVIRONMENT: "production" }) };
  await startNext(t, fixture, port, env, host);
}

export async function startNext(t: TestContext, fixture: Fixture, port: Slot, env: NodeJS.ProcessEnv,
  hostname: "127.0.0.1" | "localhost" | "default") {
  // With the deployed CLI shape, only the offline preload changes the actual socket bind.
  const defaults = hostname === "default";
  const args = defaults ? [] : ["-H", hostname, "-p", String(port)];
  const options = defaults ? { ...env, PORT: String(port), LOOKUP_LOOPBACK_ONLY: "1" } : env;
  await start(t, process.execPath, [cli, "start", ...args], fixture.cwd, options, "Ready in");
}

async function freePort() {
  const socket = createServer();
  socket.listen(0, host);
  await once(socket, "listening");
  const address = socket.address();
  assert.ok(address && typeof address !== "string");
  const closed = once(socket, "close");
  socket.close();
  await closed;
  return address.port;
}

export function proxyConfig(port: number, slot: Slot, name: string, variant: Variant) {
  const file = readFileSync("Caddyfile", "utf8");
  // Only the canonical Estio handler. Exclude tenant lookup, redirects and both relay upstreams.
  const block = file.match(/^estio\.co \{[\s\S]*?^\}/m)?.[0];
  const rule = block?.match(/\t@owner_posts \{[\s\S]*?\n\t\}/)?.[0];
  const routes = block?.slice(block.indexOf("\t@owner_posts {"), block.indexOf("\n\treverse_proxy localhost:3002"));
  assert.ok(rule && routes && routes.startsWith(rule) && block?.endsWith("\treverse_proxy localhost:3002\n}"));
  assert.ok(!/reverse_proxy|import|redir|tls\s/.test(routes));
  // Run the checked-in rule verbatim. Derive only the historical controls.
  const before = routes.split("\n\t@owner_home {")[0].replace(/\n\t\t\|\| path\("\/api\/build\/review-guidance".+\)/, "")
    .replace(', "/api/build/review-guidance", "/api/build/review-guidance-share"', "");
  const original = before.replace(/\n\t\t\|\| path\(.+\)/, "").replace(/\n\t\t&& \{http.request.uri\} in \[.+\]/, "");
  const reviewOnly = original.replace('"/api/build/product-memory"]', '"/api/build/product-memory", "/api/build/review"]');
  const matcher = variant === "candidate" ? routes : variant === "before-guidance" ? before
    : variant === "original" ? original : reviewOnly;
  return `{
  admin off
  auto_https off
  persist_config off
  servers {
    # Caddy 2.10.2 loses the TLS server name in the h1-only fixture.
    # Offer both protocols as on the application host. The Node client uses HTTP/1.1.
    protocols h1 h2
  }
}
https://estio.co:${port} {
  bind 127.0.0.1
  tls ${name}.pem ${name}.key
${matcher}
  reverse_proxy 127.0.0.1:${slot}
}
`;
}

export async function proxy(t: TestContext, fixture: Fixture, slot: Slot, variant: Variant) {
  const { cwd, env, write } = fixture;
  const caddy = process.env.CADDY_BIN!;
  const port = await freePort();
  const name = "Caddyfile-" + port;
  execFileSync("/opt/homebrew/opt/openssl/bin/openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
    "-subj", "/CN=estio.co", "-addext", "subjectAltName=DNS:estio.co,DNS:other.invalid", "-keyout", name + ".key", "-out", name + ".pem"],
  { cwd, env, stdio: "ignore" });
  write(name, proxyConfig(port, slot, name, variant));
  await start(t, caddy, ["run", "--adapter", "caddyfile", "--config", name], cwd, env, "serving initial configuration");
  return { port, ca: readFileSync(join(cwd, name + ".pem")) };
}
