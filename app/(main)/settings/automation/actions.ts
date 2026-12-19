"use server";

import { auth } from "@clerk/nextjs/server";
import { revalidatePath } from "next/cache";
import { resolveActiveLocation } from "@/lib/auth/active-location";
import { assertCrmActionAllowed } from "@/lib/auth/crm-action-guard";
import { SettingsVersionConflictError } from "@/lib/settings/errors";
import { automationHref, canEditAutomation, platformPacingSchema } from "@/lib/studio/automation-policy";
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
  if (!Number.isSafeInteger(version) || (intent !== "reset" && intent !== "save")) {
    return { error: "Reload this page and try again." };
  }
  const settings = intent === "reset" ? { success: true as const, data: null } : platformPacingSchema.safeParse({
    commentsPerHour: integer("commentsPerHour"), mediaPerHour: integer("mediaPerHour"), spacingSeconds: integer("spacingSeconds"),
  });
  if (!settings.success) return { error: "Enter whole numbers within the ranges shown." };
  try {
    await saveAutomationConfig(access.locationId, active.user.id, version, { youtube: settings.data });
  } catch (error) {
    if (error instanceof SettingsVersionConflictError) return { error: "Someone changed these settings. Reload this page and try again." };
    return { error: "Could not save the automation settings. Try again." };
  }
  revalidatePath(automationHref);
  return { message: "Saved. The new limits apply when each Mac next checks in." };
}
