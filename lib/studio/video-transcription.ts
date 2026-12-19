import "server-only";
import { pickVideoRuns } from "./video-runs";
import { Prisma } from "@prisma/client";
import { createHash } from "node:crypto";
import { getStudioAccess } from "./access";
import { studioDb } from "./studio-db";
import { StudioDbError } from "./db";
import { StudioCommandError } from "./command-error";
import { createStudioR2Store, readStudioR2Config } from "./media-r2";
import { deviceBackgroundWait, deviceOnline, deviceProcessingBlock } from "./devices-policy";
import { canonicalYoutubeVideo, normalizeSegments, timestampedTranscript, type SlideOccurrence } from "./video-transcription-policy";
import { runVideoFrameOperation } from "./video-frames";
import { videoNotQueuedMessages, type VideoNotQueuedReason, type VideoWaiting } from "./video-state-text";
import { readSourceMeta, type SourceMeta } from "./youtube-source-meta";
import { buildImportSteps, type ImportStep } from "./import-steps";
import { getImportKnowledge } from "./import-knowledge";
import { automationPolicyPending, automationPolicyPendingMessage, reportedAutomationHold, videoAutomationBucket, type AutomationHold } from "./automation-policy";

export type VideoOrigin = "paste" | "search" | "suggestion";
const codeReason: Record<string, VideoNotQueuedReason> = { VT001: "no_mac", VT002: "transcription_off", VT003: "tools_missing", VT004: "companion_outdated", VT005: "nothing_to_redo", "42501": "no_authority" };
export type VideoQueueResult =
  | { status: "queued" | "reused" | "skipped" | "skipped_existing"; transcriptionId?: string; jobId?: string }
  | { status: "not_queued"; reason: VideoNotQueuedReason; message: string };

/** Mac transcription for an explicit user action (pasted link, chosen search result, or confirming a suggestion).
 * Never gated, never paid, never another Account's Mac. A missing/not-ready Mac is reported, not thrown, so callers can keep their own result. */
export async function enqueueVideoTranscription(locationId: string, command: { recordId: string; origin: VideoOrigin; requestKey: string }): Promise<VideoQueueResult> {
  const access = await getStudioAccess(locationId);
  if (!access) throw new StudioCommandError("Studio access denied.", 403);
  try {
    const r = await studioDb.call<{ status: string; transcriptionId?: string; jobId?: string; reused?: boolean }>("studio_enqueue_video_transcription", {
      p_location_id: access.locationId, p_actor_app: access.app, p_clerk_user_id: access.userId, p_command: command });
    const status = r.reused && r.status === "queued" ? "reused" : r.status;
    return { status: status as "queued", ...(r.transcriptionId ? { transcriptionId: r.transcriptionId } : {}), ...(r.jobId ? { jobId: r.jobId } : {}) };
  } catch (error) {
    const reason = error instanceof StudioDbError && error.code ? codeReason[error.code] : undefined;
    if (reason) return { status: "not_queued", reason, message: videoNotQueuedMessages[reason] };
    throw error;
  }
}
/** Redo only the slide/frame stage: a new run borrows the saved transcript and never replaces it. Same Mac-only authority as a transcription. */
export async function enqueueVideoSlidesRedo(locationId: string, command: { recordId: string; requestKey: string }): Promise<VideoQueueResult> {
  const access = await getStudioAccess(locationId);
  if (!access) throw new StudioCommandError("Studio access denied.", 403);
  try {
    const r = await studioDb.call<{ status: string; transcriptionId?: string; jobId?: string }>("studio_enqueue_video_pass", {
      p_location_id: access.locationId, p_actor_app: access.app, p_clerk_user_id: access.userId, p_command: { ...command, pass: "slides" } });
    return { status: r.status as "queued", ...(r.transcriptionId ? { transcriptionId: r.transcriptionId } : {}), ...(r.jobId ? { jobId: r.jobId } : {}) };
  } catch (error) {
    const reason = error instanceof StudioDbError && error.code ? codeReason[error.code] : undefined;
    if (reason) return { status: "not_queued", reason, message: videoNotQueuedMessages[reason] };
    throw error;
  }
}
export const videoRequestKey = (prefix: string, ...parts: string[]) => `${prefix}:${createHash("sha256").update(parts.join("\u0000")).digest("hex").slice(0, 40)}`;

/** Find reusable timings first, then any open or failed attempt for this source/video. */
export async function getCitationTranscription(locationId: string, recordId: string, videoId: string) {
  return studioDb.one<{ id: string; status: "ready" | "partial" | "queued" | "running" | "failed" | "cancelled" }>(Prisma.sql`
    select id, status from studio.studio_video_transcriptions
    where location_id=${locationId} and record_id=${recordId}::uuid and video_id=${videoId}
      and status in ('ready','partial','queued','running','failed','cancelled')
    order by case when status in ('ready','partial') then 0 when status in ('queued','running') then 1 else 2 end,
      created_at desc, id desc limit 1`);
}

export async function ensureCitationTranscription(locationId: string, recordId: string, retry: boolean): Promise<VideoQueueResult> {
  const access = await getStudioAccess(locationId);
  if (!access) throw new StudioCommandError("Studio access denied.", 403);
  const source = await studioDb.one<{ source_url: string | null }>(Prisma.sql`
    select source_url from studio.studio_records
    where location_id=${access.locationId} and id=${recordId}::uuid and kind='reference' and not archived`);
  const youtube = canonicalYoutubeVideo(source?.source_url);
  if (!youtube) throw new StudioCommandError("The YouTube source is unavailable.", 404);
  const prior = await getCitationTranscription(access.locationId, recordId, youtube.videoId);
  if (prior?.status === "ready" || prior?.status === "partial") return { status: "skipped_existing" };
  if (prior && (prior.status === "queued" || prior.status === "running" || !retry)) return { status: "reused", transcriptionId: prior.id };
  return enqueueVideoTranscription(access.locationId, {
    recordId, origin: "suggestion", requestKey: videoRequestKey("clip-timing", recordId, youtube.videoId, prior?.id ?? "first"),
  });
}

export interface VideoTranscriptionView {
  id: string; status: "suggested" | "queued" | "running" | "ready" | "partial" | "failed" | "cancelled" | "skipped";
  origin: string; pass?: "full" | "slides"; gated: boolean; relevance: { relevant: boolean; score: number; reason: string; matches: string[]; band: string } | null;
  method: string | null; language: string | null; duration_seconds: number | null; segment_count: number; transcript_chars: number; transcript_applied: boolean;
  visual_status: "pending" | "ready" | "failed" | "skipped"; visual_error: string | null; frame_count: number; error_code: string | null; error_message: string | null;
  created_at: string; updated_at: string; completed_at: string | null; device_id: string | null;
  progress: { phase: string; percent: number | null; detail: string; at: string; since: string; trail?: Array<{ phase: string; from: string; to: string }> } | null;
}
export interface VideoFrameView { occurrences?: SlideOccurrence[] | null; frame_index: number; time_seconds: number; scene_start: number; scene_end: number; ocr_text: string; audio_context: string; selection: string; status: string }
export interface VideoStatus {
  /** What the page headlines: the newest run while it works, otherwise the newest run that saved a result (a later failed re-run never hides it). */
  latest: VideoTranscriptionView | null; history: VideoTranscriptionView[]; frames: VideoFrameView[];
  /** The run whose slides/frames are listed (the most recent ready/partial run that has frames). */
  framesFrom: string | null;
  /** A newer re-run that failed, was cancelled or was skipped, shown only as a small note beside the saved result. */
  lastAttempt: VideoTranscriptionView | null;
  /** Why a queued job is waiting, so the owner sees a clear status instead of silence. */
  waiting: VideoWaiting;
  automationHold: AutomationHold | null;
  processingBlock: string | null;
  /** Plain name of the job the Mac is busy with while this one waits behind it. */
  busyWith: string | null;
  mac: { name: string; online: boolean; lastSeenAt: string | null } | null;
  /** What YouTube reported on the newest run that kept it (details and top comments); null until a Mac run has fetched it. */
  meta: SourceMeta | null;
  /** The exact steps of this import with state, time and tool; `stepsAt` is when they were read, so the page can keep the running clock moving between refreshes. */
  steps: ImportStep[]; stepsAt: number;
  transcriptPreview?: string;
}
const busyLabel: Record<string, string> = { "studio.character_sheet": "drawing a character sheet", "studio.video_assemble": "building a video", "studio.video_edit": "editing a video", "studio.video_transcribe": "another transcription", "studio.library_summary": "summarising a source", "studio.text_run": "running a text task (summary or knowledge extraction)", "studio.source_details": "reading a source's details", "studio.knowledge_agent": "running the Knowledge agent", "studio.knowledge_repository": "reading a code repository", "studio.knowledge_discover": "finding Knowledge sources" };
/** Read model for the Library source page. Scoped by the caller's active Location. */
export async function getVideoStatus(locationId: string, recordId: string): Promise<VideoStatus | null> {
  const access = await getStudioAccess(locationId);
  if (!access || !/^[0-9a-f-]{36}$/i.test(recordId)) return null;
  const history = await studioDb.rows<VideoTranscriptionView>(Prisma.sql`
    select id,status,origin,pass,gated,relevance,method,language,duration_seconds,segment_count,transcript_chars,transcript_applied,visual_status,visual_error,frame_count,error_code,error_message,created_at,updated_at,completed_at,device_id,progress
    from studio.studio_video_transcriptions where location_id=${access.locationId} and record_id=${recordId}::uuid order by created_at desc limit 15`);
  const { latest, lastAttempt, framesFrom } = pickVideoRuns(history);
  if (!latest) return { latest: null, history: [], frames: [], framesFrom: null, lastAttempt: null, waiting: null, automationHold: null, processingBlock: null, busyWith: null, mac: null, meta: null, steps: [], stepsAt: Date.now() };
  const frames = framesFrom ? await studioDb.rows<VideoFrameView>(Prisma.sql`
    select frame_index,time_seconds,scene_start,scene_end,occurrences,ocr_text,audio_context,selection,status from studio.studio_video_frames
    where location_id=${access.locationId} and transcription_id=${framesFrom}::uuid and status='verified' order by time_seconds,frame_index limit 200`) : [];
  let waiting: VideoStatus["waiting"] = null; let mac: VideoStatus["mac"] = null; let busyWith: string | null = null;
  let automationHold: AutomationHold | null = null;
  let processingBlock: string | null = null;
  if (latest.device_id && (latest.status === "queued" || latest.status === "running")) {
    const d = await studioDb.one<{ name: string; seen_at: string | null; report: Record<string, unknown>; paused: boolean; processing_enabled: boolean }>(Prisma.sql`
      select name,seen_at,report,paused,processing_enabled from studio.studio_devices where location_id=${access.locationId} and id=${latest.device_id}::uuid and app=${access.app}`);
    if (d) {
      const online = deviceOnline(d.seen_at, d.report);
      mac = { name: d.name, online, lastSeenAt: d.seen_at };
      if (latest.status === "queued") waiting = !online ? "mac_offline" : d.paused ? "mac_paused" : !d.processing_enabled ? "processing_off"
        : (d.report as { video?: { ready?: boolean } }).video?.ready === false || latest.error_code === "video_tools_missing" ? "tools_missing" : deviceBackgroundWait(d.report) ? "mac_resources" : null;
      if (latest.status === "queued" && online && !d.paused && d.processing_enabled) {
        processingBlock = deviceProcessingBlock(d.report);
        if (!waiting && processingBlock) waiting = "mac_resources";
        if (!waiting && automationPolicyPending(d.report.automation)) {
          processingBlock = automationPolicyPendingMessage;
          waiting = "automation";
        }
        if (!waiting) {
          automationHold = reportedAutomationHold(d.report.automation, videoAutomationBucket(latest.origin, latest.gated));
          if (automationHold) waiting = "automation";
        }
      }
      if (latest.status === "queued" && !waiting) {
        const busy = await studioDb.one<{ kind: string }>(Prisma.sql`select kind from studio.studio_jobs where device_id=${latest.device_id}::uuid and status='running' and lease_expires_at>clock_timestamp() order by updated_at desc limit 1`).catch(() => null);
        if (busy) { waiting = "mac_busy"; busyWith = busyLabel[busy.kind] ?? null; }
      }
    }
  }
  const stored = await studioDb.one<{ source_meta: unknown }>(Prisma.sql`select source_meta from studio.studio_video_transcriptions
    where location_id=${access.locationId} and record_id=${recordId}::uuid and source_meta is not null order by created_at desc limit 1`).catch(() => null);
  const claimed = latest.status === "queued" ? null : await studioDb.one<{ at: string; preview: unknown }>(Prisma.sql`
    select e.at, case when t.status='running' and t.progress->>'phase'='transcribe' and not t.gated then (
      select c.segments from studio.studio_video_transcript_chunks c
      where c.location_id=t.location_id and c.transcription_id=t.id and c.chunk_index=0
    ) end as preview
    from studio.studio_job_events e join studio.studio_video_transcriptions t on t.job_id=e.job_id
    where t.location_id=${access.locationId} and t.id=${latest.id}::uuid and e.event='started' order by e.at desc limit 1`).catch(() => null);
  const knowledge = await getImportKnowledge(locationId, recordId).catch(() => null);
  const stepsAt = Date.now();
  const steps = buildImportSteps({ now: stepsAt, run: latest, claimedAt: claimed?.at ?? null, mac, waiting, busyWith, knowledge, automationHold, processingBlock });
  return { latest, history, frames, framesFrom, lastAttempt, waiting, automationHold, processingBlock, busyWith, mac, meta: readSourceMeta(stored?.source_meta), steps, stepsAt,
    transcriptPreview: timestampedTranscript(normalizeSegments(claimed?.preview).slice(0, 30)) };
}

/** Device operations that need R2: the SQL function owns identity, lease and validation; this adds signed uploads and server-side byte checks. */
export async function executeVideoFrameOperation(operation: "video_frames_reserve" | "video_frames_verify", call: (observed?: unknown) => Promise<unknown>) {
  const config = readStudioR2Config();
  if (!config) throw new StudioCommandError("Media storage is not configured.", 503);
  return runVideoFrameOperation(operation, call, createStudioR2Store(config));
}
