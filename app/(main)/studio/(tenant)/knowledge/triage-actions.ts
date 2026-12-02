"use server";

import { revalidatePath } from "next/cache";
import { StudioCommandError } from "@/lib/studio/command-error";
import { interpretTriageDescription, newRule, saveTriagePreferences } from "@/lib/studio/knowledge-triage";
import { triageRulesInput, type TriageRule } from "@/lib/studio/knowledge-triage-policy";

export type TriagePreferenceResult = { ok: true; rules: TriageRule[] } | { ok: false; error: string };

/** Replace the rule list for a subject, or for the whole Location when `subjectId` is null. An empty list removes the preferences. */
export async function savePreferencesAction(locationId: string, subjectId: string | null, requestId: string, rules: TriageRule[]): Promise<TriagePreferenceResult> {
  try {
    const parsed = triageRulesInput.safeParse(rules);
    if (!parsed.success) throw new StudioCommandError("Use up to 20 short preferences.");
    await saveTriagePreferences(locationId, requestId, subjectId, parsed.data);
    revalidatePath("/studio/knowledge", "layout");
    return { ok: true, rules: parsed.data };
  } catch (error) {
    return { ok: false, error: error instanceof StudioCommandError ? error.message : "The preferences could not be saved. Try again." };
  }
}

/** The agent reads what the owner finds relevant or not and saves it as separate, editable preferences. */
export async function describePreferencesAction(locationId: string, subjectId: string | null, requestId: string, current: TriageRule[], description: string): Promise<TriagePreferenceResult> {
  try {
    const added = await interpretTriageDescription(locationId, description);
    const merged = [...current, ...added.filter(text => !current.some(rule => rule.text.toLowerCase() === text.toLowerCase())).map(newRule)].slice(0, 20);
    return await savePreferencesAction(locationId, subjectId, requestId, merged);
  } catch (error) {
    return { ok: false, error: error instanceof StudioCommandError ? error.message : "The preferences could not be saved. Try again." };
  }
}
