"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { FormButton, formButtonClass } from "@/components/form/button";
import { FormDialog } from "@/components/form/overlays";
import type { ContenderDetail, ContenderItem, ContenderState } from "@/lib/studio/trends/inbox-service";
import type { RecommendationExplanation } from "@/lib/studio/trends/ranking/recommendations";
import { TrendsEvidence } from "./trends-evidence";
import { TrendsFeedback } from "./trends-feedback";
import { trendsApi } from "./trends-api";
import { TrendsProcessingDialog, type ProcessingRecovery } from "./trends-processing-dialog";
import {
  creatorName, DISMISS_REASONS, formatLabel, languageLabel, originAction, originLabel, platformLabel, relativeTime, stateLabel, urlHostPath,
} from "./trends-presentation";

export const CONFLICT_TEXT = "A teammate changed this. The latest state is shown.";
type Pending = "shortlist" | "dismiss" | "restore" | "import" | null;

const withReview = (item: ContenderItem, state: string, version: number): ContenderItem => ({ ...item, review: { ...item.review, state: state as ContenderState, version } });

/**
 * The card detail Dialog. Nothing is fetched until it opens. The original link opens in a new tab.
 * Decisions update the card in place (the parent keeps list order). Import link saves one Library source and starts no work.
 */
export function TrendsDetailDialog({ locationId, tenantWord, processingEnabled, item, recommendation, onClose, onChange, onDismissed, onCloseFocus }: {
  locationId: string; item: ContenderItem | null; onClose: () => void;
  tenantWord: string; processingEnabled: boolean;
  recommendation: RecommendationExplanation | null;
  /** The card changed (decision, import, or the latest state after a conflict). */
  onChange: (item: ContenderItem) => void;
  /** A dismiss succeeded: the parent closes the dialog and offers an inline Undo. */
  onDismissed: (item: ContenderItem) => void;
  /** Focus goes back to the active card. Return true when it did. */
  onCloseFocus: (id: string) => boolean;
}) {
  const primary = useRef<HTMLElement | null>(null);
  const lastId = useRef<string | null>(null);
  // Keep the exact confirmation across dialog closures. Keep pasted text in this page's memory only.
  const [recoveries, setRecoveries] = useState<Record<string, ProcessingRecovery>>({});
  if (item) lastId.current = item.id;
  return <FormDialog open={Boolean(item)} onOpenChange={next => { if (!next) onClose(); }} wide
    title={item ? creatorName(item) : "Link"} description={item ? `${platformLabel(item.platform)} ${formatLabel(item.format).toLowerCase()} · ${urlHostPath(item.canonicalUrl)}` : undefined}
    initialFocus={primary}
    onCloseAutoFocus={event => { if (lastId.current && onCloseFocus(lastId.current)) event.preventDefault(); }}>
    {item ? <DetailBody key={item.id} locationId={locationId} tenantWord={tenantWord} processingEnabled={processingEnabled}
      recovery={recoveries[item.id]} onRecovery={(request, unresolved) => setRecoveries(current => {
        if (!unresolved && current[item.id]?.body.requestId !== request.body.requestId) return current;
        const updated = { ...current };
        if (unresolved) updated[item.id] = request;
        else delete updated[item.id];
        return updated;
      })} item={item} recommendation={recommendation} primary={primary} onChange={onChange} onDismissed={onDismissed} /> : null}
  </FormDialog>;
}

function DetailBody({ locationId, tenantWord, processingEnabled, recovery, onRecovery, item, recommendation, primary, onChange, onDismissed }: {
  locationId: string; item: ContenderItem; recommendation: RecommendationExplanation | null; primary: { current: HTMLElement | null };
  tenantWord: string; processingEnabled: boolean; recovery?: ProcessingRecovery; onRecovery: (request: ProcessingRecovery, unresolved: boolean) => void;
  onChange: (item: ContenderItem) => void; onDismissed: (item: ContenderItem) => void;
}) {
  const [detail, setDetail] = useState<ContenderDetail | null>(null);
  const [detailError, setDetailError] = useState("");
  const [pending, setPending] = useState<Pending>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reason, setReason] = useState("");
  const current = useRef(item);
  current.current = item;
  const id = item.id;
  const root = useRef<HTMLDivElement>(null);
  const wasPending = useRef(false);

  const loadDetail = useCallback(async () => {
    const result = await trendsApi<{ contender: ContenderDetail }>(locationId, `contenders/${id}`);
    if (result.ok) { setDetail(result.data.contender); setDetailError(""); return result.data.contender; }
    setDetailError(result.error);
    return null;
  }, [locationId, id]);
  useEffect(() => { void loadDetail(); }, [loadDetail]);

  /** A 409 carries the current state. Apply it, say so, and reload the full card (an import adds a source id). */
  async function conflict(failure: { current?: { state?: string; version: number } }) {
    if (failure.current?.state) onChange(withReview(current.current, failure.current.state, failure.current.version));
    setNotice(CONFLICT_TEXT);
    const fresh = await loadDetail();
    if (fresh) onChange(fresh);
  }

  async function decide(action: "shortlist" | "dismiss" | "restore") {
    setPending(action); setError(""); setNotice("");
    const result = await trendsApi<{ state: string; version: number; item: ContenderItem | null }>(locationId, `contenders/${id}/decision`, {
      method: "POST", body: { action, expectedVersion: current.current.review.version, reason: action === "dismiss" && reason ? reason : null },
    });
    setPending(null);
    if (result.ok) {
      const updated = result.data.item ?? withReview(current.current, result.data.state, result.data.version);
      onChange(updated);
      if (action === "dismiss") { onDismissed(updated); return; }
      void loadDetail();
      return;
    }
    if (result.status === 409) { await conflict(result); return; }
    setError(result.error);
  }

  async function importLink() {
    setPending("import"); setError(""); setNotice("");
    const result = await trendsApi<{ recordId: string; reused: boolean; state: string; version: number; item: ContenderItem | null }>(locationId, `contenders/${id}/import`, {
      method: "POST", body: { expectedVersion: current.current.review.version },
    });
    setPending(null);
    if (result.ok) {
      const base = result.data.item ?? withReview(current.current, result.data.state, result.data.version);
      onChange({ ...base, review: { ...base.review, sourceRecordId: base.review.sourceRecordId ?? result.data.recordId, sourceAvailable: true } });
      setNotice(result.data.reused ? "This link was already in Imported. The existing source is linked below." : "Imported. This link is now a source in Imported. Nothing was transcribed or summarized.");
      void loadDetail();
      return;
    }
    if (result.status === 409) { await conflict(result); return; }
    setError(result.error);
  }

  // The action that was just pressed can disappear (Shortlist, Import). Keep focus inside the dialog, on the first available action.
  useEffect(() => {
    if (pending) { wasPending.current = true; return; }
    if (!wasPending.current) return;
    wasPending.current = false;
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !root.current?.contains(active) || active.hasAttribute("disabled")) primary.current?.focus();
  });

  const { review } = item;
  const busy = pending !== null;
  const canShortlist = review.state === "new" || review.state === "dismissed";
  const canDismiss = review.state === "new" || review.state === "shortlisted";
  const canUndo = review.state === "shortlisted" || review.state === "dismissed";
  const canImport = review.state === "new" || review.state === "shortlisted" || review.state === "dismissed" || (review.state === "imported" && !review.sourceAvailable);
  const hasSource = review.state === "imported" && review.sourceAvailable && review.sourceRecordId;
  // The first available action takes initial focus.
  const first = canShortlist ? "shortlist" : canImport ? "import" : hasSource ? "source" : "original";
  const focusRef = (name: string) => (node: HTMLElement | null) => { if (first === name) primary.current = node; };
  const originItem = detail ?? item;
  const foundByMonitor = originItem.provenance === "scheduled_monitor";
  const origin = originLabel(originItem.originSummary);
  const processing = (processingEnabled || recovery) && item.linkKind === "post" ? (
    <TrendsProcessingDialog locationId={locationId} contenderId={id} tenantWord={tenantWord} disabled={busy}
      recovery={recovery} onRecovery={onRecovery}
      onImported={result => {
        if (current.current.review.version <= result.version) {
          const updated = withReview(current.current, result.state, result.version);
          onChange({ ...updated, review: { ...updated.review, sourceRecordId: result.recordId, sourceAvailable: result.intent.sourceAvailable } });
        }
        void loadDetail().then(fresh => { if (fresh) onChange(fresh); });
      }}
      onConflict={() => { void loadDetail().then(fresh => { if (fresh) onChange(fresh); }); }} />
  ) : null;
  return <div ref={root} className="grid gap-4">
    <div><a ref={focusRef("original")} href={item.canonicalUrl} target="_blank" rel="noopener noreferrer" className={formButtonClass({ variant: "secondary" })}>
      Open original post <ArrowUpRight aria-hidden="true" /><span className="fm-sr"> (opens in a new tab)</span></a></div>
    <dl className="trends-facts">
      <dt>Platform</dt><dd>{platformLabel(item.platform)} · {formatLabel(item.format)}</dd>
      <dt>Creator</dt><dd>{creatorName(item)}</dd>
      <dt>Link</dt><dd>{urlHostPath(item.canonicalUrl)}</dd>
      <dt>Added</dt><dd>{foundByMonitor ? "by monitoring" : `by ${originItem.createdBy ?? "a teammate"}`} · <time dateTime={originItem.createdAt} suppressHydrationWarning>{relativeTime(originItem.createdAt)}</time>
        {origin && (!foundByMonitor || originItem.originSummary.latest !== "monitor") ? ` · ${origin}` : ""}</dd>
      <dt>State</dt><dd>{stateLabel(review.state)}{review.decidedBy ? ` · by ${review.decidedBy}` : ""}{review.dismissReason ? ` · ${review.dismissReason.replace("_", " ")}` : ""}</dd>
      {item.topic ? <><dt>Topic</dt><dd>{item.topic}</dd></> : null}
      {item.language ? <><dt>Language</dt><dd>{languageLabel(item.language)}</dd></> : null}
      {item.market ? <><dt>Market</dt><dd>{item.market}</dd></> : null}
    </dl>
    {recommendation ? <section aria-label="Recommendation evidence"><TrendsEvidence evidence={recommendation} /></section>
      : <p className="fm-meta">{!foundByMonitor && !originItem.originSummary.hasMonitor
        ? "No observations yet. This link was added by hand."
        : "No comparison is available in this list. It may need more current, permitted observations."}</p>}
    {detailError ? <p className="trends-error" role="alert">Details could not load. {detailError} <button type="button" className="fm-link" onClick={() => void loadDetail()}>Try again</button></p> : null}
    {detail?.origins.length ? <section aria-label="Where this link came from" className="grid gap-1">
      <h3 className="fm-h4">Origins</h3>
      <ul className="trends-history">{detail.origins.map((entry, index) => <li key={index}>{originAction(entry.origin)}{entry.origin === "monitor" ? "" : ` by ${entry.actorName ?? "a teammate"}`} · <span suppressHydrationWarning>{relativeTime(entry.createdAt)}</span></li>)}</ul>
    </section> : null}
    {detail?.events.length ? <section aria-label="Review history" className="grid gap-1">
      <h3 className="fm-h4">Review history</h3>
      <ul className="trends-history">{detail.events.map((entry, index) => <li key={index}>{entry.action.replace("_", " ")}: {entry.fromState ? `${entry.fromState} to ` : ""}{entry.toState}{entry.reason ? ` (${entry.reason.replace("_", " ")})` : ""} · {entry.actorName ?? "a teammate"} · <span suppressHydrationWarning>{relativeTime(entry.createdAt)}</span></li>)}</ul>
    </section> : null}
    <div role="status" aria-live="polite" className="grid gap-2">
      {notice ? <p className="fm-meta" style={{ color: "var(--form-ink)" }}>{notice}</p> : null}
    </div>
    {error ? <p className="trends-error" role="alert">{error}</p> : null}
    {canShortlist || canDismiss || canUndo ? <div className="trends-decision">
      {canShortlist ? <FormButton ref={focusRef("shortlist")} variant="primary" loading={pending === "shortlist"} disabled={busy} onClick={() => void decide("shortlist")}>Shortlist</FormButton> : null}
      {canDismiss ? <>
        <select aria-label="Reason for dismissing (optional)" className="fm-field" style={{ width: "auto" }} value={reason} onChange={event => setReason(event.target.value)} disabled={busy}>
          {DISMISS_REASONS.map(option => <option key={option.value} value={option.value}>{option.value ? option.label : "Reason (optional)"}</option>)}
        </select>
        <FormButton loading={pending === "dismiss"} disabled={busy} onClick={() => void decide("dismiss")}>Dismiss</FormButton>
      </> : null}
      {canUndo ? <FormButton variant="ghost" loading={pending === "restore"} disabled={busy} onClick={() => void decide("restore")}>Undo</FormButton> : null}
    </div> : null}
    {canImport || hasSource || processing ? <div className="grid gap-1">
      <div className="trends-actions">
        {canImport ? <FormButton ref={focusRef("import")} variant={canShortlist ? "secondary" : "primary"}
          loading={pending === "import"} disabled={busy} onClick={() => void importLink()}>Import link</FormButton> : null}
        {hasSource ? <Link prefetch={false} ref={focusRef("source")} href={`/studio/library/${review.sourceRecordId}`}
          className={formButtonClass({ variant: "primary" })}>Open source</Link> : null}
        {processing}
      </div>
      {canImport ? <p className="fm-meta">{review.state === "imported" ? "The source was removed. Importing again creates a new source." : "Import link saves one source in Imported."} Nothing is transcribed or summarized.</p> : null}
      {hasSource ? <p className="fm-meta">This link is in Imported{review.sourceArchived ? " (archived)" : ""}.</p> : null}
    </div> : null}
    <TrendsFeedback locationId={locationId} contenderId={id} reviewVersion={review.version} reloadReview={async () => {
      const fresh = await loadDetail();
      if (fresh) onChange(fresh);
    }} />
  </div>;
}
