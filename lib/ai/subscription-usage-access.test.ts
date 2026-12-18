import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as display from "./subscription-usage";
import * as summaryScope from "./usage-summary-scope";
import * as periods from "./usage-periods";
import { toClientConnection } from "./connections-model";
import { deviceOnline } from "../studio/devices-policy";

function load<T>(file: string, deps: Record<string, unknown>): T {
  const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  });
  const result = {};
  runInNewContext(`(function(require, exports) { ${outputText}\n})`, {}, { filename: file })((name: string) => {
    assert.ok(Object.hasOwn(deps, name), `Unexpected dependency: ${name}`);
    return deps[name];
  }, result);
  return result as T;
}

test("direct header requests fence the viewer, session, Location and realm in both apps", async () => {
  for (const app of ["estio", "substo"] as const) {
    const scope = { app, locationId: "current-location", sessionId: "current-session" };
    const session = { userId: "viewer", sessionId: scope.sessionId, actor: null as object | null };
    const active = { status: "authorized", role: "MEMBER", location: { id: scope.locationId, authRealm: app, access: "member" } };
    let spendReads = 0;
    let subscriptionReads = 0;
    const calls = { id: 2 };
    const actions = load<typeof import("@/app/(main)/admin/_actions/ai-usage")>("app/(main)/admin/_actions/ai-usage.ts", {
      "@clerk/nextjs/server": { auth: async () => session },
      "@/lib/auth/crm-action-guard": { assertCrmActionAllowed: async () => {} },
      "@/lib/auth/active-location": { resolveActiveLocation: async () => active },
      "@/lib/auth/location-context": {},
      "@/lib/auth/current-user": {},
      "@/lib/properties/active-location-access": {},
      "@/lib/ai/studio-usage-query": { studioUsageQuery: (locationId: string) => {
        assert.equal(locationId, scope.locationId);
      } },
      "@/lib/ai/usage-periods": periods,
      "@/lib/ai/usage-summary-scope": summaryScope,
      "@/lib/ai/subscription-usage-store": { loadSubscriptionUsage: async (locationId: string) => {
        assert.equal(locationId, scope.locationId);
        subscriptionReads++;
        return [{ provider: "codex", state: "current", windows: [{ label: "5-hour window", remaining: 0 }] }];
      } },
      "@/lib/db": { aiUsage: {
        aggregate: async ({ where }: { where: { locationId: string } }) => {
          assert.equal(where.locationId, scope.locationId);
          spendReads++;
          return { _count: { ...calls }, _sum: { totalTokens: 10, estimatedCostUsd: 2.50 } };
        },
        groupBy: async () => [], findMany: async () => [], count: async () => 0,
      }, $queryRaw: async () => [] },
    });

    assert.equal(await actions.getHeaderAiUsage({ ...scope, locationId: "other-location" }), null);
    assert.equal(await actions.getHeaderAiUsage({ ...scope, sessionId: "old-session" }), null);
    assert.equal(await actions.getHeaderAiUsage({ ...scope, app: app === "estio" ? "substo" : "estio" }), null);
    session.actor = { sub: "support" };
    assert.equal(await actions.getHeaderAiUsage(scope), null);
    assert.equal(await actions.getLocationAiUsageSummary(), null);
    assert.equal(subscriptionReads, 0);
    assert.equal(spendReads, 0);

    session.actor = null;
    const member = await actions.getHeaderAiUsage(scope);
    assert.equal(member?.spend, null);
    assert.equal(member?.subscriptions?.[0].windows[0].remaining, 0);
    assert.equal(await actions.getLocationAiUsageSummary(), null);
    assert.equal(spendReads, 0);
    active.role = "ADMIN";
    assert.equal((await actions.getHeaderAiUsage(scope))?.spend?.todayEstimatedCostUsd, 2.50);
    assert.equal(spendReads, 2);
    assert.equal(subscriptionReads, 2);
  }
});

test("stored readings query only a current member's own active-realm Mac and authorize Location ChatGPT separately", async () => {
  const owner = "own-clerk-id";
  let actor: unknown = null;
  let access: { userId: string; app: "estio" | "substo"; locationId: string; role: string } | null = {
    userId: owner, app: "substo", locationId: "location-a", role: "MEMBER",
  };
  let queries = 0;
  let hostedReads = 0;
  let personalReads = 0;
  let account = owner;
  let connected = true;
  const store = load<typeof import("./subscription-usage-store")>("lib/ai/subscription-usage-store.ts", {
    "server-only": {},
    "@clerk/nextjs/server": { auth: async () => ({ userId: owner, actor }) },
    "@prisma/client": { Prisma: { sql: (strings: TemplateStringsArray, ...values: string[]) => ({ sql: strings.join("?"), values }) } },
    "@/lib/studio/access": { getStudioAccess: async (id: string) => id === access?.locationId ? access : null },
    "@/lib/auth/active-location": { resolveActiveLocation: async () => ({
      status: "authorized", user: { id: "local-user", clerkId: account },
      location: { id: access?.locationId, authRealm: access?.app },
    }) },
    "@/lib/studio/devices-policy": { deviceOnline },
    "@/lib/studio/studio-db": { studioDb: { rows: async ({ sql, values }: { sql: string; values: string[] }) => {
      queries++;
      assert.match(sql, /t\.location_id = \? and t\.app = \?\s+and t\.created_by = \? and t\.revoked_at is null/);
      assert.match(sql, /studio_location_members/);
      assert.deepEqual(Array.from(values), [access!.locationId, access!.app, owner]);
      const at = new Date().toISOString();
      return [{
        name: "Own Mac", seen_at: at, created_by: owner, report: {
          codex: { authenticated: true, loginMethod: "chatgpt", key: "secret" },
          usage: { codex: { at, remaining: 6, plan: "private plan", windows: [{ label: "300 min", remaining: 6 }] } },
        },
      }];
    } } },
    "./connections-store": { loadPersonalChatGptConnection: async (id: string) => {
      personalReads++;
      assert.equal(id, "local-user");
      return connected ? { verifiedAt: new Date().toISOString(),
        usageLimits: { primary: { usedPercent: 40, windowDurationMins: 300, resetsAt: null }, secondary: null } } : null;
    }, loadLocationChatGptConnection: async (id: string) => {
      assert.equal(id, access!.locationId);
      hostedReads++;
      return { enabled: connected, hasCredential: connected, health: "connected", verifiedAt: new Date().toISOString(),
        usageLimits: { primary: { usedPercent: 70, windowDurationMins: 300, resetsAt: null }, secondary: null } };
    } },
    "./subscription-usage": display,
  });

  assert.equal((await store.loadSubscriptionUsage("other-location")).length, 0);
  actor = { sub: "support" };
  assert.equal((await store.loadSubscriptionUsage(access.locationId)).length, 0);
  actor = null;
  account = "different-user";
  assert.equal((await store.loadSubscriptionUsage(access.locationId)).length, 0);
  assert.equal(personalReads, 0);
  account = owner;
  assert.equal(queries, 0);
  const own = await store.loadSubscriptionUsage(access.locationId);
  assert.deepEqual(Array.from(own, sub => sub.provider), ["codex", "personal"]);
  assert.equal(own[1].windows[0].remaining, 60);
  assert.doesNotMatch(JSON.stringify(own), /own-clerk-id|secret|private plan/);
  assert.equal(hostedReads, 0);
  access = { ...access, app: "estio", role: "ADMIN" };
  assert.deepEqual(Array.from(await store.loadSubscriptionUsage(access.locationId), sub => sub.provider), ["codex", "personal", "chatgpt"]);
  connected = false;
  assert.deepEqual(Array.from(await store.loadSubscriptionUsage(access.locationId), sub => sub.provider), ["codex"]);
  access = null;
  assert.equal((await store.loadSubscriptionUsage("location-a")).length, 0);
});

test("direct AI settings reads hide admin spending and strip connection quotas and owners", async () => {
  let role = "MEMBER";
  let actor: unknown = null;
  let budgetReads = 0;
  const userId = "my-owner-id";
  const locationId = "current-location";
  const connection = { scope: "device", kind: "device_claude", id: "my-device", ownerUserId: userId, remainingPercent: 5 };
  const ai = load<typeof import("./routing-service")>("lib/ai/routing-service.ts", {
    "server-only": {},
    "@clerk/nextjs/server": { auth: async () => ({ userId, actor }) },
    "@/lib/db": {},
    "@/lib/settings/service": {},
    "@/lib/studio/access": { getStudioAccess: async (id: string) => id === locationId ? { locationId, userId, role } : null },
    "@/lib/studio/ai-settings-policy": { canManageStudioAi: () => role === "ADMIN" },
    "@/lib/studio/studio-db": { studioDb: { call: async (name: string) => name.endsWith("_owners") ? [] : {} } },
    "@/lib/studio/db": {},
    "./routing-store": {
      readLocationAiRouting: async () => ({ settings: { chain: [] } }),
      getLocationAiBudget: async () => { budgetReads++; return { spentMicros: 900 }; },
    },
    "./connections": { getAiConnections: async () => ({ connections: [
      connection,
      { ...connection, id: "teammate-device", ownerUserId: "teammate-owner-id" },
      { id: "hosted", scope: "location", kind: "chatgpt_subscription", remainingPercent: 99 },
    ] }) },
    "./connections-model": { toClientConnection },
    "./routing": { orderAiRouteSteps: (steps: unknown) => steps },
    "./location-ai-route": { AiRoutingError: Error },
  });

  const member = await ai.getLocationAiRouting(locationId);
  assert.equal(member.budget, null);
  assert.equal(budgetReads, 0);
  assert.deepEqual(Array.from(member.connections, c => c.id), ["my-device", "hosted"]);
  assert.doesNotMatch(JSON.stringify(member), /owner-id|remainingPercent/);
  role = "ADMIN";
  actor = { sub: "support" };
  const impersonated = await ai.getLocationAiRouting(locationId);
  assert.equal(impersonated.budget, null);
  assert.deepEqual(Array.from(impersonated.connections, c => c.id), ["hosted"]);
  actor = null;
  assert.equal((await ai.getLocationAiRouting(locationId)).budget?.spentMicros, 900);
  await assert.rejects(() => ai.getLocationAiRouting("other-location"));
});

test("personal ChatGPT display requires the viewer's verified account and a stored credential", async () => {
  const at = new Date().toISOString();
  const limits = { primary: { usedPercent: 33, windowDurationMins: 300, resetsAt: null }, secondary: null };
  let connected = true;
  let hasCredential = false;
  let checks = 0;
  const store = load<typeof import("./connections-store")>("lib/ai/connections-store.ts", {
    "@/lib/settings/constants": {
      SETTINGS_DOMAINS: { USER_CHATGPT_SUBSCRIPTION_INTEGRATIONS: "personal" },
      SETTINGS_SECRET_KEYS: { CHATGPT_CODEX_AUTH_CACHE: "credential" },
    },
    "@/lib/settings/service": { settingsService: {
      getDocument: async (scope: { scopeType: string; scopeId: string; domain: string }) => {
        assert.deepEqual({ ...scope }, { scopeType: "USER", scopeId: "local-viewer", domain: "personal" });
        return { payload: { enabled: connected, health: "connected", verifiedAt: at, usageLimits: limits, emailMasked: "private" } };
      },
      hasSecret: async (scope: { scopeType: string; scopeId: string; domain: string; secretKey: string }) => {
        assert.deepEqual({ ...scope }, { scopeType: "USER", scopeId: "local-viewer", domain: "personal", secretKey: "credential" });
        checks++;
        return hasCredential;
      },
    } },
    "./chatgpt-subscription": {},
    "./provider-model-catalog": {},
    "./connections-model": {},
  });
  assert.equal(await store.loadPersonalChatGptConnection("local-viewer"), null);
  hasCredential = true;
  const snapshot = await store.loadPersonalChatGptConnection("local-viewer");
  assert.deepEqual({ ...snapshot }, { verifiedAt: at, usageLimits: limits });
  connected = false;
  assert.equal(await store.loadPersonalChatGptConnection("local-viewer"), null);
  assert.equal(checks, 2);
});
