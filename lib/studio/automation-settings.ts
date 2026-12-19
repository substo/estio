import "server-only";
import { SETTINGS_DOMAINS } from "@/lib/settings/constants";
import { settingsService } from "@/lib/settings/service";
import { automationSettingsSchema, storedAutomationSettingsSchema, defaultAutomationSettings, type AutomationConfig, type AutomationSettings } from "./automation-policy";

const settingsKey = (locationId: string) => ({
  scopeType: "LOCATION" as const, scopeId: locationId, domain: SETTINGS_DOMAINS.LOCATION_AUTOMATION,
});

export async function readAutomationConfig(locationId: string): Promise<AutomationConfig> {
  const document = await settingsService.getDocument<unknown>(settingsKey(locationId));
  return document
    ? { version: document.version, value: storedAutomationSettingsSchema.parse(document.payload) }
    : { version: 0, value: defaultAutomationSettings };
}

export async function saveAutomationConfig(locationId: string, actorUserId: string, version: number, value: AutomationSettings) {
  let payload = automationSettingsSchema.parse(value);
  // Keep the older combined cap when the admin saves changes to other controls.
  if (version > 0 && payload.youtube && payload.youtube.legacySharedMediaPerHour === undefined) {
    const previous = await readAutomationConfig(locationId);
    const old = previous.value.youtube;
    if (previous.version === version && old?.legacySharedMediaPerHour !== undefined &&
      old.backgroundPerHour === payload.youtube.backgroundPerHour && old.mediaPerHour === payload.youtube.mediaPerHour) {
      payload = { ...payload, youtube: { ...payload.youtube, legacySharedMediaPerHour: old.legacySharedMediaPerHour } };
    }
  }
  await settingsService.upsertDocument({ ...settingsKey(locationId), actorUserId, expectedVersion: version, payload });
}
