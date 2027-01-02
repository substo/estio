"use client";
import { DEVICE_ROUTES } from "@/lib/settings/device-routes";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Circle, Loader2, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { automationHref } from "@/lib/studio/automation-policy";
import type { VideoStatus } from "@/lib/studio/video-transcription";
import { VideoSlideTimeline } from "./video-slide-timeline";
import { useBackoffRefresh } from "./auto-refresh";
import { jumpTo, Section } from "./source-sections";
import { slideTerms } from "@/lib/studio/video-slide-terms";
import { formatSeconds, importHeadline, type ImportStep } from "@/lib/studio/import-steps";
import { describeVideoState, isWorking, readVideoNotQueuedReason, videoNotQueuedMessages, videoProgressView, videoStageStates, type VideoNotQueuedReason } from "@/lib/studio/video-state-text";

export function VideoTranscriptionPanel({ locationId, recordId, status, hasTranscript, initialIssue }: {
  locationId: string; recordId: string; status: VideoStatus; hasTranscript: boolean; initialIssue?: VideoNotQueuedReason | null;
}) {
  const router = useRouter();
  const key = useRef<string | null>(null);
  const [pending, setPending] = useState(false);
  const [awaitingRun, setAwaitingRun] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [issue, setIssue] = useState(initialIssue ?? null);
  const latest = status.latest;
  const extracting = status.steps.some(step => step.key === "knowledge" && (step.state === "running" || (step.state === "waiting" && !step.fix)));
  const needsAttention = status.steps.some(step => step.state === "failed" || (step.state === "waiting" && step.fix));
  const working = isWorking(latest) || extracting;
  const waitingForNewRun = Boolean(awaitingRun && awaitingRun !== latest?.id && awaitingRun !== status.lastAttempt?.id);
  const videoBusy = isWorking(latest) || pending || waitingForNewRun;
  const busy = videoBusy || extracting;
  const progress = latest ? videoProgressView(latest) : null;
  const currentStep = progress?.steps.find(step => step.state === "active");
  const { tone, text } = describeVideoState(latest, status.waiting, status.busyWith);
  const failure = status.lastAttempt ?? (tone === "bad" ? latest : null);
  const recovery = message || (failure ? failure.error_message ?? text : !latest && issue ? videoNotQueuedMessages[issue] : "");
  const automationHold = status.waiting === "automation" || [latest?.error_code, failure?.error_code].some(code => code?.startsWith("automation_"));
  const computerSetup = Boolean((!latest || message) && issue && !["no_authority", "service_error"].includes(issue))
    || status.waiting === "mac_paused" || status.waiting === "processing_off" || status.waiting === "tools_missing"
    || latest?.error_code === "video_tools_missing";
  const { stages, redo } = videoStageStates(latest, status.meta !== null);
  const ready = latest?.status === "ready" || latest?.status === "partial";
  const label = pending ? "Requesting transcription…"
    : busy && !waitingForNewRun && status.steps.length ? importHeadline(status.steps)
    : waitingForNewRun ? "Waiting for your Mac"
    : latest?.status === "queued" && !status.waiting && !latest.error_message ? "Waiting for your Mac"
    : currentStep?.label ?? (latest?.status === "running" ? "Starting on your Mac…" : working ? "Transcription queued"
      : failure ? "Transcription stopped" : ready ? "Transcript ready" : "Transcribe this video");

  useEffect(() => {
    if (awaitingRun && !waitingForNewRun) setAwaitingRun(null);
  }, [awaitingRun, waitingForNewRun]);

  useBackoffRefresh(working || waitingForNewRun);
  useEffect(() => {
    if (!waitingForNewRun) return;
    const timer = setTimeout(() => {
      setAwaitingRun(null);
      setMessage("Studio couldn’t confirm the new run. Try again from this source.");
    }, 30_000);
    return () => clearTimeout(timer);
  }, [waitingForNewRun]);

  async function request(pass?: "slides") {
    if (pass === "slides" ? videoBusy : busy) return;
    setPending(true); setMessage(""); key.current ??= crypto.randomUUID();
    try {
      const response = await fetch("/api/studio/video-transcription", { method: "POST", headers: { "Content-Type": "application/json", "X-Studio-Tenant": locationId }, body: JSON.stringify({ recordId, requestKey: key.current, ...(pass ? { pass } : {}) }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Transcription could not be requested. Try again.");
      if (result.status === "not_queued") {
        setIssue(readVideoNotQueuedReason(result.reason));
        setMessage(result.message);
      } else {
        if (typeof result.transcriptionId === "string" && result.transcriptionId !== latest?.id) setAwaitingRun(result.transcriptionId);
        key.current = null;
        setIssue(null);
        router.refresh();
      }
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not connect. Try again."); }
    finally { setPending(false); }
  }

  function openTranscript(paste = false) {
    if (paste) {
      const editor = document.getElementById("paste-source-transcript");
      if (editor instanceof HTMLDetailsElement) editor.open = true;
    }
    jumpTo("transcript", "transcript", paste ? "pasted-source-transcript" : undefined);
  }

  if (hasTranscript && !latest && !issue && !busy && !message) return null;
  return <section aria-label="Mac transcription" className="space-y-3 rounded-lg bg-form-soft p-3 text-sm md:p-4">
    <div className="flex items-start gap-3" aria-live="polite" aria-atomic="true">
      {busy ? <Loader2 aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-primary motion-safe:animate-spin" />
        : failure || recovery || tone === "warn" ? <TriangleAlert aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-form-notice" />
        : ready ? <Check aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-form-added-text" /> : null}
      <div className="min-w-0">
        <h2 className="font-semibold">{label}</h2>
        {busy && !pending && !status.steps.length ? <p className="mt-1 break-words text-muted-foreground">{currentStep?.detail || (latest?.status === "queued" && (status.waiting || latest.error_message) ? text
          : "You can stay here while Studio checks for updates.")}</p> : null}
        {progress && progress.stalledSeconds > 120 ? <p className="mt-1 text-muted-foreground">No recent update from your Mac. Studio is still checking.</p> : null}
        {automationHold ? <Link className="fm-link mt-1 inline-block" href={`${automationHref}#youtube-pacing`}>Automation settings</Link> : null}
        {!busy && recovery ? <p className="mt-1 break-words text-muted-foreground">{recovery}</p> : null}
        {!busy && ready && !recovery ? <p className="mt-1 text-muted-foreground">{latest?.transcript_applied === false
          ? "Your existing transcript is still saved. Retry transcription to use the Mac’s version."
          : latest?.status === "partial" ? text : latest?.method === "youtube-captions-fallback" ? "Saved from YouTube captions." : "Saved with timestamps from your Mac."}</p> : null}
        {!busy && !recovery && (latest?.status === "suggested" || latest?.status === "skipped") ? <p className="mt-1 text-muted-foreground">{text}</p> : null}
      </div>
    </div>
    {busy ? <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="Transcription progress" {...(progress ? { "aria-valuenow": progress.percent } : {})}>
      <div className={progress ? "h-full rounded-full bg-primary motion-safe:transition-[width]" : "h-full w-1/3 rounded-full bg-primary motion-safe:animate-pulse"} style={progress ? { width: `${Math.max(2, progress.percent)}%` } : undefined} />
    </div> : null}
    {!busy && ready && stages.some(stage => stage.state === "failed") ? <ul className="space-y-1 text-xs" aria-label="What is saved">{stages.map(stage => <li key={stage.key} className="flex items-center gap-2">
      {stage.state === "done" ? <Check aria-hidden="true" className="h-3.5 w-3.5 text-form-added-text" /> : stage.state === "failed" ? <TriangleAlert aria-hidden="true" className="h-3.5 w-3.5 text-form-notice" /> : <Circle aria-hidden="true" className="h-3.5 w-3.5 text-muted-foreground" />}
      <span>{stage.label}: {stage.state === "done" ? "saved" : stage.state === "failed" ? "not finished" : "not fetched"}</span></li>)}</ul> : null}
    <ImportStepList steps={status.steps} stepsAt={status.stepsAt} live={working} open={busy || Boolean(failure) || needsAttention} />
    {!busy || computerSetup || (!videoBusy && redo === "slides") ? <div className="flex flex-wrap items-center gap-2">
      {!videoBusy && redo === "slides" ? <Button type="button" size="sm" className="min-h-10" onClick={() => void request("slides")}>Redo slides only</Button> : null}
      {!busy ? <Button type="button" size="sm" variant={ready ? "outline" : "default"} className="min-h-10" onClick={() => void request()}>{failure || recovery || ready ? "Retry transcription" : "Transcribe on my Mac"}</Button> : null}
      {computerSetup ? <Button size="sm" variant="outline" className="min-h-10" asChild><Link href={DEVICE_ROUTES.computer}>Open Mac Setup</Link></Button> : null}
      {!busy && hasTranscript ? <Button type="button" size="sm" variant="ghost" className="min-h-10" onClick={() => openTranscript()}>Read transcript</Button> : null}
      {!busy && !hasTranscript ? <Button type="button" size="sm" variant="ghost" className="min-h-10" onClick={() => openTranscript(true)}>Paste a transcript</Button> : null}
    </div> : null}
  </section>;
}

/** Every step of the import with its state, time and tool; the running clock keeps moving between page refreshes. */
function ImportStepList({ steps, stepsAt, live, open }: { steps: ImportStep[]; stepsAt: number; live: boolean; open: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [live]);
  if (steps.length < 2) return null;
  const elapsed = (step: ImportStep) => step.seconds === null ? null : step.seconds + (live && (step.state === "running" || step.state === "waiting") ? Math.max(0, Math.floor((now - stepsAt) / 1000)) : 0);
  const list = <ol className="mt-2 space-y-1.5 text-sm" aria-label="Import steps">{steps.map(step => <li key={step.key} aria-current={step.state === "running" ? "step" : undefined} className="flex items-start gap-2">
    <span className="mt-0.5 shrink-0">{step.state === "done" ? <Check aria-hidden="true" className="h-4 w-4 text-form-added-text" />
      : step.state === "running" ? <Loader2 aria-hidden="true" className="h-4 w-4 text-primary motion-safe:animate-spin" />
      : step.state === "failed" ? <TriangleAlert aria-hidden="true" className="h-4 w-4 text-form-notice" /> : <Circle aria-hidden="true" className="h-4 w-4 text-muted-foreground" />}</span>
    <div className="min-w-0 flex-1">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className={step.state === "waiting" || step.state === "skipped" ? "text-muted-foreground" : "font-medium"}>{step.label}</span>
        <span className="sr-only">{step.state === "done" ? ", done" : step.state === "running" ? ", in progress" : step.state === "failed" ? ", stopped" : step.state === "skipped" ? ", skipped" : ", waiting"}</span>
        {step.percent !== undefined && step.state === "running" ? <span className="text-xs tabular-nums text-muted-foreground">{step.percent}%</span> : null}
        {elapsed(step) !== null && (step.state !== "waiting" || step.key === "claim") ? <span className="ml-auto text-xs tabular-nums text-muted-foreground">{formatSeconds(elapsed(step))}</span> : null}
      </div>
      {step.tool ? <p className="text-xs text-muted-foreground">{step.tool}</p> : null}
      {step.detail ? <p className="break-words text-xs text-muted-foreground">{step.detail}{step.fix ? <> <Link className="font-medium text-primary hover:underline" href={step.fix.href}>{step.fix.label}</Link></> : null}</p> : null}
    </div></li>)}</ol>;
  return open ? <div>{list}</div> : <details><summary className="cursor-pointer text-xs font-medium text-primary">How this was made</summary>{list}</details>;
}

/** The slides along the video, in a section of their own that can be hidden. */
export function VideoSlidesSection({ status, transcript, videoId, focusFrame }: { status: VideoStatus; transcript: string; videoId?: string; focusFrame?: number | null }) {
  if (!status.frames.length || !status.framesFrom) return null;
  const t = slideTerms(status.frames, transcript);
  return <Section id="slides" title="Slides" count={String(status.frames.length)}>
    <VideoSlideTimeline key={status.framesFrom} focusFrame={focusFrame} transcriptionId={status.framesFrom} transcript={transcript} videoId={videoId} frames={status.frames} duration={status.history.find(h => h.id === status.framesFrom)?.duration_seconds ?? null} />
    <p className="rounded-md bg-muted/50 p-2 text-xs text-muted-foreground">
      {t.slidesWithText} of {t.slides} slides had readable text. {t.terms ? `${t.inSpeech} of ${t.terms} names and terms on the slides were also spoken in the video.` : ""}{" "}
      {t.missing.length ? `Not heard in the speech (possibly mis-heard, or only shown): ${t.missing.join(", ")}. ` : ""}
      Slide text is kept as separate evidence; it does not change the transcript.</p>
  </Section>;
}
