import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";

// Per-request React.cache is a pass-through outside a server render.
const passthroughReact = { cache: <T>(fn: T) => fn };

function load(file: string, deps: Record<string, any>) {
  const module = { exports: {} as any };
  const code = ts.transpileModule(fs.readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  vm.runInNewContext(code, { module, exports: module.exports, Request, Response, URL, require: (name: string) => { if (name === "react" && !(name in deps)) return passthroughReact; assert.ok(name in deps, name); return deps[name]; } });
  return module.exports;
}
function context(status = "authorized", storage: string | null = "location-a") {
  return load("lib/studio/route-context.ts", {
    "server-only": {}, "next/navigation": { redirect: (path: string) => { throw new Error(`REDIRECT:${path}`); } },
    "@/lib/auth/tenant-context": { resolveTenantContext: async () => status !== "authorized" ? null : ({ resolution: { status, location: status === "authorized" ? { id: "location-a" } : null }, locationId: storage }) },
  });
}
function request(tenant?: string, method = "POST") {
  return new Request("https://substo.com/studio/content/idea-reviews/api", { method, headers: tenant ? { "X-Studio-Tenant": tenant } : {} });
}
test("clean route params use active Location mapping, never posted URL storage identity", async () => {
  const api = context();
  const value = await api.studioRouteParams(Promise.resolve({ recordId: "record", locationId: "foreign-storage" }));
  assert.equal(value.locationId, "location-a"); assert.equal(value.recordId, "record");
  const get = await api.studioRouteParams(Promise.resolve({}), request(undefined, "GET")); assert.equal(get.locationId, "location-a");
});
test("commands reject stale or absent rendered Location identity before any execution", async () => {
  const api = context(); let executions = 0;
  const handler = api.withStudioRoute(async (req: Request, ctx: any) => {
    const { locationId } = await api.studioRouteParams(ctx.params, req); executions++; return Response.json({ locationId });
  });
  for (const tenant of [undefined, "location-b"]) {
    const result = await handler(request(tenant), { params: Promise.resolve({}) }); assert.equal(result.status, 409);
  }
  assert.equal(executions, 0);
  const accepted = await handler(request("location-a"), { params: Promise.resolve({}) }); assert.equal(accepted.status, 200); assert.equal(executions, 1);
});
test("no-access and missing storage fail closed; pages return to the existing tenant chooser", async () => {
  for (const [status, storage, code] of [["no_access", "storage-a", 403], ["selection_required", null, 403], ["authorized", null, 403]] as const) {
    const api = context(status, storage);
    await assert.rejects(api.studioRouteParams(Promise.resolve({}), request("location-a")), (error: any) => error.status === code);
    await assert.rejects(api.studioRouteParams(Promise.resolve({})), /REDIRECT:\/studio\/select/);
  }
});
test("generated Studio links never expose the legacy workspace prefix", () => {
  const files = ["app", "lib", "components"].flatMap((root) => fs.readdirSync(root, { recursive: true }).filter((name) => /\.(ts|tsx)$/.test(String(name)) && !/\.test\./.test(String(name))).map((name) => `${root}/${name}`));
  for (const file of files) assert.doesNotMatch(fs.readFileSync(file, "utf8"), /\/studio\/workspace\/\$\{/ , file);
});

test("storage access follows the active canonical Location and realm without a membership mirror", async () => {
  for (const realm of ["estio", "substo"]) for (const matches of [true, false]) {
    const location = { id: matches ? "location-a" : "location-b", authRealm: realm, name: "Canonical location" };
    const api = load("lib/studio/access.ts", {
      "server-only": {}, "../platform/profile-lifecycle": { isPlatformProfileDeleted: async () => false }, "./studio-db": { studioDb: {} },
      "@clerk/nextjs/server": { auth: async () => ({ userId: "person", actor: null }) },
      "next/headers": { headers: async () => ({ get: () => realm }) },
      "@/lib/auth/active-location": {
        resolveActiveLocation: async () => ({ status: "authorized", location, role: "ADMIN" }),
        validateActiveLocationSelection: async () => ({ status: "authorized", user: {}, role: "ADMIN", location }),
      },
      "@/lib/auth/host-brand": { getHostBrandConfig: () => ({}), resolveHostBrand: () => realm },
      "@/lib/auth/impersonation": {}, "./access-policy": { isStudioLocationAllowedForSession: () => true },
    });
    const result = await api.getStudioAccess("location-a");
    if (matches) { assert.equal(result.locationName, "Canonical location"); assert.equal(result.app, realm); assert.equal(result.locationId, "location-a"); }
    else assert.equal(result, null);
  }
});

test("Studio API database failures propagate without old provider fallback", async () => {
  const api = context();
  await assert.rejects(api.withStudioRoute(async () => { throw new Error("database unavailable"); })(request("location-a"), { params: Promise.resolve({}) }), /database unavailable/);
});

test("Studio memory rejects a stale workspace, impersonation, a member and a foreign origin before storage", async () => {
  const calls: Array<Record<string, unknown>> = [];
  let actor = false, role = "ADMIN";
  const origin = "https://substo.com";
  const route = load("app/(main)/studio/(tenant)/assistant/memory/api/route.ts", {
    "@clerk/nextjs/server": { auth: async () => ({ actor, userId: "owner" }) },
    "@/lib/platform/profile": { getPlatformProfile: async () => ({ origin }) },
    "@/lib/studio/access": { getStudioAccess: async () => ({ userId: "owner", role, app: "substo" }) },
    "@/lib/studio/ai-settings-policy": await import("./ai-settings-policy"),
    "@/lib/studio/command-http": await import("./command-http"),
    "@/lib/studio/route-context": context(),
    "@/lib/studio/command-error": await import("./command-error"),
    "@/lib/studio/db": await import("./db"),
    "@/lib/studio/creator-memory": await import("./creator-memory"),
    "@/lib/studio/studio-db": { studioDb: { call: async (name: string, args: Record<string, unknown>) => {
      assert.equal(name, "studio_creator_memory_command");
      calls.push(args);
      return { notes: [], version: 1 };
    } } },
  });
  const params = Promise.resolve({});
  const post = (tenant = "location-a", from = origin) => route.POST(new Request(origin + "/studio/assistant/memory/api", {
    method: "POST", headers: { "X-Studio-Tenant": tenant, "Content-Type": "application/json", Origin: from },
    body: JSON.stringify({ action: "save", id: null, version: 0, text: "Public talks", kind: "purpose", locationId: "other", userId: "other" }),
  }), { params });
  const get = () => route.GET(request("location-a", "GET"), { params });
  assert.equal((await post("other")).status, 409);
  assert.equal((await post("location-a", "https://example.org")).status, 403);
  actor = true;
  assert.equal((await get()).status, 403);
  assert.equal((await post()).status, 403);
  actor = false;
  role = "MEMBER";
  assert.equal((await get()).status, 403);
  assert.equal((await post()).status, 403);
  assert.equal(calls.length, 0);
  role = "ADMIN";
  assert.equal((await get()).headers.get("Cache-Control"), "private, no-store");
  assert.equal((await post()).status, 200);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].p_user, "owner");
  assert.equal(calls[1].p_location, "location-a");
});

test("Mac status rejects stale or unauthorized reads before device storage and keeps failures private", async () => {
  for (const app of ["estio", "substo"]) {
    const owner = { app, userId: "owner", locationId: "location-a", role: "ADMIN" };
    const member = { id: owner.locationId, authRealm: app, access: "member" };
    let session: { userId: string | null; sessionId: string; actor: boolean } = { userId: owner.userId, sessionId: "session-a", actor: false };
    let access: typeof owner | null = owner;
    let location = member;
    let reads = 0;
    const service = load("lib/studio/workspace/mac-status-server.ts", {
      "server-only": {}, "@prisma/client": await import("@prisma/client"),
      "@clerk/nextjs/server": { auth: async () => session },
      "@/lib/auth/active-location": { resolveActiveLocation: async () => ({ location }) },
      "../access": { getStudioAccess: async () => access },
      "../ai-settings-policy": await import("./ai-settings-policy"),
      "./mac-status": await import("./workspace/mac-status"),
      "../studio-db": { studioDb: { one: async (query: { sql: string; values: unknown[] }) => {
        reads++;
        assert.match(query.sql, /where location_id = \? and app = \?\s+and created_by = \? and revoked_at is null/);
        assert.deepEqual(query.values, [owner.locationId, app, owner.userId]);
        assert.match(query.sql, /max\(seen_at\) filter[\s\S]*report->'draining'/);
        assert.doesNotMatch(query.sql, /videoAssembly|allowed_kinds|paused|capacity|processing_enabled|studio_jobs|studio_device_commands/);
        if (reads === 1) return { paired: false, seen_at: null };
        if (reads === 2) return { paired: true, seen_at: new Date().toISOString() };
        throw new Error("private database detail");
      } } },
    });
    const route = load("app/(main)/studio/(tenant)/mac-status/api/route.ts", {
      "@/lib/studio/route-context": context(), "@/lib/studio/workspace/mac-status-server": service,
    });
    const get = async (tenant: string | null = owner.locationId, sessionId: string | null = "session-a") => {
      const result = await route.GET(new Request(`https://${app}.test/studio/mac-status/api?locationId=other`, {
        headers: { ...(tenant ? { "X-Studio-Tenant": tenant } : {}), ...(sessionId ? { "X-Studio-Session": sessionId } : {}) },
      }), { params: Promise.resolve({}) });
      assert.match(result.headers.get("Cache-Control"), /no-store/);
      return result;
    };
    assert.equal((await get(null)).status, 409);
    assert.equal((await get("location-b")).status, 409);
    assert.equal((await get("x".repeat(256))).status, 400);
    assert.equal((await get(owner.locationId, null)).status, 403);
    assert.equal((await get(owner.locationId, "another-session")).status, 403);
    session.userId = null;
    assert.equal((await get()).status, 403);
    session = { userId: owner.userId, sessionId: "session-a", actor: true };
    assert.equal((await get()).status, 403);
    session.actor = false;
    for (access of [null, { ...owner, userId: "other" }, { ...owner, role: "MEMBER" }, { ...owner, locationId: "other" }]) {
      assert.equal((await get()).status, 403);
    }
    access = owner;
    for (location of [{ ...member, id: "other" }, { ...member, access: "platform" }, { ...member, authRealm: "other" }]) {
      assert.equal((await get()).status, 403);
    }
    assert.equal(reads, 0);
    location = member;
    const none = await get();
    assert.equal(none.status, 200);
    assert.equal((await none.json()).state, "unpaired");
    const connected = await get();
    assert.equal(connected.status, 200);
    const status = await connected.json();
    assert.equal(status.state, "connected");
    assert.deepEqual(Object.keys(status).sort(), ["checkedAt", "expiresAt", "state"]);
    const unavailable = await get();
    assert.equal(unavailable.status, 503);
    assert.doesNotMatch(await unavailable.text(), /private database detail|unpaired/);
    assert.equal(reads, 3);
  }
});
