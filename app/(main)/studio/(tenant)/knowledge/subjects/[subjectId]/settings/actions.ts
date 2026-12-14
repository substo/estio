"use server";

import { revalidatePath } from "next/cache";
import { setSubjectLearningMode } from "@/lib/studio/knowledge-learning-mode";
import { changeKnowledgeSource, previewKnowledgeSource } from "@/lib/studio/knowledge-subject-sources";
import { sourceActionLabels, type KnowledgeSourceAction, type KnowledgeSourceTarget, type SourceRetentionChoices } from "@/lib/studio/knowledge-source-lifecycle-policy";
import type { LearningModeState } from "./learning-mode";
import { StudioCommandError } from "@/lib/studio/command-error";
import type { KnowledgeWatchSource } from "@/lib/studio/knowledge-base";
import type { KnowledgeAuthority } from "@/lib/studio/knowledge-base-policy";
import { LOCAL_PROJECT } from "@/lib/studio/knowledge-conversations-policy";
import { readWatchCadence } from "@/lib/studio/knowledge-watches-policy";
import {
  changeKnowledgeCheckout, createKnowledgeWatch, quickTestKnowledgeWatch, runKnowledgeWatchNow, updateKnowledgeWatch,
} from "@/lib/studio/knowledge-watches";

export type SourceActionState = { error?: string; success?: string; requestId?: string; watchId?: string };

export async function saveSourceAction(
  locationId: string, subjectId: string, watchId: string | null, _state: SourceActionState, form: FormData,
): Promise<SourceActionState> {
  const requestId = String(form.get("requestId") || "");
  try {
    const selected = String(form.get("sourceType"));
    const sourceType = (selected === LOCAL_PROJECT ? "agent_conversations" : selected) as KnowledgeWatchSource;
    const backfillDays = form.get("backfillDays");
    const backfill = form.get("backfill");
    const target = sourceType === "repository_docs" ? {
      repoPath: String(form.get("target") || ""),
      includeGlobs: String(form.get("globs") || "").split(/\r?\n/).map(line => line.trim()).filter(Boolean),
    } : sourceType === "agent_conversations" ? {
      repoPath: String(form.get("target") || ""),
      agents: form.getAll("agents"),
      branch: String(form.get("branch") || "").trim(),
      includeCommits: form.get("includeCommits") === "on",
      backfillDays: backfillDays === "all" ? backfillDays : Number(backfillDays),
    } : sourceType === "code_changes" ? {
      repoPath: String(form.get("target") || ""),
      ref: String(form.get("ref") || "").trim(),
      backfill: backfill === "all" ? backfill : Number(backfill === "custom" ? form.get("commitLimit") : backfill),
    } : { url: String(form.get("target") || ""), includePathPrefix: String(form.get("pathPrefix") || "") };
    let cadenceHours;
    try { cadenceHours = readWatchCadence(Number(form.get("cadence"))); }
    catch (error) { throw new StudioCommandError((error as Error).message); }
    const trust = form.get("trust");
    const input = {
      subjectId, requestId, sourceType, target, cadenceHours,
      authority: (form.get("authority") || undefined) as KnowledgeAuthority | undefined,
      trustAutoApply: trust === "auto",
    };
    let savedId = watchId;
    if (watchId) await updateKnowledgeWatch(locationId, { ...input, watchId });
    else savedId = (await createKnowledgeWatch(locationId, input)).id;
    revalidatePath(`/studio/knowledge/subjects/${subjectId}`);
    revalidatePath(`/studio/knowledge/subjects/${subjectId}/settings`);
    return { success: watchId ? "Source updated." : "Source added.", requestId, watchId: savedId ?? undefined };
  } catch (error) {
    return { error: error instanceof StudioCommandError ? error.message : "The source couldn’t be saved. Try again.", requestId };
  }
}

export async function changeSourceAction(
  locationId: string, subjectId: string, watchId: string, action: "run" | "approval" | "quick_test",
  _state: SourceActionState, form: FormData,
): Promise<SourceActionState> {
  const requestId = String(form.get("requestId") || "");
  const input = { subjectId, watchId, requestId };
  try {
    if (action === "approval") {
      const mode = form.get("approval");
      if (mode !== "auto" && mode !== "ask") throw new StudioCommandError("Choose an approval mode.");
      await updateKnowledgeWatch(locationId, { ...input, trustAutoApply: mode === "auto" });
    }
    if (action === "run") await runKnowledgeWatchNow(locationId, input);
    if (action === "quick_test") await quickTestKnowledgeWatch(locationId, input);
    revalidatePath(`/studio/knowledge/subjects/${subjectId}`);
    revalidatePath(`/studio/knowledge/subjects/${subjectId}/settings`);
    return { success: action === "quick_test" ? "Quick test queued. Its proposals will appear in Updates." : action === "run" ? "Check queued." : "Source updated.", requestId };
  } catch (error) {
    return { error: error instanceof StudioCommandError ? error.message : "The source couldn’t be updated. Try again.", requestId };
  }
}

export async function changeCheckoutAction(locationId: string, change: { allow: string } | { remove: string }): Promise<{ error?: string; success?: string }> {
  try {
    if (typeof ("allow" in change ? change.allow : change.remove) !== "string") throw new StudioCommandError("Choose a project.");
    await changeKnowledgeCheckout(locationId, change);
    revalidatePath("/studio/knowledge", "layout");
    return { success: "allow" in change ? "Sent to your Mac. It appears here within a minute." : "Removed from your Mac’s allowed projects." };
  } catch (error) {
    return { error: error instanceof StudioCommandError ? error.message : "The change could not be sent to your Mac. Try again." };
  }
}

/** Plain-words AI route for curating this source: the Research family of the Location's AI order. */
export async function describeCurationRouteAction(locationId: string) {
  const { describeKnowledgeAnalysisRoute } = await import("@/lib/studio/knowledge-analysis-route");
  return describeKnowledgeAnalysisRoute(locationId);
}


export async function saveSubjectLearningModeAction(
  locationId: string, subjectId: string, sourceId: string | undefined, previous: LearningModeState, form: FormData,
): Promise<LearningModeState> {
  try {
    const mode = await setSubjectLearningMode(locationId, subjectId, form.get("learningMode"), sourceId);
    revalidatePath(`/studio/knowledge/subjects/${subjectId}/settings`);
    return { mode, saved: true };
  } catch (error) {
    return { mode: previous.mode, error: error instanceof StudioCommandError
      ? error.message : "The learning mode could not be saved. Try again." };
  }
}

export async function previewSourceLifecycleAction(locationId: string, subjectId: string, sourceId: string, target: KnowledgeSourceTarget) {
  if (target !== "watch" && target !== "paste") return { error: "Invalid source." };
  try {
    const impact = await previewKnowledgeSource(locationId, subjectId, sourceId, target);
    return impact ? { impact } : { error: "This source is unavailable." };
  } catch {
    return { error: "Studio could not check this source. Check your access and try again." };
  }
}

export async function applySourceLifecycleAction(locationId: string, subjectId: string, sourceId: string,
  action: KnowledgeSourceAction, stamp: string, requestId: string, choices: SourceRetentionChoices, target: KnowledgeSourceTarget) {
  if ((target !== "watch" && target !== "paste") || !Object.hasOwn(sourceActionLabels, action)) return { error: "Invalid source action." };
  try {
    const result = await changeKnowledgeSource(locationId, subjectId, sourceId, action, stamp, requestId, choices, target);
    if (result.outcome === "stale") return { error: "The impact changed. Review it and confirm again.", impact: result.impact };
    if (result.outcome !== "ok") return { error: "This source is unavailable." };
    revalidatePath("/studio", "layout");
    return { success: true };
  } catch (error) {
    return { error: error instanceof StudioCommandError ? error.message : "Studio could not change this source. Check its current state and try again." };
  }
}
