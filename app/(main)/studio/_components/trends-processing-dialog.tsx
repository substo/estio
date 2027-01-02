"use client";

import { DEVICE_ROUTES } from "@/lib/settings/device-routes";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { FormButton } from "@/components/form/button";
import { FormDialog } from "@/components/form/overlays";
import type { ProcessingConfirmation, ProcessingIntent, ProcessingPlan, ProcessingRoute, ProcessingRouteOption } from "@/lib/studio/trends/processing-policy";
import { trendsApi } from "./trends-api";

type Plan = Extract<ProcessingPlan, { enabled: true }>;
type SummaryAction = Plan["actions"]["summarizeTranscript"];

type ProcessingRequest = {
  expectedVersion: number;
  requestId: string;
  confirmRights: true;
  route: ProcessingRoute;
  evidence:
    | { type: "saved_transcript"; recordId: string; recordVersion: number; evidenceVersion: string }
    | { type: "paste_transcript"; recordId: string | null; recordVersion: number | null; transcript: string };
};

export type ProcessingRecovery = { body: ProcessingRequest; mac: string };

const PLAN_BLOCKED: Record<NonNullable<SummaryAction["reason"]>, string> = {
  post_required: "Choose a post to summarize a transcript.",
  source_unavailable: "Restore the Library source before requesting a summary.",
  evidence_pending: "Library is working on this source. Refresh status when that work finishes.",
  mac_route_unavailable: "Pair your Mac and enable a Codex or Claude summary route in its setup.",
};

const READINESS: Record<ProcessingRouteOption["readiness"], string> = {
  ready: "Ready to summarize",
  mac_offline: "This request waits for the selected Mac to reconnect.",
  mac_unavailable: "This request waits until the selected Mac can process it.",
  subscription_unavailable: "Subscription unavailable. The request will wait for sign-in or capacity.",
};

const STATES: Record<ProcessingIntent["state"], string> = {
  queued: "Queued for the selected Mac",
  waiting_for_mac: "Waiting for the selected Mac",
  waiting_for_subscription: "Waiting for the selected subscription",
  waiting_for_evidence: "Waiting for Library work",
  running: "Summarizing on the selected Mac",
  ready: "Summary ready",
  failed: "Processing failed",
  stopped: "Processing stopped",
};

const REASONS: Record<NonNullable<ProcessingIntent["reason"]>, string> = {
  summary_execution_uncertain: "The result from the Mac could not be confirmed. Studio will not run this request again.",
  evidence_changed: "The Library evidence changed.",
  authority_changed: "The original account can no longer run this request.",
  processing_disabled: "Trends processing is off.",
  trends_disabled: "Trends is off.",
  evidence_pending: "Library is working on the transcript or summary.",
  route_unavailable: "The selected summary route is unavailable.",
  mac_revoked: "The selected Mac was disconnected.",
  job_failed: "The Mac did not complete the summary.",
  job_stopped: "The request ended before completion.",
  mac_offline: "The selected Mac is offline.",
  mac_unavailable: "The selected Mac is paused or unavailable.",
  subscription_unavailable: "The selected subscription needs sign-in or capacity.",
};

const subscription = (route: ProcessingRoute) => route.kind === "device_codex" ? "Codex" : "Claude Code";
const model = (route: ProcessingRoute) => route.model ?? "Native default";
const routeKey = (route: ProcessingRoute) => JSON.stringify([route.deviceId, route.kind, route.model]);

export function TrendsProcessingDialog({ locationId, contenderId, tenantWord, recovery, onRecovery, onImported, onConflict, disabled }: {
  locationId: string; contenderId: string; tenantWord: string; recovery?: ProcessingRecovery;
  onRecovery: (request: ProcessingRecovery, unresolved: boolean) => void;
  onImported: (result: ProcessingConfirmation) => void;
  onConflict: () => void;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  return <FormDialog open={open} onOpenChange={setOpen} wide title="Import and process"
    description="Use a transcript to request a Library summary."
    trigger={<FormButton disabled={disabled} aria-haspopup="dialog">{recovery ? "Recover processing request" : "Import and process"}</FormButton>}>
    {open ? <ProcessingForm locationId={locationId} contenderId={contenderId} tenantWord={tenantWord} recovery={recovery}
      onRecovery={onRecovery} onImported={onImported} onConflict={onConflict} /> : null}
  </FormDialog>;
}

function ProcessingForm({ locationId, contenderId, tenantWord, recovery, onRecovery, onImported, onConflict }: {
  locationId: string; contenderId: string; tenantWord: string; recovery?: ProcessingRecovery;
  onRecovery: (request: ProcessingRecovery, unresolved: boolean) => void;
  onImported: (result: ProcessingConfirmation) => void;
  onConflict: () => void;
}) {
  const path = `contenders/${contenderId}/processing`;
  const [plan, setPlan] = useState<ProcessingPlan | null>(null);
  const [receipt, setReceipt] = useState<ProcessingIntent | null>(null);
  const [transcript, setTranscript] = useState("");
  const [routeId, setRouteId] = useState("");
  const [rights, setRights] = useState(false);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [readError, setReadError] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [notice, setNotice] = useState("");
  const [moveFocus, setMoveFocus] = useState(false);
  const status = useRef<HTMLParagraphElement>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    setRights(false);
    setReadError("");
    setPlan(null);
    const result = await trendsApi<ProcessingPlan>(locationId, path);
    if (result.ok && typeof result.data?.enabled === "boolean") {
      setPlan(result.data);
      setReceipt(null);
      setRouteId("");
    } else {
      setReadError(result.ok ? "Processing status is unavailable." : result.error.replace(/\bLocation\b/g, tenantWord));
    }
    setLoading(false);
  }, [locationId, path, tenantWord]);

  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => {
    if (moveFocus && !loading && !sending) {
      status.current?.focus({ preventScroll: true });
      status.current?.scrollIntoView({ block: "nearest" });
      setMoveFocus(false);
    }
  }, [moveFocus, loading, sending]);

  const current = plan?.enabled ? plan : null;
  const summary = current?.actions.summarizeTranscript;
  const route = summary?.routes.find(option => routeKey(option) === routeId);
  const source = current?.source;
  const saved = summary?.evidenceModes[0] === "saved_transcript";
  const intent = current?.intent ?? receipt;
  const hasRequest = intent?.evidenceCurrent === true;
  const intentMac = intent && (summary?.routes.find(option => routeKey(option) === routeKey(intent.selectedRoute))?.deviceLabel
    ?? `Mac ending ${intent.selectedRoute.deviceId.slice(-8)}`);
  const canSubmit = Boolean(current && summary?.allowed && route && !hasRequest && rights && (saved || transcript.trim()));

  async function send(request: ProcessingRecovery) {
    setSending(true);
    setSubmitError("");
    setNotice("");
    onRecovery(request, true);
    const result = await trendsApi<ProcessingConfirmation>(locationId, path, { method: "POST", body: request.body });
    setSending(false);
    setMoveFocus(true);
    if ((result.ok && !result.data?.intent) || (!result.ok && (result.status === 0 || result.status >= 500))) {
      setSubmitError("Studio could not confirm the response. Retry the same request to recover its result.");
      return;
    }
    onRecovery(request, false);
    setRights(false);
    if (result.ok) {
      setTranscript("");
      setReceipt(result.data.intent);
      setNotice(result.data.reused ? "Studio found the saved processing request." : "Studio saved the source and processing request.");
      onImported(result.data);
      await reload();
      return;
    }
    setSubmitError(result.error.replace(/\bLocation\b/g, tenantWord));
    if (result.status === 409) onConflict();
    if (result.status === 409 || result.status === 403 || result.status === 404) await reload();
  }

  function confirm() {
    if (!current || !route || !canSubmit || sending || recovery) return;
    const evidence = source?.evidenceVersion
      ? { type: "saved_transcript" as const, recordId: source.recordId, recordVersion: source.recordVersion, evidenceVersion: source.evidenceVersion }
      : { type: "paste_transcript" as const, recordId: source?.recordId ?? null, recordVersion: source?.recordVersion ?? null, transcript: transcript.trim() };
    const { deviceId, kind, model } = route;
    void send({ mac: route.deviceLabel, body: {
      expectedVersion: current.expectedVersion, requestId: crypto.randomUUID(), confirmRights: true, route: { deviceId, kind, model }, evidence,
    } });
  }

  const busy = loading || sending;
  const review = current?.actions.reviewSource.href;
  const sourceLink = current && (intent?.recordId === source?.recordId && intent?.sourceAvailable === false ? null
    : review || (intent?.sourceAvailable ? `/studio/library/${intent.recordId}` : null));
  return <div className="grid gap-4">
    <p ref={status} tabIndex={-1} role="status" className="fm-body empty:hidden">
      {loading ? "Checking processing status…" : notice || (!plan && readError ? "Status unavailable." : plan?.enabled === false ? `Processing is off for this ${tenantWord}.` : submitError ? "Review the processing request." : "")}
    </p>
    {readError ? <p role="alert" className="trends-error">{readError}</p> : null}
    {submitError ? <p role="alert" className="trends-error">{submitError}</p> : null}
    {recovery ? <section className="grid gap-2" aria-label="Recover confirmation">
      <p className="fm-body">Retry the confirmation for {recovery.body.evidence.type === "saved_transcript" ? "the saved transcript" : "the pasted transcript"}.</p>
      <p className="fm-meta break-words">{recovery.mac} · {subscription(recovery.body.route)} · {model(recovery.body.route)} · Personal subscription</p>
      <div><FormButton variant="primary" loading={sending} disabled={loading} onClick={() => void send(recovery)}>Retry same request</FormButton></div>
    </section> : null}
    {intent ? <section aria-label="Summary status" className="grid gap-1">
      <h3 className="fm-h3">{intent.state === "ready" && (!current || !intent.evidenceCurrent) ? "Previous summary" : STATES[intent.state]}</h3>
      <p className="fm-meta break-words">{intentMac} · {subscription(intent.selectedRoute)} · {model(intent.selectedRoute)} · Personal subscription</p>
      <p className="fm-body">{!current ? "Refresh to check the current evidence."
        : !intent.sourceAvailable ? "The Library source is unavailable."
        : intent.evidenceCurrent ? "This request uses the current transcript." : "This request used an earlier version of the evidence."}</p>
      {intent.reason ? <p className="fm-meta">{REASONS[intent.reason]}</p> : null}
    </section> : null}
    {current && summary ? <>
      {summary.reason ? <div className="grid gap-1"><p className="fm-body">{PLAN_BLOCKED[summary.reason]}</p>
        {summary.reason === "mac_route_unavailable" ? <Link prefetch={false} href={DEVICE_ROUTES.computer} className="fm-link">Open computer settings</Link> : null}
      </div> : null}
      {summary.allowed && !hasRequest && !recovery ? <form className="grid gap-3" onSubmit={event => { event.preventDefault(); confirm(); }}>
        {saved ? <p className="fm-body">Use the current Library transcript and any saved correction.</p>
          : <label className="grid gap-1">Paste a transcript
            <textarea className="fm-field resize-y" rows={4} maxLength={summary.maxPasteCharacters} value={transcript}
              onChange={event => { setTranscript(event.target.value); setRights(false); }} />
          </label>}
        <p className="fm-meta">The summary uses up to {summary.maxEvidenceCharacters.toLocaleString("en")} characters.</p>
        <label className="grid gap-1">Mac, subscription and model
          <select className="fm-field" value={routeId} onChange={event => { setRouteId(event.target.value); setRights(false); }}>
            <option value="">Choose a Mac and subscription</option>
            {summary.routes.map(option => <option key={routeKey(option)} value={routeKey(option)}>
              {option.deviceLabel} · {subscription(option)} · {model(option)}
            </option>)}
          </select>
        </label>
        {route ? <p role="status" className="fm-meta">{READINESS[route.readiness]}</p> : null}
        <p className="fm-meta">Funding uses your personal subscription on the selected Mac. Paid API use is off for this request.</p>
        <label className="fm-check">
          <input type="checkbox" checked={rights} onChange={event => setRights(event.target.checked)} />
          I have the right to use this transcript for this summary.
        </label>
        <div><FormButton type="submit" variant="primary" disabled={!canSubmit || busy}>Confirm and request summary</FormButton></div>
      </form> : null}
      {current.actions.linkedMedia.allowed === false && current.actions.authorizedUpload.route === "requester_paired_mac_local_transcription" ? (
        <details className="grid gap-2">
          <summary className="fm-link cursor-pointer">Get a transcript from authorized footage</summary>
          <p className="fm-body">Trends cannot download the linked media. Use Edit → Add footage in Content to upload a video you have the right to transcribe.</p>
          <p className="fm-body">Save a script to open Storyboard. Use Transcribe on my Mac when available. Copy the text from Details → Footage transcripts.</p>
          <p className="fm-meta">Completing a Content upload queues hosted transcription. That job uses this {tenantWord}’s OpenAI key when configured.</p>
          <Link prefetch={false} className="fm-link" href={current.actions.authorizedUpload.href} target="_blank" rel="noopener noreferrer">
            Open Content<span className="fm-sr"> (opens in a new tab)</span>
          </Link>
        </details>
      ) : null}
    </> : null}
    <div className="flex flex-wrap items-center gap-3">
      {sourceLink ? <Link prefetch={false} className="fm-link" href={sourceLink}>Open source</Link> : null}
      {sourceLink && source?.reference && !source.archived && !source.evidenceVersion && current?.actions.pasteTranscript.href
        ? <Link prefetch={false} className="fm-link" href={current.actions.pasteTranscript.href}>Paste in Library</Link> : null}
      {sourceLink && source?.reference && !source.archived && current?.actions.knowledgeReview.href
        ? <Link prefetch={false} className="fm-link" href={current.actions.knowledgeReview.href}>Review Knowledge in Library</Link> : null}
      {plan?.enabled !== false || recovery ? <FormButton size="sm" aria-disabled={busy} onClick={() => { if (!busy) void reload(); }}>Refresh status</FormButton> : null}
    </div>
  </div>;
}
