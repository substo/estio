"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type SyntheticEvent, type ReactNode } from "react";
import { MessageSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import { readingBulletText, type ReadingLevelBullet } from "@/lib/studio/knowledge-reading-levels-policy";
import type { KnowledgeBulletCitation, KnowledgeFreshness, KnowledgeScreenEvidence } from "@/lib/studio/knowledge-screens-data";
import { EvidenceQuote, linkClass } from "../../screen-ui";
import { EvidenceLink, restoreEvidenceFocus } from "../../evidence/evidence-link";
import { ReadingBulletText } from "../../reading-bullet";
import { useOptionalKnowledgeChatPanel } from "../../../../_components/knowledge-chat-panel";
import { ASK_AI } from "@/lib/branding/ask-ai";
import { subjectUpdatesHref } from "@/lib/studio/knowledge-update-review-policy";
import type { getInlineUpdate } from "@/lib/studio/knowledge-inline-updates";
import { isCascadeActive, type CascadeChain } from "@/lib/studio/knowledge-cascades-policy";
import { useBackoffRefresh } from "../../../../_components/auto-refresh";
import { effectiveReadingLevel } from "@/lib/studio/knowledge-screens-presenter";
import { LevelLink, useReadingLevel } from "./reading-level";
import { CascadeSteps } from "./inline-updates";
import { UpdateReview } from "./update-review";
import { SubjectArtwork } from "../subject-artwork";

type Level = 1 | 2 | 3;
export type OutlineStatus = "Verified" | "Confirmed" | "Unconfirmed" | "Planned";
export type OutlineSection = {
  id: string;
  text: string;
  /** The topic this takeaway belongs to, and its name when the list shows more than one topic. */
  topicId?: string;
  topicLabel?: string;
  headline?: string;
  bullets?: ReadingLevelBullet[];
  bulletCitations?: Record<string, KnowledgeBulletCitation>;
  editor?: ReactNode;
  status?: OutlineStatus;
  freshness?: KnowledgeFreshness;
  evidence?: KnowledgeScreenEvidence[];
  references?: Array<{ path: string; line: number }>;
  href?: string;
  /** A pending update that changes, retires or supports this takeaway. Open it in this topic. */
  pendingUpdateId?: string;
};
export type OutlineTopic = {
  id: string;
  name: string;
  route?: string | null;
  kind?: "page" | "aspect" | null;
  href: string;
  headline?: string;
  learning?: ReactNode;
  bullets: ReadingLevelBullet[];
  status?: OutlineStatus;
  summary?: string;
  children?: OutlineTopic[];
  sections: OutlineSection[];
};

const freshnessLabels = { scheduled: "Scheduled", expired: "Expired", due: "Review due" } as const;

function FactDates({ freshness }: { freshness: KnowledgeFreshness }) {
  const { effectiveFrom, effectiveUntil, confirmedAt, refreshAfter } = freshness;
  return <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
    {effectiveFrom && <div><dt className="inline">Effective from </dt><dd className="inline"><time dateTime={effectiveFrom}>{effectiveFrom}</time></dd></div>}
    {effectiveUntil && <div><dt className="inline">Ends </dt><dd className="inline"><time dateTime={effectiveUntil}>{effectiveUntil}</time></dd></div>}
    <div><dt className="inline">Last confirmed </dt><dd className="inline">{confirmedAt ? <time dateTime={confirmedAt}>{confirmedAt.slice(0, 10)}</time> : "Unknown"}</dd></div>
    {refreshAfter && freshness.state !== "expired" && <div><dt className="inline">Review due </dt><dd className="inline"><time dateTime={refreshAfter}>{refreshAfter.slice(0, 10)}</time></dd></div>}
  </dl>;
}

function statementCitations(bullet: ReadingLevelBullet, targets: OutlineSection["bulletCitations"]) {
  return typeof bullet === "string" ? [] : bullet.citations.flatMap(id => targets?.[id] ?? []);
}

/** Topic and subject layers cite the Statements used to write the summary. */
function summaryCitations(bullet: ReadingLevelBullet): KnowledgeBulletCitation[] {
  return typeof bullet === "string" ? [] : bullet.citations.map(id => ({ kind: "statement", href: `/studio/knowledge/${id}#citations` }));
}

function BulletCitationLinks({ citations, numbers, opener }: {
  citations: KnowledgeBulletCitation[]; numbers: Map<string, number>; opener?: string;
}) {
  const className = "studio-chip knowledge-bullet-citation";
  return citations.map(({ kind, href }) => {
    const number = numbers.get(href);
    return kind === "evidence" && opener
      ? <EvidenceLink key={href} href={href} openerId={`bullet-evidence-${opener}-${href.split("/").at(-1)}`}
        className={className} aria-label={`Open saved evidence ${number}`}>{number}</EvidenceLink>
      : <Link key={href} href={href} className={className} aria-label={`Takeaway ${number}`}>{number}</Link>;
  });
}

const levels = [[1, "Headlines"], [2, "Bullets"], [3, "Full text"]] as const;
export function SubjectOutline({ topicPaths, topicHrefs, locationId, canDecide, updatesToolbar, topicHistory, reviewing, reviewDetail, afterReviewDecision, emptyReview, subjectId, initialCascades, subjectName, headline, overviewBullets, overviewSummary, topics, all, overviewId, targetId, fullBrief, briefControls, overviewEditor, refreshingLevels, filter, footer, emptyFilter }: {
  /** Topic names from the subject root to each topic, read from the topic tree. */
  topicPaths?: Record<string, string[]>;
  /** Where each topic opens. The all-topics list links its topic labels to them. */
  topicHrefs?: Record<string, string>;
  locationId: string;
  canDecide: boolean;
  updatesToolbar?: ReactNode;
  topicHistory?: ReactNode;
  reviewing?: boolean;
  reviewDetail?: Awaited<ReturnType<typeof getInlineUpdate>>;
  afterReviewDecision?: string;
  emptyReview?: string;
  subjectId: string;
  initialCascades: CascadeChain[];
  subjectName: string;
  headline?: string;
  overviewBullets: ReadingLevelBullet[];
  topics: OutlineTopic[];
  all: boolean;
  overviewId?: string;
  targetId?: string;
  overviewSummary?: string;
  briefControls?: ReactNode;
  overviewEditor?: ReactNode;
  refreshingLevels?: boolean;
  fullBrief?: ReactNode;
  filter?: ReactNode;
  footer?: ReactNode;
  emptyFilter?: string;
}) {
  const panel = useOptionalKnowledgeChatPanel();
  const router = useRouter();
  const cascades = initialCascades;
  const activeCascades = cascades.some(isCascadeActive);
  const visibleTakeawayIds = new Set(topics.flatMap(topic => [topic, ...topic.children ?? []]).flatMap(topic => topic.sections.map(section => section.id)));
  const byTakeaway = new Map(cascades.flatMap(chain => chain.insightId && visibleTakeawayIds.has(chain.insightId) ? [[chain.insightId, chain] as const] : []));
  const looseCascades = cascades.filter(chain => !chain.insightId || !byTakeaway.has(chain.insightId));
  const checkCascade = () => router.refresh();
  const { chosen, choose: chooseLevel } = useReadingLevel();
  const level: Level = effectiveReadingLevel(chosen, all);
  const [overrides, setOverrides] = useState<Record<string, Level>>({});
  const [highlight, setHighlight] = useState<{ topic: OutlineTopic; text: string } | null>(null);
  function choose(next: Level) {
    chooseLevel(next);
    setOverrides({});
  }

  const outline = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const topicId = topics[0]?.id;
  const previousView = useRef<{ targetId?: string; topicId?: string; reviewing?: boolean }>(null);
  useEffect(() => {
    const previous = previousView.current;
    previousView.current = { targetId, topicId, reviewing };

    // Evidence Back takes priority over topic navigation and closing Review.
    if (restoreEvidenceFocus(id => {
      const opener = document.getElementById(id);
      return opener && outline.current?.contains(opener) && opener.getClientRects().length ? opener : null;
    })) return;

    if (targetId && (targetId !== previous?.targetId || topicId !== previous?.topicId)) {
      const target = document.getElementById(`knowledge-section-${targetId}`);
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "start" });
    }
    if (previous?.reviewing && !reviewing) heading.current?.focus({ preventScroll: true });
  }, [targetId, topicId, reviewing]);

  useBackoffRefresh(activeCascades || Boolean(refreshingLevels));

  useEffect(() => setOverrides({}), [all]);
  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
        || !(event.target instanceof HTMLElement)
        || event.target.closest("input, textarea, select, [contenteditable], [role=dialog], [role=menu], [data-ask-ai]")) return;
      if (event.key === "1" || event.key === "2" || event.key === "3") {
        event.preventDefault();
        choose(Number(event.key) as Level);
      }
    }
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const overviewText = headline;
  const lines = overviewBullets.map(bullet => ({ text: readingBulletText(bullet), bullet }));
  const hasOverview = Boolean(overviewId && (overviewText || lines.length));
  const active = !all ? topics[0] : undefined;
  const rows = topics.flatMap(topic => [topic, ...topic.children ?? []]).flatMap(topic => topic.sections);
  const overviewCitations = [...new Map(overviewBullets.flatMap(summaryCitations).map(target => [target.href, target])).values()];
  const citationNumbers = new Map<string, number>();
  for (const { href } of [
    ...overviewCitations,
    ...topics.flatMap(topic => topic.bullets.flatMap(summaryCitations)),
    ...rows.flatMap(section => (section.bullets ?? []).flatMap(bullet => statementCitations(bullet, section.bulletCitations))),
  ]) {
    if (!citationNumbers.has(href)) citationNumbers.set(href, citationNumbers.size + 1);
  }
  const shownHighlight = highlight && topics.some(topic => topic.id === highlight.topic.id) ? highlight : null;
  const title = all ? "All topics" : overviewId ? subjectName : active?.name ?? subjectName;
  const lead = overviewId ? overviewText ?? overviewSummary : active?.headline ?? active?.summary;
  const detailBullets = overviewId ? undefined : active?.bullets;
  const anchored = new Set<string>();

  function selectText(event: SyntheticEvent<HTMLElement>, topic: OutlineTopic) {
    const selection = window.getSelection();
    const text = selection?.toString().replace(/\s+/g, " ").trim().slice(0, 500);
    if (!text || !selection?.anchorNode || !selection.focusNode
      || !event.currentTarget.contains(selection.anchorNode) || !event.currentTarget.contains(selection.focusNode)) {
      setHighlight(null);
      return;
    }
    setHighlight({ topic, text });
    panel?.setKnowledgeFocus({ topicId: topic.id, label: topic.name, excerpt: text });
  }

  function statement(section: OutlineSection) {
    const freshness = section.freshness;
    const freshnessLabel = freshness && freshness.state in freshnessLabels
      ? freshnessLabels[freshness.state as keyof typeof freshnessLabels] : null;
    const topic = topics.flatMap(item => [item, ...item.children ?? []]).find(item => item.sections.includes(section)) ?? topics[0];
    const current = overrides[section.id] ?? level;
    const chain = byTakeaway.get(section.id);
    // The section's text, levels and citation targets come from the same head revision.
    const bullets = section.bullets;
    const title = section.headline ?? (section.href ? "Headline not generated yet" : section.text);
    const anchor = targetId && section.topicId === targetId && !anchored.has(targetId) ? targetId : undefined;
    if (anchor) anchored.add(anchor);
    return <li className="kf-statement" key={section.id} id={anchor ? `knowledge-section-${anchor}` : undefined} tabIndex={anchor ? -1 : undefined}
      data-selected={targetId && section.topicId === targetId ? "true" : undefined}
      onMouseUp={event => selectText(event, topic)} onKeyUp={event => {
        if (!event.shiftKey || !event.key.startsWith("Arrow")) return;
        selectText(event, topic);
      }}>
      {section.topicLabel && (all && section.topicId ? <LevelLink href={topicHrefs?.[section.topicId] ?? "#"} className="kf-topic-label hover:underline">{section.topicLabel}</LevelLink>
        : <p className="kf-topic-label">{section.topicLabel}</p>)}
      <div className="kf-headline">
        <span>{title}</span>
        {section.status && <span className="ml-1 mt-1"><StatusBadge status={section.status} /></span>}
        {freshnessLabel && <span className="studio-status">{freshnessLabel}</span>}
        {panel && <Button variant="ghost" size="icon" className="ml-auto size-9 shrink-0 hover:bg-[var(--studio-soft)]" aria-label={`${ASK_AI} about ${section.headline ?? topic.name}`}
          onClick={event => {
            panel.setKnowledgeFocus({ topicId: topic.id, label: section.headline ?? topic.name, section: section.href ? section.id : section.id.includes("/step:") ? section.id.split("/")[1] : undefined, excerpt: section.text.slice(0, 500) });
            panel.show(event.currentTarget);
          }}><MessageSquare className="size-4" aria-hidden="true" /></Button>}
      </div>
      {current === 2 && !!bullets?.length && <ul className="kf-bullets">
        {bullets.map((bullet, index) => <li key={index}><ReadingBulletText text={readingBulletText(bullet)} />
          <BulletCitationLinks citations={statementCitations(bullet, section.bulletCitations)} numbers={citationNumbers} opener={`${section.id}-${index}`} />
        </li>)}
      </ul>}
      {(current === 3 || current === 2 && section.href && !bullets?.length) && section.text !== title &&
        <p className="kf-fulltext">{section.text}</p>}
      {current === 3 && <>
        {freshness && <FactDates freshness={freshness} />}
        {section.evidence?.length ? <ul className="knowledge-evidence space-y-1.5">{section.evidence.map((evidence, evidenceIndex) =>
          <EvidenceQuote key={evidence.id ?? evidenceIndex} evidence={evidence} statement={section.text} />)}</ul> : null}
        {section.references?.length ? <ul className="mt-2 space-y-0.5 text-xs text-muted-foreground">{section.references.map(({ path, line }, referenceIndex) =>
          <li key={referenceIndex} className="knowledge-code-reference [overflow-wrap:anywhere]"><code>{path}:{line}</code></li>)}</ul> : null}
      </>}
      <div className="kf-links">
        {section.href && <Link className="kf-link" href={section.href.replace("#citations", "#review-history")}>History</Link>}
        {level !== 3 && <button type="button" className="kf-link" aria-pressed={current === 3}
          onClick={() => setOverrides(previous => ({ ...previous, [section.id]: current === 3 ? level : 3 }))}>Full text</button>}
        {section.href && current === 3 && <Link className="kf-link" href={section.href}>Open takeaway</Link>}
        {section.pendingUpdateId && section.pendingUpdateId !== reviewDetail?.update.id && <Link
          className="kf-link" href={subjectUpdatesHref(subjectId, { updateId: section.pendingUpdateId })} scroll={false}>Review update</Link>}
        {section.editor}
      </div>
      {chain && <div className="mt-2"><CascadeSteps chain={chain} locationId={locationId} canDecide={canDecide} onChanged={checkCascade} /></div>}
    </li>;
  }

  if (reviewing) return <div ref={outline} className="min-w-0 space-y-3">
    {updatesToolbar}
    {reviewDetail ? <UpdateReview key={reviewDetail.update.id} detail={reviewDetail} locationId={locationId}
      canDecide={canDecide} afterDecision={afterReviewDecision} onCascadeChanged={checkCascade} path={topicPaths?.[reviewDetail.update.topicId]} />
      : !topicHistory && <p className="knowledge-empty">{emptyReview ?? "Nothing waits for review."}</p>}
    {topicHistory}
    {looseCascades.map(chain => <CascadeSteps key={chain.id} chain={chain} locationId={locationId} canDecide={canDecide} onChanged={checkCascade} />)}
  </div>;

  return <div ref={outline} className="min-w-0">
    <div className="knowledge-reading">
      <div className="kf-title">
        <div className="min-w-0">
          <h1 ref={heading} tabIndex={-1}>{title}</h1>
          {lead && <p className="kf-lead">{lead}{overviewId && overviewCitations.length > 0 && <span className="kf-cites">
            <BulletCitationLinks citations={overviewCitations} numbers={citationNumbers} /></span>}</p>}
        </div>
        <SubjectArtwork seed={subjectId} />
      </div>

      {(briefControls || (!all && overviewEditor)) && <div className="mt-3 flex flex-wrap items-center gap-2">{briefControls}{!all && overviewEditor}</div>}

      {level > 1 && (hasOverview ? lines.length > 0 : !!detailBullets?.length) && <div className="kf-overview-bullets">
        <ul className="kf-bullets">{(hasOverview ? lines : (detailBullets ?? []).map(bullet => ({ text: readingBulletText(bullet), bullet }))).map((line, index) =>
          <li key={index}><ReadingBulletText text={line.text} />{level === 2 && <BulletCitationLinks citations={summaryCitations(line.bullet)} numbers={citationNumbers} />}</li>)}</ul>
      </div>}
      {level === 2 && !lines.length && !detailBullets?.length && (overviewId ? overviewSummary && overviewSummary !== lead : active?.summary && active.summary !== lead) &&
        <p className="kf-fulltext">{overviewId ? overviewSummary : active?.summary}</p>}
      {!all && level === 3 && fullBrief && <div className="knowledge-overview-detail">{fullBrief}</div>}
      {overviewId && !hasOverview && !rows.length && !overviewSummary && !fullBrief && <p className="knowledge-empty mt-4">No overview yet</p>}
      {topics[0]?.learning && !overviewId && <div className="mt-2">{topics[0].learning}</div>}

      {filter ? <div className="kf-chips">{filter}</div> : null}

      {shownHighlight && panel && <Button variant={null} size={null} className="studio-action mt-3" onClick={event => {
        panel.setKnowledgeFocus({ topicId: shownHighlight.topic.id, label: shownHighlight.topic.name, excerpt: shownHighlight.text });
        panel.show(event.currentTarget);
      }}><MessageSquare className="size-4" aria-hidden="true" />{ASK_AI} about selection</Button>}

      {looseCascades.map(chain => <div className="mt-3" key={chain.id}><CascadeSteps chain={chain} locationId={locationId} canDecide={canDecide} onChanged={checkCascade} /></div>)}

      {(rows.length > 0 || !emptyFilter) && <div className="kf-count-row">
        <h2 role="status">{rows.length === 1 ? "1 statement" : `${rows.length} statements`}</h2>
        {rows.length > 0 && <div role="group" aria-label="Reading level" className="knowledge-levels">
          {levels.map(([value, name]) => <button key={value} type="button" aria-pressed={value === level}
            aria-keyshortcuts={String(value)} onClick={() => choose(value)}>{name}</button>)}
        </div>}
      </div>}
      {rows.length > 0 ? <ol className="kf-statements">{rows.map(statement)}</ol>
        : <p className="knowledge-empty mt-4">{emptyFilter ? `No takeaways in ${emptyFilter}` : all ? "No topics yet" : "No takeaways here yet"}</p>}
      {footer}
    </div>
  </div>;
}

function StatusBadge({ status }: { status: OutlineStatus }) {
  return <span className="studio-status" data-status={status}>{status}</span>;
}
