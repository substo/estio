import assert from "node:assert/strict";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { compileFunction } from "node:vm";
import ts from "typescript";
import * as realms from "../auth/auth-realm";
import * as hosts from "../auth/host-brand";
import * as hostRouting from "../auth/host-routing-policy";
import { id, sameOrigin } from "./contract";
import { inventoryRepository } from "./inventory-evidence";
import * as design from "./design-system";
import { ZodError } from "zod";

// Run the actual page, alias, API and access modules without a Next server, Clerk session or database.
function fixture() {
  const identity = { host: "estio.co", userId: "user", actor: null as object | null, role: "PLATFORM_ADMIN", realm: "estio" };
  const calls: string[] = [];
  const workspace: {libraryLinks?:boolean;pilotSetup?:boolean;productRules?:boolean} = {};
  const secret = randomBytes(32).toString("hex"), reporting = randomBytes(32).toString("hex");
  const env: Record<string, string | undefined> = {
    BUILD_WORKER_HTTP_SECRET: secret, BUILD_WORKER_ID: "mac", BUILD_EXTERNAL_SECRET: reporting,
  };
  const deps: Record<string, unknown> = {
    "server-only": {}, react: { cache: (fn: unknown) => fn },
    "react/jsx-runtime": { jsx: (type: unknown, props:unknown) => {
      if (type==="workspace") Object.assign(workspace,props);
      return type;
    } },
    "../auth/host-routing-policy": hostRouting,
    "next/headers": { headers: async () => new Headers({ host: identity.host }) },
    "next/navigation": { notFound: () => { throw new Error("not found"); } },
    "@clerk/nextjs/server": { auth: async () => identity },
    "@/lib/auth/host-brand": hosts, "../auth/host-brand": hosts,
    "@/lib/auth/auth-realm": realms, "@/lib/auth/request-realm": { getRequestAuthRealm: async () => identity.realm },
    "@/lib/db": { default: {
      user: { findUnique: async () => ({ id: "operator", clerkId: "user", authRealm: "estio", platformRole: identity.role }) },
      buildControl: { findUnique: async ({ where }: any) => {
        assert.deepEqual(where, { projectId_id: { projectId: "estio-pilot", id: "build" } });
        calls.push("design"); return null;
      } },
    } },
    "@/lib/build/review-guidance-runtime": { guidanceAvailable: async () => { calls.push("guidance"); return false; } },
    "@/app/(main)/_review/document": { reviewDocument: async () => { calls.push("hint"); return null; } },
    "./workspace": { default: "workspace" }, "./design-page": { default: "design" }, "./design-page.css": {},
    "./design-system": design, "./contract": { id, sameOrigin }, "./inventory-evidence": { inventoryRepository }, "./store": { BuildConflict: class extends Error {} },
    "@/lib/build/scanner": {}, "@/lib/build/external": {},
    "@/lib/build/store": {
      snapshot: async (project: unknown) => { assert.equal(boundary.projectIdOf(project), "estio-pilot"); calls.push("read"); return {}; },
      guidanceDoc: async (project: unknown, path: string) => {
        assert.equal(boundary.projectIdOf(project), "estio-pilot"); calls.push(path); return {};
      },
      jobFile: async (project: unknown, id: string, path: string) => {
        assert.equal(boundary.projectIdOf(project), "estio-pilot"); calls.push(id, path); return {};
      },
      operatorCommand: { parse: (value: unknown) => value },
      operator: async (actor: { internalUserId: string; clerkUserId: string }) => {
        assert.equal(boundary.projectIdOf(boundary.adminProject(actor, "write")), "estio-pilot");
        assert.equal(actor.clerkUserId, "user");
        calls.push(actor.internalUserId); return {};
      },
    },
    "@/lib/build/talk": {
      talks: async (actor: unknown) => { assert.equal(boundary.projectIdOf(boundary.adminProject(actor, "read")), "estio-pilot"); calls.push("open"); return []; },
      pastTalks: async (project: unknown) => { assert.equal(boundary.projectIdOf(project), "estio-pilot"); calls.push("past"); return []; },
      talk: async (project: unknown, id: string) => { assert.equal(boundary.projectIdOf(project), "estio-pilot"); calls.push(id); return {}; },
    },
    "next/server": { NextResponse: Response }, zod: { ZodError }, "node:crypto": { timingSafeEqual },
  };
  function load(file: string) {
    const code = ts.transpileModule(readFileSync(file, "utf8"), {
      fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText;
    const exports: Record<string, (...args: any[]) => any> = {};
    compileFunction(code, ["require", "exports", "process"])((name: string) => {
      assert.ok(name in deps, name);
      return deps[name];
    }, exports, { env });
    return exports;
  }
  deps["@/lib/auth/platform-access"] = load("lib/auth/platform-access.ts");
  deps["@/lib/build/access"] = deps["./access"] = load("lib/build/access.ts");
  const boundary = load("lib/build/project-access.ts");
  deps["@/lib/build/project-access"] = deps["./project-access"] = boundary;
  deps["../project-access"] = boundary;
  deps["@/lib/build/owner-filing-access"] = deps["../owner-filing-access"] = load("lib/build/owner-filing-access.ts");
  deps["@/lib/build/pilot/setup-gate"] = load("lib/build/pilot/setup-gate.ts");
  deps["@/lib/build/design-system-store"] = load("lib/build/design-system-store.ts");
  const http = load("lib/build/http.ts");
  deps["@/lib/build/http"] = http;
  const { getPlatformAdminContext: platform } = deps["@/lib/auth/platform-access"] as typeof import("../auth/platform-access");
  deps["@/lib/platform/page-moves"] = load("lib/platform/page-moves.ts");
  const legacyPlatform = load("app/(main)/admin/platform/[[...legacy]]/route.ts").GET;
  return { platform, legacyPlatform, identity, calls, env, workspace, secret, reporting, external: load("app/api/build/external/route.ts"), worker: load("app/api/build/worker/route.ts"), api: load("app/api/build/route.ts"),
    pages: ["", "/design"].map(suffix => ({
      suffix, page: load(`app/(main)/dearbuild${suffix}/page.tsx`).default,
      legacy: load(`app/(main)/admin/platform/build${suffix}/route.ts`).GET,
    })),
  };
}

test("the Workspace offers Library links only with lookup, setup and complete filing access", async () => {
  const {pages,env,workspace}=fixture();
  const open=()=>pages[0].page({searchParams:Promise.resolve({})});
  await open();
  assert.equal(workspace.libraryLinks,false);
  const required={
    DEARBUILD_OWNER_LOOKUP_ONLY:"1",DEARBUILD_OWNER_PILOT_SETUP_ENABLED:"1",DEARBUILD_OWNER_LIBRARY_LINKS_ENABLED:"1",
    DEARBUILD_OWNER_HISTORY_ENABLED:"1",DEARBUILD_REVIEW_ENVIRONMENT:"production",DEARBUILD_OWNER_FILING_ENABLED:"1",
    DEARBUILD_ASSOCIATION_REVIEW_KEY:randomBytes(32).toString("hex"),
  };
  Object.assign(env,required);
  await open();
  assert.equal(workspace.libraryLinks,true);
  assert.equal(workspace.pilotSetup,true);
  assert.equal(workspace.productRules,false);
  for(const [key,value] of Object.entries(required)) {
    delete env[key];
    await open();
    assert.equal(workspace.libraryLinks,false,key);
    env[key]=value;
  }
});

test("direct requests fail before workspace data, design, redirects, reads or writes", async () => {
  const { platform, identity, calls, pages, api } = fixture();
  const valid = { ...identity };
  for (const change of [{ userId: "" }, { userId: "other" }, { actor: {} }, { role: "ADMIN" }, { role: "MEMBER" },
    { realm: "substo" }, { host: "substo.com" }, { host: "customer.example" }, { host: "" }]) {
    Object.assign(identity, valid, change);
    assert.equal(await platform(), null);
    for (const { page, legacy, suffix } of pages) {
      await assert.rejects(page({ searchParams: Promise.resolve({}) }), /not found/);
      const response = await legacy(new Request(`https://estio.co/admin/platform/build${suffix}`));
      assert.equal(response.status, 404);
      assert.equal(response.headers.get("location"), null);
    }
    const request = new Request("https://estio.co/api/build", { method: "POST", headers: { origin: "https://estio.co" }, body: "{}" });
    assert.equal((await api.GET(request)).status, 403);
    assert.equal((await api.POST(request)).status, 403);
  }
  assert.deepEqual(calls, []);
});

test("Estio administrator can open both pages and legacy URLs preserve repeated queries and inherit fragments", async () => {
  const { calls, pages, api } = fixture();
  assert.equal(design.designSystems.form.page, "/dearbuild/design");
  for (const { suffix, page, legacy } of pages) {
    assert.equal(await page({ searchParams: Promise.resolve({}) }), suffix ? "design" : "workspace");
    const query = "?q=hello%20world&q=two%2Bthree&next=https%3A%2F%2Fother.example";
    const response = await legacy(new Request(`https://estio.co/admin/platform/build${suffix}${query}`));
    assert.equal(response.status, 307);
    assert.equal(response.headers.get("location"), `/dearbuild${suffix}${query}`);
    assert.match(response.headers.get("cache-control"), /no-store/);
  }
  const url = "https://estio.co/api/build";
  assert.equal((await api.GET(new Request(url))).status, 200);
  assert.equal((await api.GET(new Request(url + "?talk=conversation"))).status, 200);
  assert.equal((await api.GET(new Request(url + "?doc=guide"))).status, 200);
  assert.equal((await api.GET(new Request(url + "?job=task&file=path"))).status, 200);
  for (const origin of ["https://substo.com", "https://estio.co"]) {
    const response = await api.POST(new Request(url, { method: "POST", headers: { origin }, body: "{}" }));
    assert.equal(response.status, origin === "https://estio.co" ? 200 : 403);
  }
  assert.deepEqual(calls, ["guidance", "hint", "design", "read", "open", "past", "conversation", "guide", "task", "path", "operator"]);
});

test("bearer roles fail closed before parsing or data access and rotate independently", async () => {
  const { worker, external, secret, reporting, env, calls } = fixture();
  const valid = { ...env };
  const legacy = randomBytes(32).toString("hex");
  const check = async (route: typeof worker, authorization: string, allowed = false, host = "estio.co") => {
    const request = new Request("https://estio.co/api/build", {
      method: "POST", headers: { host, authorization, "x-forwarded-host": "estio.co" }, body: "invalid",
    });
    const result = await route.POST(request);
    assert.equal(result.status, allowed ? 400 : 403);
    assert.equal(request.bodyUsed, allowed);
    assert.equal(result.headers.get("cache-control"), "no-store");
    assert.deepEqual(await result.json(), { error: allowed ? "Invalid JSON" : "Forbidden" });
  };
  for (const [route, token, key] of [[worker, secret, "BUILD_WORKER_HTTP_SECRET"], [external, reporting, "BUILD_EXTERNAL_SECRET"]] as const) {
    for (const host of ["estio.co", "substo.com", "customer.example", ""]) {
      await check(route, `Bearer ${token}`, host === "estio.co", host);
    }
    for (const bad of ["", token, "Basic " + token, "Bearer  " + token, "Bearer " + legacy, "Bearer " + (route === worker ? reporting : secret)]) {
      await check(route, bad);
    }
    for (const invalid of [undefined, "", "disabled", "a".repeat(63), " ".repeat(64), "z".repeat(64)]) {
      env[key] = invalid;
      await check(route, "Bearer " + token);
      await check(route, "Bearer " + invalid);
    }
    env[key] = legacy;
    await check(route, "Bearer " + token);
    await check(route, "Bearer " + legacy, true);
    env.BUILD_WORKER_SECRET = legacy;
    await check(route, "Bearer " + legacy);
    env[key] = undefined;
    await check(route, "Bearer " + legacy);
    await check(route === worker ? external : worker, "Bearer " + (route === worker ? reporting : secret), true);
    delete env.BUILD_WORKER_SECRET;
    Object.assign(env, valid);
  }
  for (const setting of ["1", "invalid"]) {
    env.DEARBUILD_OWNER_LOOKUP_ONLY = setting;
    await check(worker, "Bearer " + secret);
    await check(external, "Bearer " + reporting);
    await check(worker, "Bearer " + reporting);
    await check(external, "Bearer " + secret);
  }
  env.DEARBUILD_OWNER_LOOKUP_ONLY = "0";
  await check(worker, "Bearer " + secret, true);
  await check(external, "Bearer " + reporting, true);
  delete env.DEARBUILD_OWNER_LOOKUP_ONLY;
  for (const invalid of [undefined, "", "bad id", "-mac", "m".repeat(121)]) {
    env.BUILD_WORKER_ID = invalid;
    await check(worker, "Bearer " + secret);
    await check(external, "Bearer " + reporting, true);
  }
  Object.assign(env, valid, { BUILD_EXTERNAL_SECRET: secret });
  await check(worker, "Bearer " + secret);
  await check(external, "Bearer " + secret);
  assert.deepEqual(calls, []);
});

test("every API rejects project selectors after authentication, before dispatch, without echoing input", async () => {
  const { calls, api, external, worker, secret, reporting } = fixture();
  const url = "https://estio.co/api/build";
  const headers = { host: "estio.co", origin: "https://estio.co", authorization: `Bearer ${secret}` };
  const query = "?projectId=private&projectId=estio-pilot";
  assert.equal((await api.GET(new Request(url + query, { headers }))).status, 400);
  for (const route of [api, external, worker]) {
    const post = (body: string, search = "", extra = {}) => route.POST(new Request(url + search,
      { method: "POST", headers: { ...headers, authorization: `Bearer ${route === external ? reporting : secret}`, ...extra }, body }));
    for (const result of [
      await post("{}", query), await post("{}", "?project=private"), await post("{}", "?project_id="), await post("{}", "?projectId[]=private"),
      await post('{"projectId":"private","projectId":null}'), await post('{"project":"estio-pilot"}'),
      await post('{"projectId":"estio-pilot"}', "?projectId=private"), await post("{}", "", { "x-build-project-id": "private" }),
    ]) {
      assert.equal(result.status, 400);
      assert.equal(result.headers.get("cache-control"), "no-store");
      assert.deepEqual(await result.json(), { error: "Project selection is unavailable" });
    }
    const invalid = route === api ? { origin: "https://substo.com" } : { authorization: "Bearer wrong" };
    assert.equal((await post("invalid", query, invalid)).status, 403);
    if (route !== api) assert.equal((await post("invalid", query, { host: "substo.com" })).status, 403);
  }
  assert.deepEqual(calls, []);
});

test("only authorized Platform bookmarks redirect, preserving the original query and browser fragment", async () => {
  const { legacyPlatform, identity } = fixture();
  for (const suffix of ["", "/access", "/access/settings", "/notifications", "/health", "/backups"]) {
    const query = "?app=substo&q=one%20two&q=three%2Bfour";
    const request = new Request("https://estio.co/admin/platform" + suffix + query + "#alerts");
    const result = await legacyPlatform(request);
    assert.equal(result.status, 307);
    assert.equal(result.headers.get("location"), "/platform" + suffix + query);
    assert.match(result.headers.get("cache-control"), /no-store/);
    const valid = { ...identity };
    for (const change of [{ userId: "" }, { actor: {} }, { role: "ADMIN" }, { host: "tenant.example" }, { realm: "substo" }]) {
      Object.assign(identity, valid, change);
      const denied = await legacyPlatform(request);
      assert.equal(denied.status, 404);
      assert.equal(denied.headers.get("location"), null);
    }
    Object.assign(identity, valid);
  }
  assert.equal((await legacyPlatform(new Request("https://estio.co/admin/platform/other"))).status, 404);
});
