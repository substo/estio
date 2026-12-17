"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { recordLinkId } from "@/lib/studio/record-link-policy";
import { studioTextConsent } from "@/lib/studio/text-provider";
import type { ExtractionInputs } from "@/lib/studio/knowledge-extraction";
import type { SummaryView } from "@/lib/studio/source-highlights";
import { useStudioCommand } from "./use-studio-command";
import { useBackoffRefresh } from "./auto-refresh";
import { VideoKnowledgeMap, VideoSavedSummary } from "./video-knowledge-reading";
import { videoReadComplete, videoReuseScope, videoSynthesisReady, type VideoTakeawaysView } from "./video-takeaways-view";
import type { VideoBriefFields } from "@/lib/studio/video-creation-context";
import { VideoSynthesisReader } from "./video-synthesis-reader";
import { VideoRememberDialog } from "./video-remember-dialog";
import { useStudioTenantHeaders } from "./studio-tenant-context";

type Input = ExtractionInputs["inputs"][number];
const inputKey = (input: Pick<Input, "mode" | "inputId">) => `${input.mode}:${input.inputId}`;

function inputLabel(mode: Input["mode"] | undefined, id: string | undefined) {
  if (mode === "upload_transcript") return "Uploaded transcript";
  if (mode === "source_units") return "Imported video text";
  switch (id) {
    case "transcript": return "Transcript";
    case "description": return "Video description";
    case "notes": return "Saved notes";
    case "script": return "Saved script";
    default: return "Saved text";
  }
}

function readDescription(input: Input) {
  if (input.mode === "record_text" && input.inputId === "transcript") {
    return "Reads the transcript and any saved slide text.";
  }
  if (input.mode === "source_units") return "Reads the text from this video import.";
  return `Reads the ${inputLabel(input.mode, input.inputId).toLowerCase()}.`;
}

function waitDetail(reason: string | undefined) {
  switch (reason) {
    case "memory_pressure": return "Your Mac will continue automatically when more memory is free.";
    case "cpu_pressure": return "Your Mac is busy. Reading will continue automatically.";
    case "resource_check": return "Your Mac is checking when it can start.";
    case "offline": return "Keep Studio Companion open on your Mac so it can reconnect.";
    case "paused": return "Resume work in Studio Companion on your Mac.";
    case "capacity": return "Waiting for your AI subscription to become available.";
    case "busy": return "Your Mac will continue when it finishes other work.";
    default: return "Studio will check for updates. You can come back to this page.";
  }
}

function readStatus(view: VideoTakeawaysView | null) {
  if (!view) return null;
  if (view.reading) return view.usesMac ? "Reading on your Mac" : "Reading saved text";
  if (view.queued) return view.usesMac ? "Waiting for your Mac" : "Waiting to read the saved text";
  if (view.stopped || !view.total) return view.saved ? "Some parts could not be read" : "Reading stopped";
  if (view.stale) return "The saved text has changed";
  if (!view.pointCount) return "Finished. No key points found.";
  return "Finished reading";
}

type AcknowledgedRead = { outlineId: string; reviewId?: string };

export function SourceKnowledgeActions({ evidence, view, readError = false, canStart, canShare = false, canCreate = false, personalScope, brandScope, brandName, videoId, summary }: {
  evidence: ExtractionInputs | null; view: VideoTakeawaysView | null; readError?: boolean;
  canStart: boolean; canShare?: boolean; canCreate?: boolean; personalScope?: string; brandScope?: string; brandName?: string; videoId?: string; summary?: Pick<SummaryView, "text" | "basis" | "status">;
}) {
  const router = useRouter();
  const locationId = useStudioTenantHeaders()["X-Studio-Tenant"];
  const headingId = useId();
  const consentId = useId();
  const organizeConsentId = useId();
  const briefDrafts = useRef(new Map<string, VideoBriefFields>());
  const posting = useRef(false);
  const actionRef = useRef<HTMLButtonElement>(null);
  const [choice, setChoice] = useState<string>();
  const [acknowledged, setAcknowledged] = useState<AcknowledgedRead | null>(null);
  const [slow, setSlow] = useState(false);
  const [submittedFrom, setSubmittedFrom] = useState<string>();
  const { run, pending, retry, error, reset } = useStudioCommand("/studio/knowledge/extractions/api");
  const organize = useStudioCommand("/studio/knowledge/extractions/api");
  const [organizeSubmitted, setOrganizeSubmitted] = useState<{ scope: string; status?: string }>();
  const [organizeAck, setOrganizeAck] = useState<{ scope: string; status?: string }>();
  const [organizeSlow, setOrganizeSlow] = useState(false);
  const [blockedScope, setBlockedScope] = useState<string>();

  // Keep the last readable view through a refresh error. Keep its points when a replacement starts.
  const [last, setLast] = useState(view);
  const [earlier, setEarlier] = useState<VideoTakeawaysView | null>(null);
  if (!readError && view !== last) {
    if (!view) setEarlier(null);
    else if (view.id !== last?.id && last?.pointCount) setEarlier(last);
    setLast(view);
  }
  const current = readError ? last : view;
  const reading = Boolean(current?.reading);
  const active = reading || Boolean(current?.queued);
  const waiting = canStart && acknowledged !== null && (acknowledged.outlineId !== current?.id ||
    Boolean(acknowledged.reviewId && !current?.reviewIds.includes(acknowledged.reviewId)));
  const scope = `${current?.id ?? ""}:${current?.reviewIds.join(",") ?? ""}`;
  const synthesisStatus = current?.synthesis?.status;
  const organizing = !readError && videoReadComplete(current) && (synthesisStatus === "queued" || synthesisStatus === "running");
  const organizeWaiting = canStart && organizeAck?.scope === scope && organizeAck?.status === synthesisStatus;
  const busy = pending || waiting || active;
  const working = busy || organizing || organize.pending || organizeWaiting;
  const fast = reading || (active && Boolean(current?.saved) && !current?.waitReason);
  useBackoffRefresh(active || waiting || organizing || (organizeWaiting && !organizeSlow),
    fast || waiting || organizeWaiting || synthesisStatus === "running" ? 3000 : 5000,
    fast || (waiting && !slow) ? 5000 : 30_000);

  useEffect(() => {
    if (!acknowledged) return;
    if (!waiting) {
      setAcknowledged(null);
      setSlow(false);
      return;
    }
    const timer = setTimeout(() => setSlow(true), 15_000);
    return () => clearTimeout(timer);
  }, [acknowledged, waiting]);

  useEffect(() => {
    if (!organizeWaiting) {
      setOrganizeAck(undefined);
      setOrganizeSlow(false);
      return;
    }
    const timer = setTimeout(() => setOrganizeSlow(true), 15_000);
    return () => clearTimeout(timer);
  }, [organizeWaiting, organizeAck]);

  const resetOrganize = organize.reset;
  useEffect(() => {
    if (organize.pending || !organizeSubmitted) return;
    if (!canStart || organizeSubmitted.scope !== scope || organizeSubmitted.status !== synthesisStatus) {
      resetOrganize();
      setOrganizeSubmitted(undefined);
    }
  }, [canStart, organize.pending, organizeSubmitted, resetOrganize, scope, synthesisStatus]);

  useEffect(() => {
    if (!pending && submittedFrom !== undefined && (submittedFrom !== scope || active)) {
      reset();
      setSubmittedFrom(undefined);
    }
  }, [active, pending, reset, scope, submittedFrom]);

  const inputs = evidence?.inputs ?? [];
  const previousInput = inputs.find(item => item.mode === current?.mode && item.inputId === current?.inputId);
  const input = inputs.find(item => inputKey(item) === choice) ?? previousInput ?? inputs[0];
  const retryPart = previousInput === input ? current?.retry : null;
  const sameRequest = retry && error !== null && submittedFrom === scope;
  const action = sameRequest ? "Retry request" : retryPart ? `Retry part ${retryPart.part}`
    : current ? "Find key points again" : "Find key points";
  const requestError = canStart && !busy && submittedFrom === scope ? error : null;
  const status = pending ? "Sending request…"
    : waiting ? slow ? "Still checking for your request" : "Request received. Checking progress…"
    : readError ? "Studio could not check the latest progress" : readStatus(current);
  const showEarlier = Boolean(earlier?.pointCount && current && !current.pointCount
    && (busy || current.stopped || !current.total));
  const map = current?.pointCount ? current : showEarlier ? earlier : null;
  const result = videoSynthesisReady(current);
  const reuseScope = videoReuseScope(current);
  const rememberReadId = current?.synthesis?.rememberReadId;
  const allowAction = canStart && blockedScope !== scope && !readError;
  const organizeError = allowAction && organizeSubmitted?.scope === scope && organizeSubmitted.status === synthesisStatus
    ? organize.error : null;
  const offerOrganize = allowAction && videoReadComplete(current)
    && (synthesisStatus === undefined || synthesisStatus === "failed" || synthesisStatus === "stale");
  const synthesisNotice = organize.pending ? "Sending request…"
    : organizeWaiting ? organizeSlow ? "Studio did not see the new status yet." : "Request received. Checking progress…"
    : organizing ? synthesisStatus === "running" ? "Organizing key points" : "Waiting to organize key points"
    : synthesisStatus === "failed" ? "Studio could not organize the saved points."
    : synthesisStatus === "stale" ? "The organized overview is out of date."
    : synthesisStatus === "unavailable" ? "An organized overview is unavailable for this read." : null;

  async function organizePoints() {
    if (!offerOrganize || !current || working || posting.current) return;
    posting.current = true;
    const submitted = { scope, status: synthesisStatus };
    setOrganizeSubmitted(submitted);
    setOrganizeSlow(false);
    const response = await organize.run({
      action: "synthesizeVideo", outlineId: current.id, requestId: crypto.randomUUID(), ...studioTextConsent("subscription", true),
    }).finally(() => { posting.current = false; });
    if (response?.ok) setOrganizeAck(submitted);
    else if (response?.status === 403 || response?.status === 404) setBlockedScope(scope);
    if (response?.ok || response?.status === 403 || response?.status === 404 || response?.status === 409) router.refresh();
  }

  async function findPoints(restart = false) {
    if (!allowAction || !evidence || !input || working || posting.current) return;
    posting.current = true;
    setSubmittedFrom(scope);
    const consent = studioTextConsent("subscription", true);
    const requestId = crypto.randomUUID();
    const result = await run(!restart && retryPart && current ? {
      action: "retryBatch", requestId, outlineId: current.id, reviewId: retryPart.reviewId, ...consent,
    } : {
      action: "enqueueOutline", requestId, sourceId: evidence.source.id, expectedVersion: Number(evidence.source.version),
      inputId: input.inputId, mode: input.mode, synthesizeVideo: true, ...consent,
    }).finally(() => { posting.current = false; });
    if (result?.ok) {
      const { outlineId, reviewId } = result.data ?? {};
      if (typeof outlineId === "string" && recordLinkId(outlineId)) {
        setAcknowledged({ outlineId, reviewId: typeof reviewId === "string" ? reviewId : undefined });
      }
      router.refresh();
    } else if (result?.status === 409) router.refresh();
  }

  const progress = <div role="status" aria-atomic="true" className={status ? "space-y-1 rounded-md bg-form-soft p-3 text-sm" : "sr-only"}>
      {status ? <p className="font-medium">{status}</p> : null}
      {!pending && !waiting && !readError && current ? <>
        {current.total > 0 ? <p className="text-muted-foreground">
          {inputLabel(current.mode, current.inputId)}{current.hasSlideText && current.inputId === "transcript" ? " and slide text" : ""}
          {" · "}{current.saved} of {current.total} {current.total === 1 ? "part" : "parts"} read
          {current.reading ? ` · ${current.reading} reading` : ""}
          {current.queued ? ` · ${current.queued} waiting` : ""}
          {current.stopped ? ` · ${current.stopped} stopped` : ""}
        </p> : null}
        {current.total > 0 && (active || current.stopped > 0) ? <div role="progressbar" aria-label="Video parts read"
          aria-valuemin={0} aria-valuemax={current.total} aria-valuenow={current.saved}
          aria-valuetext={`${current.saved} of ${current.total} parts read`}
          className="h-1.5 overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-primary motion-safe:transition-[width]"
            style={{ width: `${current.saved * 100 / current.total}%` }} />
        </div> : null}
        {current.readingTime ? <p>Reading {current.readingTime}</p> : null}
        {current.usesMac && current.queued > 0 && !reading ? <p className="text-muted-foreground">{waitDetail(current.waitReason)}</p> : null}
        {current.pointCount > 0 ? <p className="text-muted-foreground">
          {current.pointCount} {current.pointCount === 1 ? "key point" : "key points"} found{active ? " so far" : ""}
        </p> : null}
        {current.stale ? <p className="text-muted-foreground">These results use an earlier version of the saved text.</p> : null}
      </> : null}
    </div>;

  const [pointsOpen, setPointsOpen] = useState(false);
  const [readOpen, setReadOpen] = useState(false);
  const attention = busy || readError || Boolean(current?.stale || current?.stopped);
  const readControls = canStart && input ? <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        {inputs.length > 1 ? <label className="flex w-full min-w-0 flex-wrap items-center gap-2 text-sm sm:w-auto">
          <span>Read from</span>
          <select value={inputKey(input)} disabled={working || sameRequest || !allowAction}
            onChange={event => setChoice(event.target.value)} className="fm-field !min-h-11 sm:!w-auto sm:max-w-64">
            {inputs.map((item, index) => <option key={inputKey(item)} value={inputKey(item)}>
              {item.mode === "upload_transcript" ? item.label
                : item.mode === "source_units" && inputs.some(other => other !== item && other.mode === item.mode)
                  ? `Imported video text ${inputs.slice(0, index + 1).filter(other => other.mode === item.mode).length}`
                  : inputLabel(item.mode, item.inputId)}
            </option>)}
          </select>
        </label> : null}
        <Button ref={actionRef} type="button" className="min-h-11 aria-disabled:opacity-60" size="sm"
          aria-disabled={working || !allowAction} aria-describedby={consentId} onClick={() => void findPoints()}>{action}</Button>
        {requestError && retryPart && !sameRequest ? <Button type="button" variant="outline" size="sm" className="min-h-11"
          aria-describedby={consentId} onClick={() => { actionRef.current?.focus(); void findPoints(true); }}>Read all parts again</Button> : null}
      </div>
      <p id={consentId} className="text-xs text-muted-foreground">
        {readDescription(input)} New reads use the AI subscription on your paired Mac to find and organize key points.
      </p>
    </div> : canStart && !readError ? <p className="text-sm text-muted-foreground">Save a transcript or video description to find key points.</p> : null;
  const renderReading = (archive?: React.ReactNode) => <div className="min-w-0 space-y-2">
    {map ? <div className="rounded-form-block border border-form-line px-3 py-1">
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <button type="button" className="min-h-11 text-left font-medium" aria-expanded={pointsOpen} aria-controls={headingId + "-points"}
          onClick={() => setPointsOpen(!pointsOpen)}>
          <span aria-hidden>{pointsOpen ? "▾ " : "▸ "}</span>
          {showEarlier ? "Key points from the previous read" : "All saved points"} ({map.pointCount})
        </button>
        {canStart && input && !attention && !requestError ? <button type="button" className="min-h-11 text-sm font-medium text-form-muted hover:underline"
          aria-expanded={readOpen} aria-controls={headingId + "-read"} onClick={() => setReadOpen(!readOpen)}>
          {readOpen ? "Hide options" : "Read again"}
        </button> : null}
      </div>
      <div id={headingId + "-read"} hidden={!readOpen && !attention && !requestError} className="border-t border-form-line py-3">{readControls}</div>
      <div id={headingId + "-points"} hidden={!pointsOpen} className="py-2">
        {archive}
        <VideoKnowledgeMap key={map.id} view={map} videoId={videoId} />
      </div>
    </div> : readControls}
  </div>;
  return <section aria-labelledby={headingId} className="min-w-0 space-y-3">
    <h3 id={headingId} className="sr-only">Video takeaways</h3>
    {readError ? progress : null}
    {result && reuseScope ? <VideoSynthesisReader reading={renderReading} key={reuseScope} result={result} scope={reuseScope} personalScope={personalScope} brandScope={brandScope} brandName={brandName}
      citations={current!.citations} findings={current!.findings} source={evidence?.source} outlineId={current!.id} videoId={videoId} canReuse={allowAction} canCreate={canCreate} drafts={briefDrafts.current}
      remember={allowAction && canShare && evidence && rememberReadId ? (index, title) =>
        <VideoRememberDialog key={JSON.stringify([locationId, evidence.source.id, current!.id, rememberReadId, index])} locationId={locationId} conceptTitle={title}
          concept={{ sourceId: evidence.source.id, outlineId: current!.id, synthesisId: rememberReadId, index }} /> : undefined} />
      : summary ? <VideoSavedSummary summary={summary} /> : null}
    {attention && !readError ? progress : null}
    {synthesisNotice ? <div role="status" className="space-y-1 rounded-form-field bg-form-soft p-3 text-sm">
      <p className="font-medium">{synthesisNotice}</p>
      {organizing && current?.synthesis?.total && typeof current.synthesis.completed === "number"
        ? <p className="text-form-muted">{current.synthesis.completed} of {current.synthesis.total} stages complete</p> : null}
      {organizing ? <p className="text-form-muted">Studio will connect {current?.pointCount} saved points into an overview, related concepts and ideas to explore in Ask AI.</p> : null}
    </div> : null}
    {blockedScope === scope ? <p role="alert" className="text-sm text-destructive">This read is no longer available to organize. Check the latest access and results.</p> : null}
    {offerOrganize ? <div className="space-y-1">
      <Button type="button" variant={result ? "outline" : "default"} size="sm" className="min-h-11 aria-disabled:opacity-60"
        aria-disabled={working} aria-describedby={organizeConsentId} onClick={() => void organizePoints()}>
        {organizeError && organize.retry ? "Retry organize request" : synthesisStatus === "failed" ? "Try organizing again" : "Organize saved points"}
      </Button>
      <p id={organizeConsentId} className="text-xs text-form-muted">Uses the saved points and the AI subscription on your paired Mac.</p>
      {organizeError ? <p role="alert" className="break-words text-sm text-destructive">{organize.retry
        ? "Studio could not confirm the request. Retry to check the same request." : organizeError}</p> : null}
    </div> : null}
    {result && reuseScope ? null : renderReading()}
    {attention || result || organizing ? null : progress}
    {requestError ? <p role="alert" className="break-words text-sm text-destructive">
      {sameRequest ? "Studio could not confirm the request. Retry to check the same request." : requestError}
    </p> : null}
    {readError || (waiting && slow) || (organizeWaiting && organizeSlow) || blockedScope === scope ? <Button type="button" variant="outline" size="sm" className="min-h-11"
      onClick={() => router.refresh()}>Check progress</Button> : null}
  </section>;
}
