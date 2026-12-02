"use server";

import { revalidatePath } from "next/cache";
import { StudioCommandError } from "@/lib/studio/command-error";
import type { KnowledgeWatchSource } from "@/lib/studio/knowledge-base";
import type { KnowledgeAuthority } from "@/lib/studio/knowledge-base-policy";
import { readWatchCadence } from "@/lib/studio/knowledge-watches-policy";
import {
  createKnowledgeWatch, deleteKnowledgeWatch, runKnowledgeWatchNow, setKnowledgeWatchEnabled, updateKnowledgeWatch,
} from "@/lib/studio/knowledge-watches";

export type SourceActionState = { error?: string; success?: string; requestId?: string };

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
    if (watchId) await updateKnowledgeWatch(locationId, { ...input, watchId });
    else await createKnowledgeWatch(locationId, input);
    revalidatePath(`/studio/knowledge/subjects/${subjectId}`);
    revalidatePath(`/studio/knowledge/subjects/${subjectId}/sources`);
    return { success: watchId ? "Source updated." : "Source added.", requestId };
  } catch (error) {
    return { error: error instanceof StudioCommandError ? error.message : "The source couldn’t be saved. Try again.", requestId };
  }
}

export async function changeSourceAction(
  locationId: string, subjectId: string, watchId: string, action: "enable" | "pause" | "run" | "delete" | "auto" | "ask",
  _state: SourceActionState, form: FormData,
): Promise<SourceActionState> {
  const requestId = String(form.get("requestId") || "");
  const input = { subjectId, watchId, requestId };
  try {
    if (action === "enable" || action === "pause") await setKnowledgeWatchEnabled(locationId, { ...input, enabled: action === "enable" });
    if (action === "auto" || action === "ask") await updateKnowledgeWatch(locationId, { ...input, trustAutoApply: action === "auto" });
    if (action === "run") await runKnowledgeWatchNow(locationId, input);
    if (action === "delete") await deleteKnowledgeWatch(locationId, input);
    revalidatePath(`/studio/knowledge/subjects/${subjectId}`);
    revalidatePath(`/studio/knowledge/subjects/${subjectId}/sources`);
    return { success: action === "run" ? "Check queued." : action === "pause" ? "Source paused." : "Source updated.", requestId };
  } catch (error) {
    return { error: error instanceof StudioCommandError ? error.message : "The source couldn’t be updated. Try again.", requestId };
  }
}
