"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { recordLinkId } from "@/lib/studio/record-link-policy";
import { studioTextConsent } from "@/lib/studio/text-provider";
import type { ExtractionInputs } from "@/lib/studio/knowledge-extraction";
import { evidenceTime } from "@/lib/studio/knowledge-outline";
import { useStudioCommand } from "./use-studio-command";
import { useBackoffRefresh } from "./auto-refresh";
import type { VideoTakeawaysView } from "./video-takeaways-view";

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
  if (!view.points.length) return "Finished. No key points found.";
  return "Finished reading";
}

function TakeawayPoints({ points, videoId, live = false }: { points: VideoTakeawaysView["points"]; videoId?: string; live?: boolean }) {
  // Sections can finish out of order. Prepend only newly saved points, without repeating earlier quotes.
  const [previous, setPrevious] = useState(points);
  const [order, setOrder] = useState(() => points.map(point => point.key).reverse());
  const byKey = new Map(points.map(point => [point.key, point]));
  if (live && previous !== points) {
    const known = new Set(order);
    setOrder([...points.filter(point => !known.has(point.key)).map(point => point.key), ...order.filter(key => byKey.has(key))]);
    setPrevious(points);
  }
  const visible = live ? order.flatMap(key => byKey.get(key) ?? []) : points;
  return <ul aria-label="Key points" aria-live={live ? "polite" : "off"} aria-relevant="additions" className="divide-y border-y text-sm">
    {visible.map(point => <li key={point.key} className="space-y-1 py-2 [overflow-wrap:anywhere]">
      <p className="font-medium">{point.statement}</p>
      {point.unverified ? <p className="text-xs text-muted-foreground">Claim from the source. It needs checking.</p>
        : point.kind === "example" ? <p className="text-xs text-muted-foreground">Example from the source</p> : null}
      <details>
        <summary className="min-h-11 w-fit cursor-pointer content-center rounded text-muted-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--form-focus)]">
          {point.citations.length === 1 ? "Show quote" : "Show quotes"}
        </summary>
        <ul className="space-y-2 pb-2">{point.citations.map(citation => {
          const time = evidenceTime(citation.start, citation.end);
          return <li key={`${citation.index}:${citation.quote}`} className="space-y-1 border-l-2 pl-3">
            <blockquote className="whitespace-pre-wrap">“{citation.quote}”</blockquote>
            <p className="text-xs text-muted-foreground">
              {citation.type === "ocr" ? "On-screen text" : citation.type === "speech" ? "Transcript" : "Saved text"}
              {time ? <> · {videoId && citation.start !== null
                ? <a href={`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&t=${Math.floor(citation.start)}`}
                    target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-primary underline">
                    {time}<span className="sr-only"> in the video (new tab)</span>
                  </a> : time}</> : null}
            </p>
          </li>;
        })}</ul>
      </details>
    </li>)}
  </ul>;
}

type AcknowledgedRead = { outlineId: string; reviewId?: string };

export function SourceKnowledgeActions({ evidence, view, readError = false, canStart, canShare = false, videoId, children }: {
  evidence: ExtractionInputs | null; view: VideoTakeawaysView | null; readError?: boolean;
  canStart: boolean; canShare?: boolean; videoId?: string; children?: ReactNode;
}) {
  const router = useRouter();
  const headingId = useId();
  const consentId = useId();
  const actionRef = useRef<HTMLButtonElement>(null);
  const [choice, setChoice] = useState<string>();
  const [acknowledged, setAcknowledged] = useState<AcknowledgedRead | null>(null);
  const [slow, setSlow] = useState(false);
  const [submittedFrom, setSubmittedFrom] = useState<string>();
  const { run, pending, retry, error, reset } = useStudioCommand("/studio/knowledge/extractions/api");

  // Keep the last readable view through a refresh error. Keep its points when a replacement starts.
  const [last, setLast] = useState(view);
  const [earlier, setEarlier] = useState<VideoTakeawaysView | null>(null);
  if (!readError && view !== last) {
    if (view?.id !== last?.id && last?.points.length) setEarlier(last);
    setLast(view);
  }
  const current = readError ? last : view;
  const reading = Boolean(current?.reading);
  const active = reading || Boolean(current?.queued);
  const waiting = acknowledged !== null && (acknowledged.outlineId !== current?.id ||
    Boolean(acknowledged.reviewId && !current?.reviewIds.includes(acknowledged.reviewId)));
  const busy = pending || waiting || active;
  const fast = reading || (active && Boolean(current?.saved) && !current?.waitReason);
  useBackoffRefresh(active || waiting, fast || waiting ? 3000 : 5000,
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

  const scope = `${current?.id ?? ""}:${current?.reviewIds.join(",") ?? ""}`;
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
  const requestError = !busy && submittedFrom === scope ? error : null;
  const status = pending ? "Sending request…"
    : waiting ? slow ? "Still checking for your request" : "Request received. Checking progress…"
    : readError ? "Studio could not check the latest progress" : readStatus(current);
  const showEarlier = Boolean(earlier?.points.length && current && !current.points.length
    && (busy || current.stopped || !current.total));

  async function findPoints(restart = false) {
    if (!canStart || !evidence || !input || busy || readError) return;
    setSubmittedFrom(scope);
    const consent = studioTextConsent("subscription", true);
    const requestId = crypto.randomUUID();
    const result = await run(!restart && retryPart && current ? {
      action: "retryBatch", requestId, outlineId: current.id, reviewId: retryPart.reviewId, ...consent,
    } : {
      action: "enqueueOutline", requestId, sourceId: evidence.source.id, expectedVersion: Number(evidence.source.version),
      inputId: input.inputId, mode: input.mode, ...consent,
    });
    if (result?.ok) {
      const { outlineId, reviewId } = result.data ?? {};
      if (typeof outlineId === "string" && recordLinkId(outlineId)) {
        setAcknowledged({ outlineId, reviewId: typeof reviewId === "string" ? reviewId : undefined });
      }
      router.refresh();
    } else if (result?.status === 409) router.refresh();
  }

  return <section aria-labelledby={headingId} className="min-w-0 space-y-3 rounded-lg border p-3 sm:p-4">
    <h3 id={headingId} className="font-semibold">Video takeaways</h3>
    <p className="text-sm text-muted-foreground">Key points stay with this Library video.
      {canShare ? <> <button type="button" className="underline underline-offset-2"
        onClick={() => document.getElementById("video-knowledge-destinations")?.focus()}>Go to sharing options</button></> : null}</p>
    <div role="status" aria-atomic="true" className={status ? "space-y-1 rounded-md bg-form-soft p-3 text-sm" : "sr-only"}>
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
        {current.points.length > 0 ? <p className="text-muted-foreground">
          {current.points.length} {current.points.length === 1 ? "key point" : "key points"} found{active ? " so far" : ""}
        </p> : null}
        {current.stale ? <p className="text-muted-foreground">These results use an earlier version of the saved text.</p> : null}
      </> : null}
    </div>
    {requestError ? <p role="alert" className="break-words text-sm text-destructive">
      {sameRequest ? "Studio could not confirm the request. Retry to check the same request." : requestError}
    </p> : null}
    {canStart && input ? <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        {inputs.length > 1 ? <label className="flex w-full min-w-0 flex-wrap items-center gap-2 text-sm sm:w-auto">
          <span>Read from</span>
          <select value={inputKey(input)} disabled={busy || sameRequest || readError}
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
          aria-disabled={busy || readError} aria-describedby={consentId} onClick={() => void findPoints()}>{action}</Button>
        {requestError && retryPart && !sameRequest ? <Button type="button" variant="outline" size="sm" className="min-h-11"
          aria-describedby={consentId} onClick={() => { actionRef.current?.focus(); void findPoints(true); }}>Read all parts again</Button> : null}
      </div>
      <p id={consentId} className="text-xs text-muted-foreground">
        {readDescription(input)} Uses the AI subscription on your paired Mac.
      </p>
    </div> : canStart && !readError ? <p className="text-sm text-muted-foreground">Save a transcript or video description to find key points.</p> : null}
    {readError || (waiting && slow) ? <Button type="button" variant="outline" size="sm" className="min-h-11"
      onClick={() => router.refresh()}>Check progress</Button> : null}
    {current?.points.length ? <TakeawayPoints key={current.id} points={current.points} videoId={videoId} live={active} /> : null}
    {showEarlier && earlier ? <>
      <h4 className="text-sm font-medium">Key points from the previous read</h4>
      <TakeawayPoints points={earlier.points} videoId={videoId} />
    </> : null}
    {children}
  </section>;
}
