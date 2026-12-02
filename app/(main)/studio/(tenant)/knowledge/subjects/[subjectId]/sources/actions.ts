"use server";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { StudioCommandError } from "@/lib/studio/command-error";
import type { KnowledgeWatchSource } from "@/lib/studio/knowledge-base";
import type { KnowledgeAuthority } from "@/lib/studio/knowledge-base-policy";
import { LOCAL_PROJECT } from "@/lib/studio/knowledge-conversations-policy";
import { quickTestKnowledgeFeatureCard } from "@/lib/studio/knowledge-feature-cards";
import { readWatchCadence } from "@/lib/studio/knowledge-watches-policy";
import {
  changeKnowledgeCheckout, createKnowledgeWatch, deleteKnowledgeWatch, runKnowledgeWatchNow, setKnowledgeWatchEnabled, updateKnowledgeWatch,
} from "@/lib/studio/knowledge-watches";

export type SourceActionState = { error?: string; success?: string; requestId?: string; watchId?: string };

export async function saveSourceAction(
  locationId: string, subjectId: string, watchId: string | null, _state: SourceActionState, form: FormData,
): Promise<SourceActionState> {
  const requestId = String(form.get("requestId") || "");
  try {
    if (String(form.get("sourceType")) === LOCAL_PROJECT) return await saveLocalProject(locationId, subjectId, requestId, form);
    const sourceType = String(form.get("sourceType")) as KnowledgeWatchSource;
    const backfillDays = form.get("backfillDays");
    const backfill = form.get("backfill");
    const target = sourceType === "repository_docs" ? {
      repoPath: String(form.get("target") || ""),
      includeGlobs: String(form.get("globs") || "").split(/\r?\n/).map(line => line.trim()).filter(Boolean),
    } : sourceType === "agent_conversations" ? {
      repoPath: String(form.get("target") || ""),
      agents: form.getAll("agents"),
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
    revalidatePath(`/studio/knowledge/subjects/${subjectId}/sources`);
    return { success: watchId ? "Source updated." : "Source added.", requestId, watchId: savedId ?? undefined };
  } catch (error) {
    return { error: error instanceof StudioCommandError ? error.message : "The source couldn’t be saved. Try again.", requestId };
  }
}

/** A second deterministic request id, so retrying the same form never creates a part twice. */
const partRequestId = (requestId: string, part: string) => {
  const hex = createHash("sha256").update(`${requestId}:${part}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
};

/** "Local project" saves the two underlying watches: Code and commits, and AI coding chats. */
async function saveLocalProject(locationId: string, subjectId: string, requestId: string, form: FormData): Promise<SourceActionState> {
  const code = form.get("includeCode") === "on";
  const chats = form.get("includeChats") === "on";
  if (!code && !chats) throw new StudioCommandError("Choose Code and commits, AI coding chats, or both.");
  const repoPath = String(form.get("target") || "");
  let cadenceHours;
  try { cadenceHours = readWatchCadence(Number(form.get("cadence"))); }
  catch (error) { throw new StudioCommandError((error as Error).message); }
  const shared = { subjectId, cadenceHours, authority: "internal" as KnowledgeAuthority, trustAutoApply: form.get("trust") === "auto" };
  const backfill = form.get("backfill");
  const backfillDays = form.get("backfillDays");
  const saved: string[] = [];
  try {
    if (code) saved.push((await createKnowledgeWatch(locationId, { ...shared, requestId: partRequestId(requestId, "code"), sourceType: "code_changes", target: {
      repoPath, ref: String(form.get("ref") || "").trim(),
      backfill: backfill === "all" ? backfill : Number(backfill === "custom" ? form.get("commitLimit") : backfill),
    } })).id);
    if (chats) saved.push((await createKnowledgeWatch(locationId, { ...shared, requestId: partRequestId(requestId, "chats"), sourceType: "agent_conversations", target: {
      repoPath, agents: form.getAll("agents"), backfillDays: backfillDays === "all" ? backfillDays : Number(backfillDays),
    } })).id);
  } catch (error) {
    if (saved.length) revalidatePath(`/studio/knowledge/subjects/${subjectId}/sources`);
    const message = error instanceof StudioCommandError ? error.message : "The source couldn’t be saved. Try again.";
    return { error: saved.length ? `${message} Code and commits was added; save again to add AI coding chats.` : message, requestId };
  }
  revalidatePath(`/studio/knowledge/subjects/${subjectId}`);
  revalidatePath(`/studio/knowledge/subjects/${subjectId}/sources`);
  return { success: "Local project added.", requestId, watchId: saved[0] };
}

export async function changeSourceAction(
  locationId: string, subjectId: string, watchId: string, action: "enable" | "pause" | "run" | "delete" | "approval" | "quick_test",
  _state: SourceActionState, form: FormData,
): Promise<SourceActionState> {
  const requestId = String(form.get("requestId") || "");
  const input = { subjectId, watchId, requestId };
  try {
    if (action === "enable" || action === "pause") await setKnowledgeWatchEnabled(locationId, { ...input, enabled: action === "enable" });
    if (action === "approval") {
      const mode = form.get("approval");
      if (mode !== "auto" && mode !== "ask") throw new StudioCommandError("Choose an approval mode.");
      await updateKnowledgeWatch(locationId, { ...input, trustAutoApply: mode === "auto" });
    }
    if (action === "run") await runKnowledgeWatchNow(locationId, input);
    if (action === "quick_test") await quickTestKnowledgeFeatureCard(locationId, subjectId, watchId, requestId);
    if (action === "delete") await deleteKnowledgeWatch(locationId, input);
    revalidatePath(`/studio/knowledge/subjects/${subjectId}`);
    revalidatePath(`/studio/knowledge/subjects/${subjectId}/sources`);
    return { success: action === "quick_test" ? "Quick test queued for the most recently changed product area." : action === "run" ? "Check queued." : action === "pause" ? "Source paused." : "Source updated.", requestId };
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
