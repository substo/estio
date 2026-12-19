import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mock, test } from "node:test";
import type { StudioAccess } from "@/lib/studio/access";
import { defaultAutomationSettings, recommendedAutomationPacing, type AutomationSettings } from "@/lib/studio/automation-policy";
import { SettingsVersionConflictError } from "@/lib/settings/errors";

const locationId = "fixture-location";
const admin: StudioAccess = { app: "substo", locationId, locationName: "Fixture", role: "ADMIN", userId: "clerk-admin" };
let access: StudioAccess | null = admin;
let tenantHost = false;
let impersonating = false;
let conflict = false;
const save = mock.fn(async (_id: string, _actor: string, version: number, _settings: AutomationSettings) => {
  if (conflict) throw new SettingsVersionConflictError(version, version + 1);
});
const revalidate = mock.fn((_path: string) => {});
const requireFromTest = createRequire(import.meta.url);
mock.module(requireFromTest.resolve("@clerk/nextjs/server"), { namedExports: { auth: async () => ({ actor: impersonating ? {} : null }) } });
mock.module("next/cache", { namedExports: { revalidatePath: revalidate } });
mock.module("../_components/context", { namedExports: { requireSettingsContext: async () => ({ access, tenantHost }) } });
mock.module("@/lib/auth/active-location", { namedExports: { resolveActiveLocation: async () => ({ user: { id: "database-admin" }, location: { id: locationId } }) } });
mock.module("@/lib/auth/crm-action-guard", { namedExports: { assertCrmActionAllowed: async () => {} } });
mock.module("@/lib/studio/automation-settings", { namedExports: { saveAutomationConfig: save } });

const form = (overrides: Record<string, string> = {}) => {
  const values = { locationId, version: "3", intent: "save", commentsPerHour: "3", mediaPerHour: "2", spacingSeconds: "70", ...overrides };
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

test("current admins in both apps can save and reset one Location document by version", async () => {
  const { saveAutomationAction } = await import("./actions");
  for (const app of ["substo", "estio"] as const) {
    access = { ...admin, app };
    assert.ok((await saveAutomationAction({}, form())).message);
    assert.deepEqual(save.mock.calls.at(-1)?.arguments, [locationId, "database-admin", 3, {
      ...defaultAutomationSettings, youtube: { commentsPerHour: 3, backgroundPerHour: 2, mediaPerHour: 2, minIntervalSeconds: 70, maxIntervalSeconds: 70, legacySharedMediaPerHour: 2 },
    }]);
  }
  assert.ok((await saveAutomationAction({}, form({ intent: "reset", commentsPerHour: "", version: "4" }))).message);
  assert.deepEqual(save.mock.calls.at(-1)?.arguments, [locationId, "database-admin", 4, defaultAutomationSettings]);
  assert.deepEqual(revalidate.mock.calls.at(-1)?.arguments, ["/settings/automation"]);
});

test("members, impersonation, satellite hosts and stale Location forms cannot write", async () => {
  const { saveAutomationAction } = await import("./actions");
  const count = save.mock.callCount();
  access = { ...admin, role: "MEMBER" };
  assert.ok((await saveAutomationAction({}, form())).error);
  access = admin;
  impersonating = true;
  assert.ok((await saveAutomationAction({}, form())).error);
  impersonating = false;
  tenantHost = true;
  assert.ok((await saveAutomationAction({}, form())).error);
  tenantHost = false;
  assert.ok((await saveAutomationAction({}, form({ locationId: "other-location" }))).error);
  access = null;
  assert.ok((await saveAutomationAction({}, form())).error);
  assert.equal(save.mock.callCount(), count);
  access = admin;
});

test("bounds are checked before writes and a stale version is reported", async () => {
  const { saveAutomationAction } = await import("./actions");
  const count = save.mock.callCount();
  assert.ok((await saveAutomationAction({}, form({ spacingSeconds: "29" }))).error);
  assert.ok((await saveAutomationAction({}, form({ commentsPerHour: "7" }))).error);
  assert.ok((await saveAutomationAction({}, form({ mediaPerHour: "1.5" }))).error);
  assert.equal(save.mock.callCount(), count);
  conflict = true;
  assert.match((await saveAutomationAction({}, form())).error ?? "", /Reload this page/);
  conflict = false;
});

test("v2 saves global defaults and an optional YouTube override by the same version", async () => {
  const { saveAutomationAction } = await import("./actions");
  const values = {
    schemaVersion: "2", "defaults.commentsPerHour": "", "defaults.backgroundPerHour": "2",
    "defaults.mediaPerHour": "2", "defaults.minIntervalSeconds": "1", "defaults.maxIntervalSeconds": "60",
    "youtube.commentsPerHour": "1", "youtube.backgroundPerHour": "3", "youtube.mediaPerHour": "4",
    "youtube.minIntervalSeconds": "7", "youtube.maxIntervalSeconds": "15",
  };
  assert.ok((await saveAutomationAction({}, form(values))).message);
  assert.deepEqual(save.mock.calls.at(-1)?.arguments[3], defaultAutomationSettings);
  assert.ok((await saveAutomationAction({}, form({ ...values, youtubeOverride: "on" }))).message);
  assert.deepEqual(save.mock.calls.at(-1)?.arguments[3], {
    schemaVersion: 2, defaults: recommendedAutomationPacing,
    youtube: { commentsPerHour: 1, backgroundPerHour: 3, mediaPerHour: 4, minIntervalSeconds: 7, maxIntervalSeconds: 15 },
  });
  const count = save.mock.callCount();
  assert.ok((await saveAutomationAction({}, form({ ...values, "defaults.maxIntervalSeconds": "0" }))).error);
  assert.ok((await saveAutomationAction({}, form({ ...values, youtubeOverride: "on", "youtube.minIntervalSeconds": "16" }))).error);
  assert.equal(save.mock.callCount(), count);
});
