import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { defaultAutomationSettings, recommendedAutomationPacing } from "./automation-policy";

let document: { version: number; payload: unknown } | null = null;
const upsertDocument = mock.fn(async (_input: unknown) => {});
mock.module("server-only", { namedExports: {} });
mock.module("@/lib/settings/service", { namedExports: {
  settingsService: { getDocument: async () => document, upsertDocument },
} });

test("settings load without a rewrite and retain the prior shared cap when other fields change", async () => {
  const { readAutomationConfig, saveAutomationConfig } = await import("./automation-settings");
  assert.deepEqual(await readAutomationConfig("fixture"), { version: 0, value: defaultAutomationSettings });
  document = { version: 4, payload: { youtube: { commentsPerHour: 1, mediaPerHour: 2, spacingSeconds: 30 } } };
  const existing = await readAutomationConfig("fixture");
  assert.equal(existing.value.youtube?.legacySharedMediaPerHour, 2);
  assert.equal(upsertDocument.mock.callCount(), 0);

  const edited = { ...defaultAutomationSettings, youtube: { ...recommendedAutomationPacing, commentsPerHour: 1 } };
  await saveAutomationConfig("fixture", "admin", 4, edited);
  assert.deepEqual(upsertDocument.mock.calls.at(-1)?.arguments[0], {
    scopeType: "LOCATION", scopeId: "fixture", domain: "location.automation", actorUserId: "admin", expectedVersion: 4,
    payload: { ...edited, youtube: { ...edited.youtube, legacySharedMediaPerHour: 2 } },
  });
  const changedBudget = { ...edited, youtube: { ...edited.youtube, backgroundPerHour: 3 } };
  await saveAutomationConfig("fixture", "admin", 4, changedBudget);
  assert.deepEqual(upsertDocument.mock.calls.at(-1)?.arguments[0], {
    scopeType: "LOCATION", scopeId: "fixture", domain: "location.automation", actorUserId: "admin", expectedVersion: 4, payload: changedBudget,
  });
});
