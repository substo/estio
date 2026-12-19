import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { classifySubstoRoute } from "../auth/host-routing-policy";
import { resolveHostBrand } from "../auth/host-brand";
import { isStaleAction } from "./stale-action";

const revision = "a".repeat(40);
function endpoint(userId: string | null, published: string | null = revision) {
  const source = readFileSync("app/api/app-update/route.ts", "utf8");
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const deps: Record<string, unknown> = {
    "@clerk/nextjs/server": { auth: async () => ({ userId }) },
    "node:fs/promises": { readFile: async () => { if (!published) throw Error("absent"); return published; } },
    "node:path": { join: () => "marker" },
    "@/lib/auth/host-brand": { resolveHostBrand, getHostBrandConfig: () => ({
      estioHosts: ["estio.test"], substoHosts: ["substo.test"],
    }) },
    "@/lib/runtime/build-id": { getRuntimeBuildId: async () => "current" },
  };
  const handlers = {} as { GET: (r: Request) => Promise<Response> };
  vm.runInNewContext(code, {
    exports: handlers, require: (id: string) => deps[id], Response,
    process: { cwd: () => "/fixture", env: { ESTIO_WEB_REVISION: revision } },
  });
  return (host: string, build: string) => handlers.GET(new Request("https://" + host + "/api/app-update", {
    headers: { host, "X-App-Build": build },
  }));
}

test("both signed-in editions see only a private boolean for the published build", async () => {
  const get = endpoint("owner");
  for (const host of ["estio.test", "substo.test"]) {
    const old = await get(host, "previous_B-2");
    assert.match(old.headers.get("cache-control")!, /private, no-store/);
    assert.deepEqual(await old.json(), { update: true });
    assert.deepEqual(await (await get(host, "current")).json(), { update: false });
    assert.equal((await get(host, "invalid!")).status, 400);
    assert.equal((await endpoint(null)(host, "previous")).status, 401);
    for (const marker of [null, "b".repeat(40), "malformed"]) {
      assert.equal((await endpoint("owner", marker)(host, "previous")).status, 204);
    }
  }
  assert.equal((await get("tenant.test", "previous")).status, 404);
});

test("the Substo firewall adds exactly one path and preserves the Estio boundary", () => {
  assert.equal(classifySubstoRoute("/api/app-update"), "crm-api");
  for (const path of ["/api/app-update/x", "/api/app-update.json", "/api/version", "/api/health", "/admin/platform/health"]) {
    assert.equal(classifySubstoRoute(path), "blocked");
  }
});

test("stale actions require user choice in both the shell and global error boundary", () => {
  assert.ok(isStaleAction(new Error("Failed to find Server Action xyz")));
  assert.ok(isStaleAction("UnrecognizedActionError"));
  assert.equal(isStaleAction("Failed to save"), false);
  for (const file of ["components/deploy/live-deploy-guard.tsx", "app/global-error.tsx"]) {
    const source = readFileSync(file, "utf8");
    assert.equal(source.match(/location\.reload\(/g)?.length, 1);
    assert.match(source, /onClick=\{\(\) => window.location.reload\(\)\}/);
    assert.doesNotMatch(source, /sessionStorage|\/api\/version/);
  }
});
