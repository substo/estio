import { DEVICE_ROUTES } from "@/lib/settings/device-routes";
import { automationHoldMessage, automationRetryLabel, type AutomationHold } from "./automation-policy";
/** Pure: the exact steps of a Library import of a video (Mac transcription and Knowledge intake), each with its state, how long it took and the tool in use. */
import type { VideoWaiting } from "./video-state-text";
import { BLOCKED_TEXT, importTranscriptionWait, RECOVERABLE_KNOWLEDGE_ERRORS, type ImportKnowledge, type ImportKnowledgeRun } from "./import-knowledge-policy";

export type ImportStepState = "waiting" | "running" | "done" | "failed" | "skipped";
export interface ImportStep {
  key: string; label: string; state: ImportStepState;
  /** The program or model doing this step, e.g. "yt-dlp" or "Parakeet TDT v3 (4-bit), on this Mac". */
  tool?: string;
  /** What is happening, or exactly what it is waiting for or why it failed. */
  detail?: string;
  /** Seconds spent in this step (live for the running one); null when unknown. */
  seconds: number | null;
  percent?: number;
  /** Where the owner can fix a blocked step. */
  fix?: { label: string; href: string };
}
export interface ImportRun {
  status: string; created_at: string; updated_at: string; completed_at: string | null; method: string | null;
  error_code: string | null; error_message: string | null; segment_count: number; visual_status: string; visual_error: string | null; frame_count: number; pass?: "full" | "slides";
  progress: { phase: string; percent: number | null; detail: string; at: string; since: string; trail?: Array<{ phase: string; from: string; to: string }> } | null;
}
export interface ImportStepsInput {
  now: number; run: ImportRun; claimedAt: string | null;
  mac: { name: string; online: boolean; lastSeenAt: string | null } | null; waiting: VideoWaiting; busyWith: string | null;
  knowledge: ImportKnowledge | null;
  automationHold?: AutomationHold | null;
  processingBlock?: string | null;
}
const PHASE_STEP: Record<string, string> = { info: "info", download: "download", transcribe: "transcribe", captions: "transcribe", save: "save", slides_scan: "slides", slides_read: "slides", slides_save: "slides" };
const ORDER = ["info", "download", "transcribe", "save", "slides"] as const;
const secondsBetween = (from: string | number | null | undefined, to: string | number) => {
  const a = typeof from === "number" ? from : from ? Date.parse(from) : NaN;
  const b = typeof to === "number" ? to : Date.parse(to);
  return Number.isFinite(a) && Number.isFinite(b) ? Math.max(0, Math.round((b - a) / 1000)) : null;
};
export function formatSeconds(seconds: number | null): string {
  if (seconds === null) return "";
  if (seconds < 60) return `${seconds}s`;
  const m = Math.floor(seconds / 60); return `${m}m ${String(seconds % 60).padStart(2, "0")}s`;
}
const ago = (iso: string | null, now: number) => { const s = secondsBetween(iso, now); return s === null ? "a while ago" : s < 90 ? `${s}s ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`; };

const FIX_MAC = { label: "Open Mac Setup", href: DEVICE_ROUTES.computer };
const FIX_AI = { label: "Open AI settings", href: "/settings/ai" };
const KNOWLEDGE_ISSUES: Record<string, { text: string; fix?: ImportStep["fix"] }> = {
  knowledge_route_wait: { text: "No AI connection in this Location's order is ready. Re-enter or connect one in Settings › AI.", fix: FIX_AI },
  knowledge_mac_wait: { text: "Your paired Mac's subscription is not ready. Check it in Settings › Devices › Computer.", fix: FIX_MAC },
  knowledge_no_evidence: { text: "There is no transcript or description to learn from." },
};

/** Why a queued run has not been picked up, in the owner's words. */
export function queuedWaitDetail(waiting: VideoWaiting, mac: ImportStepsInput["mac"], busyWith: string | null, now: number, context?: Pick<ImportStepsInput, "automationHold" | "processingBlock">): { detail: string; fix?: ImportStep["fix"] } {
  if (!mac) return { detail: "No Mac is paired for this workspace.", fix: FIX_MAC };
  switch (waiting) {
    case "mac_offline": return { detail: `${mac.name} is offline${mac.lastSeenAt ? `; last seen ${ago(mac.lastSeenAt, now)}` : ""}. It starts by itself when the companion reconnects.` };
    case "mac_paused": return { detail: `${mac.name} is paused in Setup. Resume it and this starts by itself.`, fix: FIX_MAC };
    case "processing_off": return { detail: `Mac processing is off in Setup for ${mac.name}.`, fix: FIX_MAC };
    case "tools_missing": return { detail: `${mac.name} is missing transcription tools. Follow the Setup guide.`, fix: FIX_MAC };
    case "mac_resources": return { detail: context?.processingBlock ?? `${mac.name} is waiting for resources. The import starts automatically when capacity returns.` };
    case "automation": {
      const hold = context?.automationHold;
      return { detail: hold ? automationHoldMessage(hold) + ("retryAt" in hold ? ` Earliest retry ${automationRetryLabel(hold.retryAt)}.` : "") : context?.processingBlock ?? "Waiting for YouTube automation." };
    }
    case "mac_busy": return { detail: `${mac.name} is busy${busyWith ? ` ${busyWith}` : " with another job"}; this starts next.` };
    default: return { detail: `${mac.name} is online and waiting for the import.` };
  }
}

export function buildImportSteps(input: ImportStepsInput): ImportStep[] {
  const { run, now } = input;
  const steps: ImportStep[] = [];
  const finished = run.status === "ready" || run.status === "partial";
  const stopped = run.status === "failed" || run.status === "cancelled";
  const claimed = input.claimedAt !== null || run.status === "running" || finished || stopped && run.progress !== null;
  const queuedFor = secondsBetween(run.created_at, input.claimedAt ?? (claimed ? run.updated_at : now));

  // 1. Picked up by the Mac
  if (claimed) steps.push({ key: "claim", label: "Picked up by your Mac", state: "done", ...(input.mac ? { tool: input.mac.name } : {}), seconds: queuedFor });
  else if (stopped) steps.push({ key: "claim", label: "Picked up by your Mac", state: "failed", seconds: queuedFor, detail: run.error_message ?? "The run stopped before your Mac picked it up." });
  else {
    const wait = !input.waiting && run.error_message ? { detail: run.error_message } : queuedWaitDetail(input.waiting, input.mac, input.busyWith, now, input);
    steps.push({ key: "claim", label: input.waiting === "mac_busy" ? "Waiting for your Mac to finish another job" : input.waiting ? "Waiting for your Mac" : "Waiting for your Mac to pick it up", state: "waiting", seconds: queuedFor, detail: wait.detail, ...(wait.fix ? { fix: wait.fix } : {}) });
  }

  // 2. The Mac's phases, in order
  const slidesOnly = run.pass === "slides";
  const current = run.progress ? PHASE_STEP[run.progress.phase] ?? null : null;
  const currentIndex = current ? ORDER.indexOf(current as typeof ORDER[number]) : -1;
  const trail = new Map<string, number>();
  for (const item of run.progress?.trail ?? []) { const key = PHASE_STEP[item.phase]; const s = secondsBetween(item.from, item.to); if (key && s !== null) trail.set(key, (trail.get(key) ?? 0) + s); }
  const slideMedia = current === "slides" ? run.progress?.detail?.match(/ · (yt-dlp, \d+p [A-Z0-9._]+)$/)?.[1] : undefined;
  const fallback = run.progress?.phase === "captions" || run.method === "youtube-captions-fallback";
  const defs: Array<{ key: typeof ORDER[number]; label: string; tool: string }> = [
    { key: "info", label: "Check the video on YouTube", tool: "yt-dlp" },
    { key: "download", label: "Download source media", tool: "yt-dlp" },
    { key: "transcribe", label: fallback ? "Use YouTube's captions" : "Transcribe the speech", tool: fallback ? "YouTube captions (the Mac transcript could not run)" : "Parakeet TDT v3 (4-bit), on this Mac" },
    { key: "save", label: "Save the transcript with timestamps", tool: "Studio" },
    { key: "slides", label: "Find and read the slides", tool: ["Local frame extraction and text recognition", slideMedia].filter(Boolean).join(" · ") },
  ];
  for (const def of defs) {
    if (slidesOnly && def.key !== "slides") continue;
    const index = ORDER.indexOf(def.key);
    let state: ImportStepState; let detail: string | undefined; let seconds: number | null = trail.get(def.key) ?? null; let percent: number | undefined;
    if (def.key === "slides" && (finished || run.visual_status !== "pending")) {
      state = run.visual_status === "ready" ? "done" : run.visual_status === "failed" ? "failed" : run.visual_status === "skipped" ? "skipped" : finished ? "done" : "waiting";
      if (state === "failed") detail = run.visual_error ?? "The slide pass failed. The transcript is saved.";
      else if (state === "done") detail = run.frame_count ? `${run.frame_count} slide${run.frame_count === 1 ? "" : "s"} saved` : "No slide changes found";
    } else if (finished && !(def.key === "slides")) {
      state = "done";
    } else if (!claimed) {
      state = "waiting";
    } else if (stopped) {
      state = index < currentIndex ? "done" : index === currentIndex ? "failed" : "waiting";
      if (state === "failed") detail = run.error_message ?? "This step did not finish.";
      if (!run.progress) state = index === 0 ? "failed" : "waiting", detail = index === 0 ? run.error_message ?? "This step did not finish." : undefined;
    } else if (!run.progress) {
      state = index === 0 ? "running" : "waiting"; if (index === 0) detail = "Starting";
    } else {
      state = index < currentIndex ? "done" : index === currentIndex ? "running" : "waiting";
      if (state === "running") {
        detail = (slideMedia ? run.progress.detail.slice(0, -(` · ${slideMedia}`).length) : run.progress.detail) || undefined;
        seconds = secondsBetween(run.progress.since, now);
        if (seconds !== null) seconds += trail.get(def.key) ?? 0;
        if (run.progress.percent !== null && run.progress.percent !== undefined) percent = Math.round(run.progress.percent);
      }
    }
    // Older runs kept only the last phase. Its duration alone is not the whole grouped step.
    if (finished && current === def.key && run.completed_at && trail.size) {
      const elapsed = secondsBetween(run.progress?.since, run.completed_at);
      if (elapsed !== null) seconds = (seconds ?? 0) + elapsed;
    }
    steps.push({ key: def.key, label: def.label, tool: def.tool, state, seconds, ...(detail ? { detail } : {}), ...(percent !== undefined ? { percent } : {}) });
  }
  if (finished && !slidesOnly && !trail.size) for (const s of steps) if (s.key !== "claim" && s.key !== "slides") s.seconds = null;

  // 3. Knowledge: one agent run as soon as the transcript is saved, then one for the slides
  const k = input.knowledge;
  if (k && !slidesOnly) {
    const tool = "Knowledge agent, on your Mac with your subscription model";
    const wait = k.waitingReason ? BLOCKED_TEXT[k.waitingReason] : undefined;
    const retry = Date.parse(k.retryAfter ?? "") > now;
    const runStep = (key: string, label: string, r: ImportKnowledgeRun | null, idle: string): ImportStep => {
      if (!r) return { key, label, tool, state: "waiting", seconds: null, detail: idle };
      if (r.status === "succeeded") return { key, label, tool, state: "done", seconds: secondsBetween(r.startedAt ?? r.createdAt, r.finishedAt ?? now) };
      if (r.status === "failed" && r.errorCode && RECOVERABLE_KNOWLEDGE_ERRORS.has(r.errorCode)
        || r.status === "running" && r.leaseExpiresAt && Date.parse(r.leaseExpiresAt) <= now) {
        return { key, label, tool, state: "waiting", seconds: null, detail: wait ?? "The connection was interrupted. The next recovery check will retry this step." };
      }
      if (r.status === "failed" || r.status === "cancelled") {
        const issue = r.errorCode ? KNOWLEDGE_ISSUES[r.errorCode] : undefined;
        return { key, label, tool, state: "failed", seconds: null, detail: issue?.text ?? r.errorMessage ?? "The Knowledge agent did not finish.", ...(issue?.fix ? { fix: issue.fix } : {}) };
      }
      if (r.status === "running") return { key, label, tool, state: "running", seconds: secondsBetween(r.startedAt ?? r.createdAt, now), detail: "Reading the source and proposing updates" };
      return { key, label, tool, state: "waiting", seconds: secondsBetween(r.createdAt, now), detail: wait ?? (Date.parse(r.runAfter ?? "") > now ? "Waiting for the next retry." : "Queued for your Mac.") };
    };
    if (k.transcriptionWait && !k.transcript) {
      steps.push({ key: "knowledge", label: "Learn from the transcript", tool, state: "waiting", seconds: null,
        detail: importTranscriptionWait(k.transcriptionWait), fix: FIX_MAC });
    } else if (k.blocked && !k.transcript) {
      steps.push({ key: "knowledge", label: "Learn from the transcript", tool, state: "waiting", seconds: null,
        detail: k.blocked === "mac" ? wait ?? (retry ? "Waiting for the next recovery check." : BLOCKED_TEXT.mac) : BLOCKED_TEXT[k.blocked],
        ...(k.blocked === "mac" ? { fix: FIX_MAC } : {}) });
    } else {
      steps.push(runStep("knowledge", "Learn from the transcript", k.transcript, "Starts right after the transcript is saved."));
      const slidesExpected = k.slides || (!k.finished && (run.visual_status === "pending" || run.visual_status === "ready"));
      if (slidesExpected && (k.slides || k.transcript?.status === "succeeded" || run.visual_status === "pending")) {
        steps.push(runStep("knowledge_slides", "Add what the slides show", k.slides, run.visual_status === "ready" && k.transcript?.status === "succeeded"
          ? wait ?? "Waiting for the next recovery check." : "Starts once the slides are read."));
      }
    }
  }
  return steps;
}

/** The one-line headline above the steps. */
export function importHeadline(steps: ImportStep[]): string {
  const failed = steps.find(s => s.state === "failed"); if (failed) return `${failed.label}: stopped`;
  const running = steps.find(s => s.state === "running"); if (running) return running.label;
  const waiting = steps.find(s => s.state === "waiting"); if (waiting) return waiting.label;
  return "Done";
}
