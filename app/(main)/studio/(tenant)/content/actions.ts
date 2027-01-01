"use server";

import { scriptEditorHref } from "@/lib/studio/script-navigation";
import { requestUploadTranscript } from "@/lib/studio/upload-transcripts";
import { changeStoryboardDirection } from "@/lib/studio/storyboard-edit";
import { saveScriptBrief } from "@/lib/studio/script-brief-edit";
import { StudioDbError } from "@/lib/studio/db";
import { requestStoryboard } from "@/lib/studio/storyboard";
import { approveClipSuggestion } from "@/lib/studio/clip-suggestions-server";
import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getStudioAccess } from "@/lib/studio/access";
import { readContentDraft } from "@/lib/studio/content-policy";
import { createStudioSourceIdea, getStudioContentRecord, saveStudioContentRecord } from "@/lib/studio/content";
import { regenerateBlockAudio, type RegenerateResult } from "@/lib/studio/script-audio";
import { StudioRestError } from "@/lib/studio/rest";
import { StudioCommandError } from "@/lib/studio/command-error";
import { requestVideoEdit, requestOpenEditor, stopVideoWork } from "@/lib/studio/video-loop";
import { discardUnfinishedUploads } from "@/lib/studio/uploads";
import { requestVideoAssembly } from "@/lib/studio/video-assembly";
import { readVideoAssemblyOptions } from "@/lib/studio/video-assembly-policy";
import { readMotionChoiceFromForm } from "@/lib/studio/video-assembly/motion-style";
import { getModelPrefs, setModelPrefs, setMotionChoice } from "@/lib/studio/voices/sources-store";
import { canPickModel, JOB_TYPES, readModelPrefsFromForm, videoModelChoices } from "@/lib/studio/video-assembly/model-prefs";
import { getAiConnections } from "@/lib/ai/connections";
import { Prisma } from "@prisma/client";
import { studioDb } from "@/lib/studio/studio-db";
import { readScriptTemplateSelection } from "@/lib/studio/script-template-policy";
import { studioJobAction } from "@/lib/studio/jobs";

export async function saveContentAction(
  locationId: string, recordId: string, version: number,
  _previous: { error?: string }, form: FormData,
): Promise<{ error?: string }> {
  if (!await getStudioAccess(locationId)) notFound();
  let draft;
  let templateVersionId;
  try { draft = readContentDraft(form); templateVersionId = readScriptTemplateSelection(form); }
  catch (error) { return { error: error instanceof Error ? error.message : "Check the content fields." }; }
  try { await saveStudioContentRecord(locationId, recordId, draft, version, templateVersionId); }
  catch (error) {
    if (error instanceof StudioRestError && error.code === "40001") return { error: "This piece changed in another tab. Keep your draft, reload the latest piece, and review its changes before saving." };
    if (error instanceof StudioRestError && error.code === "23505") return { error: "This piece already exists. Reload its latest version." };
    if (error instanceof StudioCommandError) return { error: error.message };
    if (templateVersionId !== undefined && error instanceof StudioRestError && error.code === "22023") return { error: "Choose an approved template in this Location for active content, or continue without a template." };
    console.error("[studio-content] Save failed", error instanceof StudioRestError ? { status: error.status, code: error.code } : { type: "unavailable" });
    return { error: "Studio could not save this piece. Your draft is still here; try again." };
  }
  if (version === 0) await recordCreatedPiece(locationId);
  revalidatePath(`/studio/content`);
  redirect(`/studio/content/${recordId}`);
}

async function recordCreatedPiece(locationId: string) {
  try {
    const { savedResult } = await import("@/lib/access/visit");
    await savedResult(locationId);
  } catch {
    console.warn("[Access] Could not record first result");
  }
}

export async function createSourceIdeaAction(locationId: string, sourceId: string, ideaId: string, draftReviewId: string | undefined,
  _previous: { error?: string }, form: FormData): Promise<{ error?: string }> {
  try {
    await createStudioSourceIdea(locationId, sourceId, ideaId, String(form.get("title") || ""), String(form.get("summary") || ""), draftReviewId);
  } catch {
    return { error: "Could not create this idea with its source. Your draft is still here. Check that the source is active and use your own account, then retry." };
  }
  await recordCreatedPiece(locationId);
  revalidatePath("/studio/content");
  revalidatePath(`/studio/library/${sourceId}`);
  redirect(scriptEditorHref(ideaId));
}

export async function askVideoEditAction(locationId: string, recordId: string, _previous: { error?: string; notice?: string }, form: FormData): Promise<{ error?: string; notice?: string }> {
  if (!await getStudioAccess(locationId)) notFound();
  try {
    const result = await requestVideoEdit(locationId, recordId, String(form.get("instruction") ?? ""));
    if (!result.ok) return { error: result.message };
    revalidatePath(`/studio/content/${recordId}`);
    return { notice: "Sent to your Mac." };
  } catch (error) {
    if (error instanceof StudioCommandError) return { error: error.message };
    return { error: "Studio could not send this to your Mac. Try again." };
  }
}
export async function stopVideoAction(locationId: string, recordId: string, _previous: { error?: string; notice?: string }): Promise<{ error?: string; notice?: string }> {
  if (!await getStudioAccess(locationId)) notFound();
  try {
    const result = await stopVideoWork(locationId, recordId);
    if (!result.ok) return { error: result.message };
    revalidatePath(`/studio/content/${recordId}`);
    return { notice: result.stopped ? "Stopping. Your Mac stops within a minute; edits already saved stay in the project history." : "Nothing was running." };
  } catch (error) {
    if (error instanceof StudioCommandError) return { error: error.message };
    return { error: "Studio could not stop this. Try again." };
  }
}
export async function retryVideoJobAction(locationId: string, recordId: string, jobId: string, _previous: { error?: string; notice?: string }): Promise<{ error?: string; notice?: string }> {
  if (!await getStudioAccess(locationId)) notFound();
  try {
    await studioJobAction(locationId, jobId, "retry");
    revalidatePath(`/studio/content/${recordId}`);
    return { notice: "Sent back to your Mac." };
  } catch (error) {
    if (error instanceof StudioCommandError) return { error: error.message };
    return { error: "Studio could not retry this job. Check that the paired Mac is active, then try again." };
  }
}
export async function openEditorAction(locationId: string, recordId: string, _previous: { error?: string; notice?: string }): Promise<{ error?: string; notice?: string }> {
  if (!await getStudioAccess(locationId)) notFound();
  try {
    const result = await requestOpenEditor(locationId, recordId);
    if (!result.ok) return { error: result.message };
    revalidatePath(`/studio/content/${recordId}`);
    return { notice: "Asking your Mac to open the editor." };
  } catch (error) {
    if (error instanceof StudioCommandError) return { error: error.message };
    return { error: "Studio could not send this to your Mac. Try again." };
  }
}
/** Read existing reports only. A text-only pairing cannot assemble video. */
export async function getVideoModelChoicesAction(locationId: string) {
  const access = await getStudioAccess(locationId);
  if (!access) notFound();
  const [accounts, eligible] = await Promise.all([
    getAiConnections(access.locationId),
    studioDb.rows<{ id: string }>(Prisma.sql`
      select id from studio.studio_devices
      where location_id = ${access.locationId} and app = ${access.app} and created_by = ${access.userId}
        and revoked_at is null and processing_enabled and 'studio.video_assemble'=any(allowed_kinds)
        and report->'handlers' ? 'studio.video_assemble' and report#>>'{videoAssembly,ready}'='true'`),
  ]);
  const ids = new Set(eligible.map(row => row.id));
  return videoModelChoices((accounts.connections ?? []).filter(c => c.deviceId && ids.has(c.deviceId)), access.userId);
}

export async function makeVideoAction(locationId: string, recordId: string, _previous: { error?: string; notice?: string }, form: FormData): Promise<{ error?: string; notice?: string }> {
  if (!await getStudioAccess(locationId)) notFound();
  try {
    const selected = JOB_TYPES.filter(type => form.has("model_" + type) && form.get("model_" + type) !== "default");
    if (selected.length) {
      const current = await getVideoModelChoicesAction(locationId);
      if (selected.some(type => !canPickModel(type, String(form.get("model_" + type)), current)))
        return { error: "A model is no longer available. Open Options and choose a current model or the Mac default." };
    }
    // The Mac reads preferences at claim time. Never start under an older choice after a refused save.
    const next = readModelPrefsFromForm(form);
    const saved = await getModelPrefs(locationId);
    if (JSON.stringify(saved) !== JSON.stringify(next) && !await setModelPrefs(locationId, next).catch(() => null))
      return { error: "Could not save your model choices. Ask a workspace admin to review them." };
    await setMotionChoice(locationId, readMotionChoiceFromForm(form)).catch(() => null);
    const result = await requestVideoAssembly(locationId, recordId, readVideoAssemblyOptions(form));
    if (!result.ok) return { error: result.message };
    revalidatePath(`/studio/content/${recordId}`);
    return { notice: result.reused ? "A video is already being made for this piece." : result.narrating ? "Preparing the narration. This page shows the progress, and the Mac starts when it is ready." : "Sent to your Mac." };
  } catch (error) {
    if (error instanceof StudioCommandError) return { error: error.message };
    return { error: "Studio could not send this to your Mac. Try again." };
  }
}

/** Ask the signed-in user's own Mac to draw one picture per beat of the saved script. Nothing is paid for: the Mac draws with the creator's ChatGPT login. */
export async function drawStoryboardAction(locationId: string, recordId: string, version: number, portrait: boolean, only?: number[]): Promise<{ error?: string; notice?: string }> {
  if (!await getStudioAccess(locationId)) notFound();
  try {
    const result = await requestStoryboard(locationId, recordId, version, portrait, Array.isArray(only) ? only.filter(n => Number.isInteger(n) && n >= 1 && n <= 40) : undefined);
    revalidatePath(`/studio/content/${recordId}`);
    return { notice: result.reused ? "The storyboard is already being drawn." : "Sent to your Mac. The pictures appear here as they finish." };
  } catch (error) {
    if (error instanceof StudioCommandError) return { error: error.message };
    return { error: "Studio could not send this to your Mac. Try again." };
  }
}

/** Save a visual direction through the same version fence as script edits. */
export async function saveStoryboardDirectionAction(locationId: string, recordId: string, version: number, beat: number, text: string) {
  try {
    const current = await getStudioContentRecord(locationId, recordId);
    if (!current || current.record.archived) return { error: "This storyboard is read-only." };
    if (Number(current.record.version) !== version) return { conflict: true as const, error: "The script changed. Reopen the shot to review its latest direction." };
    const shot = changeStoryboardDirection(current.record.payload, beat, text);
    if (!shot) return { error: "This shot could not be matched safely. Review the script before editing it." };
    const draft = { kind: "content" as const, title: current.record.title, payload: { script: shot.script, scriptBlocks: shot.doc } };
    await saveStudioContentRecord(locationId, recordId, draft, version);
    revalidatePath(`/studio/content/${recordId}`);
    return { ok: true as const };
  } catch (error) {
    if ((error instanceof StudioDbError || error instanceof StudioRestError) && error.code === "40001") {
      return { conflict: true as const, error: "The script changed. Reopen the shot to review its latest direction." };
    }
    return { error: "Could not save this shot. Try again." };
  }
}

/** The creator asks their own Mac to transcribe one uploaded video (offline, no paid service), so clips can be suggested from it. */
export async function transcribeUploadAction(locationId: string, recordId: string, uploadId: string): Promise<{ error?: string; notice?: string }> {
  if (!await getStudioAccess(locationId)) notFound();
  try {
    const r = await requestUploadTranscript(locationId, String(uploadId));
    revalidatePath(`/studio/content/${recordId}`);
    return { notice: r.status === "done" ? "That video is already transcribed." : "Your Mac is transcribing it. This takes a few minutes; matching clips appear here when it is done." };
  } catch (error) {
    if (error instanceof StudioCommandError) return { error: error.message };
    return { error: "The transcription could not be started. Try again." };
  }
}

/** The creator approves a suggested clip: it joins the script as a source clip block, and Make video places it. */
export async function approveClipAction(locationId: string, recordId: string, pick: { blockId: string; uploadId: string; start: number; end: number }): Promise<{ error?: string; notice?: string }> {
  if (!await getStudioAccess(locationId)) notFound();
  try {
    await approveClipSuggestion(locationId, recordId, { blockId: String(pick.blockId), uploadId: String(pick.uploadId), start: Number(pick.start), end: Number(pick.end) });
    revalidatePath(`/studio/content/${recordId}`);
    return { notice: "Added to the script as a source clip. Make video will place it." };
  } catch (error) {
    if (error instanceof StudioCommandError) return { error: error.message };
    return { error: "The clip could not be added. Reload the page and try again." };
  }
}

export type AutosaveResult = { ok: true; version: number } | { ok: false; error: string; conflict?: boolean };
/** Shares the script editor's version queue. Never send script fields when only the brief changed. */
export async function autosaveBriefAction(locationId: string, recordId: string, version: number, brief: string): Promise<AutosaveResult> {
  try {
    const saved = await saveScriptBrief(locationId, recordId, version, brief);
    return { ok: true, version: saved.version };
  } catch (error) {
    if (error instanceof StudioCommandError) return { ok: false, conflict: error.status === 409, error: error.message };
    return { ok: false, error: "Could not save your brief. Your changes are still here." };
  }
}

/** Autosave for the block editor: the same version-fenced save as the form (stale versions are refused, never overwritten), without the redirect. Only the blocks and the voice are written. */
export async function autosaveScriptAction(locationId: string, recordId: string, version: number, scriptBlocks: string, voiceId: string): Promise<AutosaveResult> {
  if (!await getStudioAccess(locationId)) notFound();
  try {
    const current = await getStudioContentRecord(locationId, recordId);
    if (!current || current.record.archived) return { ok: false, error: "This piece is unavailable or archived.", conflict: true };
    const form = new FormData(); form.set("title", current.record.title); form.set("scriptBlocks", scriptBlocks); form.set("voiceId", voiceId);
    const draft = readContentDraft(form);
    if ((current.record.payload.script ?? "") !== draft.payload.script) {
      draft.payload.approved = false;
      draft.payload.scriptInReview = false;
      if (current.record.payload.stage === "idea" && draft.payload.script) draft.payload.stage = "script";
      if (current.record.payload.stage === "script" && !draft.payload.script) draft.payload.stage = "idea";
    }
    const saved = await saveStudioContentRecord(locationId, recordId, draft, version);
    return { ok: true, version: Number((saved as { version?: unknown }).version ?? version + 1) };
  } catch (error) {
    if (error instanceof StudioRestError && error.code === "40001") return { ok: false, conflict: true, error: "This piece changed in another tab. Your edits are still here; reload the latest piece and review before saving." };
    if (error instanceof Error && /script|block|voice/i.test(error.message) && !(error instanceof StudioRestError)) return { ok: false, error: error.message };
    console.error("[studio-content] Autosave failed", error instanceof StudioRestError ? { status: error.status, code: error.code } : { type: "unavailable" });
    return { ok: false, error: "Could not save. Your edits are still here; retrying." };
  }
}

export async function regenerateBlockAudioAction(locationId: string, recordId: string, version: number, only: string[] | null): Promise<RegenerateResult> {
  if (!await getStudioAccess(locationId)) notFound();
  if (only && (only.length > 200 || only.some(id => typeof id !== "string" || id.length > 40))) return { ok: false, error: "Choose valid blocks." };
  try { return await regenerateBlockAudio(locationId, recordId, version, only ?? undefined); }
  catch (error) {
    if (error instanceof StudioRestError && error.code === "40001") return { ok: false, error: "The script changed while audio was generating. Reload the piece; generated clips are kept." };
    console.error("[studio-content] Block audio failed", { type: error instanceof Error ? error.constructor.name : "unknown" });
    return { ok: false, error: "Could not generate audio. Try again." };
  }
}

export async function discardUnfinishedUploadsAction(locationId: string, recordId: string, uploadId: string | null): Promise<{ ok: true; discarded: number } | { ok: false; error: string }> {
  if (!await getStudioAccess(locationId)) notFound();
  try {
    const { discarded } = await discardUnfinishedUploads(locationId, recordId, uploadId);
    revalidatePath(`/studio/content/${recordId}`);
    return { ok: true, discarded };
  } catch (error) {
    if (error instanceof StudioCommandError) return { ok: false, error: error.message };
    console.error("[studio-content] Discard failed", { type: error instanceof Error ? error.constructor.name : "unknown" });
    return { ok: false, error: "Could not discard. Try again." };
  }
}
