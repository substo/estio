"use server";

import { auth } from "@clerk/nextjs/server";
import { revalidatePath } from "next/cache";
import { resolveActiveLocation } from "@/lib/auth/active-location";
import { assertCrmActionAllowed } from "@/lib/auth/crm-action-guard";
import { SettingsVersionConflictError } from "@/lib/settings/errors";
import { automationHref, automationSettingsSchema, canEditAutomation, defaultAutomationSettings, storedAutomationSettingsSchema } from "@/lib/studio/automation-policy";
import { saveAutomationConfig } from "@/lib/studio/automation-settings";
import { requireSettingsContext } from "../_components/context";

export type AutomationFormState = { error?: string; message?: string };

export async function saveAutomationAction(_previous: AutomationFormState, data: FormData): Promise<AutomationFormState> {
  await assertCrmActionAllowed("settings/automation/actions.ts", "saveAutomationAction");
  const [{ access, tenantHost }, { actor }, active] = await Promise.all([requireSettingsContext(), auth(), resolveActiveLocation()]);
  if (!access || !active.user || active.location?.id !== access.locationId || !canEditAutomation(access.role, tenantHost, Boolean(actor))) {
    return { error: "Sign in as an admin for the selected Location to change automation settings." };
  }
  if (data.get("locationId") !== access.locationId) return { error: "The active Location changed. Reload this page and try again." };
  const integer = (field: string) => {
    const value = data.get(field);
    return typeof value === "string" && /^\d{1,10}$/.test(value) ? Number(value) : NaN;
  };
  const version = integer("version");
  const intent = data.get("intent");
  const schemaVersion = data.get("schemaVersion");
  if (!Number.isSafeInteger(version) || (intent !== "reset" && intent !== "save")
    || (schemaVersion !== null && schemaVersion !== "2")) {
    return { error: "Reload this page and try again." };
  }
  const readPacing = (scope: "defaults" | "youtube") => ({
    commentsPerHour: data.get(`${scope}.commentsPerHour`) === "" ? null : integer(`${scope}.commentsPerHour`),
    backgroundPerHour: integer(`${scope}.backgroundPerHour`),
    mediaPerHour: integer(`${scope}.mediaPerHour`),
    minIntervalSeconds: integer(`${scope}.minIntervalSeconds`),
    maxIntervalSeconds: integer(`${scope}.maxIntervalSeconds`),
  });
  const settings = intent === "reset" ? { success: true as const, data: defaultAutomationSettings }
    : schemaVersion === "2" ? automationSettingsSchema.safeParse({
      schemaVersion: 2, defaults: readPacing("defaults"),
      youtube: data.get("youtubeOverride") === "on" ? readPacing("youtube") : null,
    }) : storedAutomationSettingsSchema.safeParse({
      youtube: { commentsPerHour: integer("commentsPerHour"), mediaPerHour: integer("mediaPerHour"), spacingSeconds: integer("spacingSeconds") },
    });
  if (!settings.success) return { error: "Use whole numbers within the ranges shown. Set the maximum interval at or above the minimum." };
  try {
    await saveAutomationConfig(access.locationId, active.user.id, version, settings.data);
  } catch (error) {
    if (error instanceof SettingsVersionConflictError) return { error: "Someone changed these settings. Reload this page and try again." };
    return { error: "Could not save the automation settings. Try again." };
  }
  revalidatePath(automationHref);
  return { message: "Saved. The new limits apply when each Mac next checks in." };
}
