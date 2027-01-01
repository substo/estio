import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import type { Actor } from "./service";
import * as entry from "./entry";
import * as state from "./state";
import { buildOnboardingView } from "./view";
import * as settings from "../settings/constants";
import * as errors from "../settings/errors";
import * as time from "../studio/format-time";

// Exercise the production transaction and landing reader with no providers, session or database.
function load<T>(file: string, deps: Record<string, unknown>) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  runInNewContext(code, { exports, require(name: string) {
    assert.ok(Object.hasOwn(deps, name), name);
    return deps[name];
  } });
  return exports as T;
}

const initial = { name: "  Bicycle   Workshop ", timeZone: "America/New_York", firstAction: "script", mode: "manual",
  version: 0, previousName: "Suggested", previousTimeZone: null } as const;

function fixture(app: Actor["app"], goal: string | null) {
  const actor: Actor = { app, role: "ADMIN", impersonating: false, locationId: "one", clerkUserId: "subject", dbUserId: "person" };
  const data = {
    admitted: true, membership: true, conflict: false, cookie: "", version: 0,
    location: { name: "Suggested", timeZone: null as string | null }, saved: state.emptyState(),
  };
  const db = {
    $queryRaw(parts: TemplateStringsArray, ...values: string[]) {
      const sql = parts.join("?");
      assert.match(sql, /realm = \? and subject = \? and location_id = \?/);
      assert.match(sql, /state = 'active' and intent = 'owner' and approved_at is not null and verified/);
      return data.admitted && values.join("/") === app + "/subject/one" ? [{ goal }] : [];
    },
    async $transaction(run: (tx: unknown) => Promise<void>) {
      const pending = { ...data.location };
      const tx = { $queryRaw: db.$queryRaw, location: {
        updateMany({ where, data: patch }: { where: Record<string, unknown>; data: typeof pending }) {
          assert.equal(where.id, "one");
          assert.equal(where.authRealm, app);
          assert.ok(where.users && where.userRoles);
          if (!data.membership || where.name !== pending.name || where.timeZone !== pending.timeZone) return { count: 0 };
          Object.assign(pending, patch);
          return { count: 1 };
        },
      } };
      await run(tx);
      data.location = pending;
    },
  };
  const owner = load<typeof import("./owner")>("./owner.ts", {
    "server-only": {}, "@/lib/db": db, "./state": state, "./entry": entry, "@/lib/studio/format-time": time,
    "@/lib/settings/constants": settings, "@/lib/settings/errors": errors,
    "@/lib/settings/service": { settingsService: {
      getDocument: () => data.version ? { version: data.version, payload: data.saved } : null,
      upsertDocument(input: Record<string, unknown>) {
        assert.ok(input.tx);
        assert.equal(input.actorUserId, "person");
        assert.equal(input.domain, "location.onboarding");
        assert.equal(input.scopeId, "one");
        assert.equal(input.expectedVersion, data.version);
        if (data.conflict) throw new errors.SettingsVersionConflictError(0, 1);
        data.saved = state.onboardingStateSchema.parse(structuredClone(input.payload));
        data.version++;
      },
    } },
  });
  const { onboardingLandingFor } = load<typeof import("./auto-open")>("./auto-open.ts", {
    "./actor": { onboardingActor: (locationId: string) => ({ ...actor, locationId }) }, "./owner": owner, "./entry": entry,
    "./research": { loadOnboardingState: () => ({ state: structuredClone(data.saved) }) },
    "next/headers": { cookies: () => ({ get: () => ({ value: data.cookie }) }) },
  });
  return { actor, data, ...owner, landing: onboardingLandingFor };
}

test("manual completion survives a fresh dashboard, retry and later optional research on both apps", async () => {
  for (const app of ["estio", "substo"] as const) {
    const { actor, data, saveBasics, landing, ownerAction } = fixture(app, "follow-up");
    assert.equal((await landing("one", "studio"))?.redirect, "/studio/onboarding");
    assert.equal(await ownerAction(actor), "contact");
    await saveBasics(actor, initial);
    assert.deepEqual(data.location, { name: "Bicycle Workshop", timeZone: initial.timeZone });
    assert.equal(data.saved.status, "done");
    assert.ok(data.saved.completedAt && data.saved.startedAt);
    assert.equal(data.saved.runs.length, 0);
    const reopened = await landing("one", "crm");
    assert.equal(reopened?.redirect, null);
    assert.equal(reopened?.href, "/studio/content/create?first=script");
    assert.equal(reopened?.list, "/studio/content");
    await assert.rejects(saveBasics(actor, { ...initial, name: "Stale" }), /Reload/);
    assert.equal(data.version, 1);
    data.saved = state.startBatch(data.saved, "later", ["business"], {});
    assert.equal((await landing("one", "studio"))?.redirect, null);
  }
});

test("save for later persists the choice, and AI setup does not queue research", async () => {
  const { actor, data, saveBasics, landing, ownerAction } = fixture("substo", "script");
  await saveBasics(actor, { ...initial, mode: "later", firstAction: "contact" });
  data.cookie = "one";
  assert.equal((await landing("one", "crm"))?.label, "Resume business setup");
  data.cookie = "";
  assert.equal((await landing("one", "crm"))?.redirect, "/admin/onboarding");
  const view = buildOnboardingView({ ...actor, profile: null, location: data.location, firstAction: await ownerAction(actor),
    state: data.saved, version: data.version, ai: { available: false, sources: [] } });
  assert.equal(view.firstAction, "contact");
  await saveBasics(actor, { ...initial, mode: "ai", version: view.version, firstAction: view.firstAction,
    previousName: data.location.name, previousTimeZone: data.location.timeZone });
  assert.equal(data.saved.status, "in_progress");
  assert.equal(data.saved.runs.length, 0);
  assert.equal(data.saved.completedAt, null);
});

test("team admins, legacy accounts, other Locations, revoked access and impersonation cannot start owner setup", async () => {
  const { actor, data, saveBasics, landing, ownerAction } = fixture("estio", "listing");
  assert.equal(await landing("another", "studio"), null);
  for (const change of [{ app: "substo" as const }, { role: "MEMBER" }, { impersonating: true }, { clerkUserId: "other" }]) {
    const other = { ...actor, ...change };
    assert.equal(await ownerAction(other), null);
    await assert.rejects(saveBasics(other, initial), /owner/);
  }
  data.admitted = false;
  assert.equal(await landing("one", "crm"), null);
  await assert.rejects(saveBasics(actor, initial), /owner/);
  data.admitted = true;
  data.membership = false;
  await assert.rejects(saveBasics(actor, initial), /Reload/);
  assert.equal(data.version, 0);
});

test("invalid inputs and a concurrent document update leave both Location fields unchanged", async () => {
  const { actor, data, saveBasics } = fixture("estio", null);
  await assert.rejects(saveBasics(actor, { ...initial, timeZone: "Unknown/Here" }), /time zone/);
  await assert.rejects(saveBasics(actor, { ...initial, name: "  " }), /business name/);
  await assert.rejects(saveBasics(actor, { ...initial, previousName: "Earlier" }), /Reload/);
  data.conflict = true;
  await assert.rejects(saveBasics(actor, initial), /Reload/);
  assert.deepEqual(data.location, { name: "Suggested", timeZone: null });
  assert.equal(data.version, 0);
});

test("only fixed internal destinations follow signup answers", () => {
  for (const goal of ["contact", "follow-up", "listing"]) assert.equal(entry.suggestedAction("estio", goal), "contact");
  for (const goal of ["research", "idea"]) assert.equal(entry.suggestedAction("substo", goal), "idea");
  assert.equal(entry.suggestedAction("substo", "script"), "script");
  assert.equal(entry.suggestedAction("estio", "other"), "contact");
  assert.equal(entry.suggestedAction("substo", "//example.invalid"), "idea");
});
