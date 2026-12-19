"use client";

import { useRef, useState, type MouseEvent } from "react";
import Link from "next/link";
import { FormButton } from "@/components/form/button";
import { FormDialog } from "@/components/form/overlays";
import type { RecommendationPattern } from "@/lib/studio/trends/ranking/recommendations";
import type { RankingPatternSplitCommand, RankingPatternSplitResponse } from "@/lib/studio/trends/ranking/patterns-service";
import { trendsApi } from "./trends-api";
import { formatLabel, platformLabel } from "./trends-presentation";

const REASONS: Record<RecommendationPattern["reason"], string> = {
  share_increased: "More creators in the same comparison group are using this topic.",
  insufficient_creators: "Too few independent creators used this topic.",
  insufficient_panel_coverage: "Too few active creators overlap across the five windows.",
  zero_baseline: "The comparison group did not use this topic in the earlier windows.",
  sparse_baseline: "Too few earlier windows have examples for a share comparison.",
  insufficient_panel_support: "Too few creators from the comparison group used this topic.",
  below_share_threshold: "The share in the comparison group is below the trend threshold.",
};
const percent = (value: number) => `${Math.round(value * 100)}%`;
const dateLabel = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const postLabel = (index: number, date: string) => `Supporting post ${index + 1} · ${dateLabel(date)} UTC`;

export function TrendsPatterns({ patterns, locationId, postHref, onOpen, onReload, onReturnFocus }: {
  patterns: RecommendationPattern[];
  locationId: string;
  postHref: (id: string) => string;
  onOpen: (event: MouseEvent<HTMLAnchorElement>, id: string) => void;
  onReload: (notice: string) => void;
  onReturnFocus: () => void;
}) {
  if (!patterns.length) return null;
  return <section aria-label="Patterns" className="grid min-w-0 gap-2">
    <h2 className="fm-h3">Patterns</h2>
    <ul className="trends-list">
      {patterns.map(pattern => <PatternCard key={`${pattern.id}:${pattern.window.endInclusive}`} {...{ pattern, locationId, postHref, onOpen, onReload, onReturnFocus }} />)}
    </ul>
  </section>;
}

function PatternCard({ pattern, locationId, postHref, onOpen, onReload, onReturnFocus }: {
  pattern: RecommendationPattern;
  locationId: string;
  postHref: (id: string) => string;
  onOpen: (event: MouseEvent<HTMLAnchorElement>, id: string) => void;
  onReload: (notice: string) => void;
  onReturnFocus: () => void;
}) {
  const support = pattern.posts.filter(post => post.countsTowardCreatorTotal);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const select = useRef<HTMLSelectElement>(null);
  const reloading = useRef(false);
  return <li className="trends-pattern fm-panel">
    <h3 className="fm-h4">{pattern.topic}</h3>
    <p className="fm-meta">{pattern.kind === "trend" ? "Growing pattern" : "New pattern"} · {platformLabel(pattern.platform)} · {formatLabel(pattern.format)}
      {pattern.market ? ` · ${pattern.market}` : ""}</p>
    <p className="fm-body">{REASONS[pattern.reason]}</p>
    {pattern.kind === "trend" && pattern.shareMultiple !== null && pattern.currentPanelShare !== null && pattern.baselinePanelShare !== null
      ? <p className="fm-meta">{Number(pattern.shareMultiple.toFixed(2))}× usual share · {percent(pattern.currentPanelShare)} now · {percent(pattern.baselinePanelShare)} before</p> : null}
    <p className="fm-meta"><strong>{pattern.creatorCount} independent creators in 72 hours</strong> · {pattern.window.activeCreators} active accounts
      · Through <time dateTime={pattern.window.endInclusive} title={pattern.window.endInclusive}>{dateLabel(pattern.window.endInclusive)} UTC</time></p>
    <p className="fm-meta">{pattern.coverage.stablePanelCreators} accounts active in all five windows · {percent(pattern.coverage.currentPanelCoverage)} of current active accounts</p>
    <details className="fm-details">
      <summary>Prior-window coverage</summary>
      <ul className="trends-history">{pattern.coverage.windows.slice(0, -1).map(window => <li key={window.endInclusive}>
        {dateLabel(window.startExclusive)} to {dateLabel(window.endInclusive)} UTC · {window.activeCreators} active · {window.panelCreatorsUsingPattern} in the comparison group used this topic
      </li>)}</ul>
    </details>
    <ul className="trends-history" aria-label="Independent supporting posts">
      {support.map((post, index) => <li key={post.contenderId}><Link className="fm-link" prefetch={false}
        aria-label={`${pattern.topic} · ${postLabel(index, post.publishedAt)}`}
        href={postHref(post.contenderId)} onClick={event => onOpen(event, post.contenderId)}>{postLabel(index, post.publishedAt)}</Link></li>)}
    </ul>
    <FormDialog open={open} onOpenChange={setOpen} title="Split pattern"
      description={`Remove one example from the “${pattern.topic}” pattern. The post stays in the inbox.`}
      initialFocus={select}
      onCloseAutoFocus={event => {
        if (reloading.current || !trigger.current?.isConnected) {
          event.preventDefault();
          onReturnFocus();
        }
      }}
      trigger={<FormButton ref={trigger} variant="secondary" size="sm">Split pattern</FormButton>}>
      {open ? <SplitForm locationId={locationId} pattern={pattern} select={select} onDone={notice => {
        reloading.current = true;
        setOpen(false);
        onReload(notice);
      }} /> : null}
    </FormDialog>
  </li>;
}

function SplitForm({ locationId, pattern, select, onDone }: {
  locationId: string;
  pattern: RecommendationPattern;
  select: { current: HTMLSelectElement | null };
  onDone: (notice: string) => void;
}) {
  const support = pattern.posts.filter(post => post.countsTowardCreatorTotal);
  const related = pattern.posts.filter(post => !post.countsTowardCreatorTotal);
  const [selected, setSelected] = useState("");
  const [retry, setRetry] = useState<RankingPatternSplitCommand | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function split() {
    const body = retry ?? {
      action: "split", patternId: pattern.id, contenderId: selected, asOf: pattern.window.endInclusive, idempotencyKey: crypto.randomUUID(),
    } satisfies RankingPatternSplitCommand;
    setPending(true);
    setError("");
    const result = await trendsApi<RankingPatternSplitResponse>(locationId, "patterns/split", { method: "POST", body });
    setPending(false);
    if (result.ok) onDone("Pattern split saved.");
    else if (result.status === 409 || result.status === 403 || result.status === 404) onDone("This pattern changed. Trends reloaded the current results.");
    else {
      setRetry(result.status === 0 || result.status >= 500 ? body : null);
      setError(result.error);
    }
  }
  return <form className="grid gap-3" onSubmit={event => { event.preventDefault(); void split(); }}>
    <label className="grid gap-1">
      <span className="fm-meta">Example to split</span>
      <select ref={select} className="fm-field" required value={selected} disabled={pending || Boolean(retry)} onChange={event => setSelected(event.target.value)}>
        <option value="">Choose an example</option>
        {support.map((post, index) => <option key={post.contenderId} value={post.contenderId}>{postLabel(index, post.publishedAt)}</option>)}
        {related.map((post, index) => <option key={post.contenderId} value={post.contenderId}>Related post {index + 1} · {dateLabel(post.publishedAt)} UTC</option>)}
      </select>
    </label>
    {error ? <p className="trends-error" role="alert">{error}</p> : null}
    <div><FormButton type="submit" variant="primary" loading={pending} disabled={!selected}>{retry ? "Retry split" : "Split selected post"}</FormButton></div>
  </form>;
}
