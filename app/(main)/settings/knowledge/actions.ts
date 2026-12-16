"use server";

import { auth } from "@clerk/nextjs/server";
import { canManageStudioAi } from "@/lib/studio/ai-settings-policy";
import type { TriageRule } from "@/lib/studio/knowledge-triage-policy";
import { savePreferencesAction, type TriagePreferenceResult } from "../../studio/(tenant)/knowledge/triage-actions";
import { requireSettingsContext } from "../_components/context";

export async function saveLocationReviewPreferences(locationId: string, requestId: string, rules: TriageRule[]): Promise<TriagePreferenceResult> {
  const [{ access, tenantHost }, { actor }] = await Promise.all([requireSettingsContext(), auth()]);
  if (tenantHost || !access || access.locationId !== locationId || actor || !canManageStudioAi(access)) {
    return { ok: false, error: "Sign in as an admin for the selected location to change its review preferences." };
  }
  return savePreferencesAction(locationId, null, requestId, rules);
}
