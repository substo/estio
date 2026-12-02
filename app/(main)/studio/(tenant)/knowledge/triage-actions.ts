"use server";

import { revalidatePath } from "next/cache";
import { StudioCommandError } from "@/lib/studio/command-error";
import { clearUpdateAgentTriage, getTriageStatus, interpretTriageDescription, newRule, runAgentTriage, runUpdatesTriage, saveTriagePreferences, type TriageRunResult } from "@/lib/studio/knowledge-triage";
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

export type AutoTriageResult = TriageRunResult | { error: string };

/** Runs on its own when preferences exist: the paired Mac or hosted Location ChatGPT only, never a paid API key. */
export async function autoTriageAction(locationId: string, outlineId: string | null, subjectId: string | null): Promise<AutoTriageResult> {
  try {
    const result = outlineId ? await runAgentTriage(locationId, outlineId, subjectId, true) : await runUpdatesTriage(locationId, true);
    if (result.saved) revalidatePath("/studio/knowledge", "layout");
    return result;
  } catch (error) {
    return { error: error instanceof StudioCommandError ? error.message : "Sorting could not run. Try again from Review preferences." };
  }
}

export async function triageStatusAction(locationId: string, outlineId: string | null) {
  try { return await getTriageStatus(locationId, outlineId); } catch { return { pending: false }; }
}

export async function sortUpdatesAction(locationId: string): Promise<AutoTriageResult> {
  try {
    const result = await runUpdatesTriage(locationId, false);
    if (result.saved) revalidatePath("/studio/knowledge", "layout");
    return result;
  } catch (error) {
    return { error: error instanceof StudioCommandError ? error.message : "Sorting could not run. Try again." };
  }
}

export async function clearUpdateTriageAction(locationId: string, updateIds: string[]): Promise<{ ok: boolean; error?: string }> {
  try {
    await clearUpdateAgentTriage(locationId, updateIds);
    revalidatePath("/studio/knowledge", "layout");
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof StudioCommandError ? error.message : "The agent decision could not be removed." };
  }
}
