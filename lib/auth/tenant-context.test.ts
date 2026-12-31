import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";
import { NextRequest, NextResponse } from "next/server";

// Per-request React.cache is a pass-through outside a server render.
const passthroughReact = { cache: <T>(fn: T) => fn };

function load(file: string, deps: Record<string, any>) {
  const module = { exports: {} as any };
  const code = ts.transpileModule(fs.readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  vm.runInNewContext(code, { module, exports: module.exports, require: (name: string) => { if (name === "react" && !(name in deps)) return passthroughReact; assert.ok(name in deps, `Unexpected dependency: ${name}`); return deps[name]; }, URL });
  return module.exports;
}
const locationId = "11111111-1111-4111-8111-111111111111";
function context(options: { realm?: string; denied?: boolean } = {}) {
  const selected: string[] = [];
  const api = load("lib/auth/tenant-context.ts", {
    "server-only": {}, "./request-realm": { getRequestAuthRealm: async () => options.realm ?? "substo" },
    "./active-location": {
      resolveActiveLocation: async () => ({ status: "authorized", location: { id: "cookie-a" } }),
      validateActiveLocationSelection: async (id: string) => { selected.push(id); return options.denied ? { status: "no_access" } : { status: "authorized", location: { id } }; },
    },
  });
  return { api, selected };
}
test("explicit canonical Location is authorized directly in each realm", async () => {
  for (const realm of ["estio", "substo"]) {
    const { api, selected } = context({ realm });
    assert.equal((await api.resolveTenantContext({ locationId })).locationId, locationId);
    assert.deepEqual(selected, [locationId]);
    assert.equal((await api.resolveTenantContext()).locationId, "cookie-a");
  }
});
test("unknown realm and denied Location fail closed without cookie fallback", async () => {
  assert.equal(await context({ realm: "unknown" }).api.resolveTenantContext(), null);
  assert.equal(await context({ denied: true }).api.resolveTenantContext({ locationId: "foreign" }), null);
});

test("native tenant switches reauthorize before provisioning or changing the cookie", async () => {
  for (const allowed of [true, false]) {
    const checks: string[] = [];
    const api = load("app/api/studio/tenant-switch/route.ts", {
      "next/server": { NextResponse }, "@/lib/auth/host-brand": { getHostOrigin: () => "https://substo.com" },
      "@/lib/auth/product-navigation": { studioDestination: async (id: string) => { checks.push(id); return allowed ? { locationId: id, path: `/studio` } : null; } },
      "@/lib/auth/active-location": { ACTIVE_LOCATION_COOKIE: "active_location_id", ACTIVE_LOCATION_COOKIE_OPTIONS: { httpOnly: true, path: "/", sameSite: "lax" }, validateActiveLocationSelection: async (id: string) => { checks.push(id); return allowed ? { status: "authorized", location: { id } } : { status: "no_access" }; } },
    });
    const paths = { studio: "/studio", crm: "/admin", team: "/settings/team", settings: "/settings" };
    for (const [product, path] of Object.entries(paths)) {
      const body = new FormData(); body.set("product", product); body.set("locationId", "tenant-b");
      const response = await api.POST(new NextRequest("https://substo.com/api/studio/tenant-switch", { method: "POST", headers: { host: "substo.com", origin: "https://substo.com" }, body }));
      assert.equal(response.status, 303); assert.equal(response.cookies.get("active_location_id")?.value, allowed ? "tenant-b" : undefined);
      const destination = new URL(response.headers.get("location")!);
      assert.equal(destination.pathname + destination.search, allowed ? path : "/studio/select?error=access");
    }
    assert.deepEqual(checks, Object.keys(paths).map(() => "tenant-b"));
    const foreignBody = new FormData(); foreignBody.set("product", "studio"); foreignBody.set("locationId", "foreign");
    const foreign = await api.POST(new NextRequest("https://substo.com/api/studio/tenant-switch", { method: "POST", headers: { host: "substo.com", origin: "https://estio.co" }, body: foreignBody }));
    assert.equal(foreign.status, 403); assert.equal(checks.length, Object.keys(paths).length);
  }
});

test("Studio shell loads the same platform location choices as CRM without replacing route context", async () => {
  for (const platform of [true, false]) {
    for (const role of ["ADMIN", "MEMBER"]) {
      let optionsCalls = 0;
      const available = [{ id: "tenant-b", name: "Canonical", role, isPlatformMaster: false, contactAccessScope: "ALL" }];
      const choices = [{ id: "master", name: "Master" }, { id: "support-target", name: "Support" }];
      const shellData = load("components/app-shell/app-shell-data.ts", {
        "server-only": {},
        "next/headers": { headers: async () => new Headers({ host: "estio.co" }) },
        "@clerk/nextjs/server": { auth: async () => ({ userId: "owner", sessionId: "session", actor: null }) },
        "@/lib/studio/workspace/mac-status-server": { getMacConnectionStatus: async () => null },
        "@/lib/auth/host-brand": await import("./host-brand"),
        // The Location's config row (layout from the website document, logos from the Business profile).
        "@/lib/location-config/service": { getLocationConfig: async (locationId: string) => { assert.equal(locationId, "tenant-b"); return { theme: { logo: { url: "/logo.png", lightUrl: "/logo-light.png" } } }; } },
        "@/lib/ai/usage-summary-scope": { canAccessAiUsageView: (scope: string, isAdmin: boolean) => scope === "user" || isAdmin },
        "@/lib/auth/platform-access": { getPlatformAdminContext: async () => platform ? { internalUserId: "platform-actor" } : null },
        "@/lib/auth/platform-location-options": { listPlatformLocationLoginOptions: async (id: string) => { assert.equal(id, "platform-actor"); optionsCalls++; return choices; } },
      });
      const api = load("app/(main)/studio/_components/studio-shell-data.ts", {
        "server-only": {},
        "@clerk/nextjs/server": { auth: async () => ({ actor: null }) },
        "@/lib/auth/tenant-context": { resolveTenantContext: async () => ({ app: "estio", locationId, resolution: { status: "authorized", clerkUserId: "owner", location: { id: "tenant-b", access: "member", authRealm: "estio" }, role, availableLocations: available } }) },
        "@/lib/auth/impersonation": {},
        "@/components/app-shell/app-shell-data": shellData,
        "@/lib/auth/active-location": {}, "@/lib/auth/request-realm": {}, "@/lib/studio/rest": { isStudioProviderUnavailable: () => false },
      });
      const result = await api.getStudioShellData({ locationId });
      assert.equal(result.activeLocationId, "tenant-b");
      assert.equal(result.studioLocationId, locationId);
      assert.equal(result.platformLoginLocations, platform ? choices : null);
      assert.equal(optionsCalls, platform ? 1 : 0);
      assert.deepEqual(Array.from(result.locations, (row: any) => row.id), ["tenant-b"]);
      // The same tenant logo and admin-only AI usage rule as the CRM header.
      assert.equal(result.logoUrl, "/logo.png");
      assert.equal(result.canViewAiUsage, role === "ADMIN");
      assert.equal(result.macStatus, null, "a mismatched Studio scope cannot request Mac status");
    }
  }
});

test("platform login accepts only the two known product destinations", async () => {
  const products: string[] = [];
  const api = load("app/api/platform/impersonation/start/route.ts", {
    "next/server": { NextResponse }, "@/lib/auth/impersonation": { startImpersonation: async (input: any) => { products.push(input.product); return { launchUrl: "/sign-in" }; } },
    "@/lib/auth/impersonation-policy": { describeImpersonationStartError: () => "Denied" },
  });
  for (const product of ["studio", "crm", "https://foreign.invalid"]) {
    const response = await api.POST(new Request("https://estio.co/api/platform/impersonation/start", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ product, targetUserId: "target", locationId: "tenant" }) }));
    assert.equal(response.status, 200);
  }
  assert.deepEqual(products, ["studio", "crm", "crm"]);
});

test("database failures propagate instead of falling back to an old workspace mirror", async () => {
  const api = load("app/(main)/studio/_components/studio-shell-data.ts", {
    "server-only": {}, "@clerk/nextjs/server": {}, "@/lib/auth/impersonation": {},
    "@/lib/auth/tenant-context": { resolveTenantContext: async () => { throw new Error("schema unavailable"); } },
    "@/components/app-shell/app-shell-data": {},
  });
  await assert.rejects(api.getStudioShellData(), /schema unavailable/);
});
