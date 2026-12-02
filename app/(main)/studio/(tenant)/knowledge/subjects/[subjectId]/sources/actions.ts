"use server";

import { revalidatePath } from "next/cache";
import { StudioCommandError } from "@/lib/studio/command-error";
import type { KnowledgeWatchSource } from "@/lib/studio/knowledge-base";
import type { KnowledgeAuthority } from "@/lib/studio/knowledge-base-policy";
import { readWatchCadence } from "@/lib/studio/knowledge-watches-policy";
import {
  changeKnowledgeCheckout, createKnowledgeWatch, deleteKnowledgeWatch, quickTestKnowledgeWatch, runKnowledgeWatchNow, setKnowledgeWatchEnabled, updateKnowledgeWatch,
} from "@/lib/studio/knowledge-watches";

export type SourceActionState = { error?: string; success?: string; requestId?: string; watchId?: string };

export async function saveSourceAction(
  locationId: string, subjectId: string, watchId: string | null, _state: SourceActionState, form: FormData,
): Promise<SourceActionState> {
  const requestId = String(form.get("requestId") || "");
  try {
    const sourceType = String(form.get("sourceType")) as KnowledgeWatchSource;
    const target = sourceType === "repository_docs" ? {
      repoPath: String(form.get("target") || ""),
      includeGlobs: String(form.get("globs") || "").split(/\r?\n/).map(line => line.trim()).filter(Boolean),
    } : sourceType === "agent_conversations" ? {
      repoPath: String(form.get("target") || ""),
      agents: form.getAll("agents"),
      backfillDays: Number(form.get("backfillDays")),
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
    revalidatePath(`/studio/knowledge/subjects/${subjectId}/sources`);
    return { success: watchId ? "Source updated." : "Source added.", requestId, watchId: savedId ?? undefined };
  } catch (error) {
    return { error: error instanceof StudioCommandError ? error.message : "The source couldn’t be saved. Try again.", requestId };
  }
}

export async function changeSourceAction(
  locationId: string, subjectId: string, watchId: string, action: "enable" | "pause" | "run" | "delete" | "auto" | "ask" | "quick_test",
  _state: SourceActionState, form: FormData,
): Promise<SourceActionState> {
  const requestId = String(form.get("requestId") || "");
  const input = { subjectId, watchId, requestId };
  try {
    if (action === "enable" || action === "pause") await setKnowledgeWatchEnabled(locationId, { ...input, enabled: action === "enable" });
    if (action === "auto" || action === "ask") await updateKnowledgeWatch(locationId, { ...input, trustAutoApply: action === "auto" });
    if (action === "run") await runKnowledgeWatchNow(locationId, input);
    if (action === "quick_test") await quickTestKnowledgeWatch(locationId, input);
    if (action === "delete") await deleteKnowledgeWatch(locationId, input);
    revalidatePath(`/studio/knowledge/subjects/${subjectId}`);
    revalidatePath(`/studio/knowledge/subjects/${subjectId}/sources`);
    return { success: action === "quick_test" ? "Quick test started. Proposals appear in Updates in a few minutes." : action === "run" ? "Check queued." : action === "pause" ? "Source paused." : "Source updated.", requestId };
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

/** Quick test for a source identified in the form, used right after saving when the ID is not known to the client at render time. */
export async function quickTestSourceAction(locationId: string, subjectId: string, _state: SourceActionState, form: FormData): Promise<SourceActionState> {
  return changeSourceAction(locationId, subjectId, String(form.get("watchId") || ""), "quick_test", _state, form);
}
