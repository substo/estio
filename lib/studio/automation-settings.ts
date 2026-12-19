import "server-only";
import { SETTINGS_DOMAINS } from "@/lib/settings/constants";
import { settingsService } from "@/lib/settings/service";
import { automationSettingsSchema, defaultAutomationSettings, type AutomationConfig, type AutomationSettings } from "./automation-policy";

const settingsKey = (locationId: string) => ({
  scopeType: "LOCATION" as const, scopeId: locationId, domain: SETTINGS_DOMAINS.LOCATION_AUTOMATION,
});

export async function readAutomationConfig(locationId: string): Promise<AutomationConfig> {
  const document = await settingsService.getDocument<unknown>(settingsKey(locationId));
  return document
    ? { version: document.version, value: automationSettingsSchema.parse(document.payload) }
    : { version: 0, value: defaultAutomationSettings };
}

export async function saveAutomationConfig(locationId: string, actorUserId: string, version: number, value: AutomationSettings) {
  await settingsService.upsertDocument({ ...settingsKey(locationId), actorUserId, expectedVersion: version, payload: value });
}
