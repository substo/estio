"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition, type SyntheticEvent, type ReactNode } from "react";
import { ChevronDown, CircleDashed, FileText, MessageSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import { readingBulletText, type ReadingLevelBullet } from "@/lib/studio/knowledge-reading-levels-policy";
import type { KnowledgeScreenEvidence } from "@/lib/studio/knowledge-screens-data";
import { EvidenceQuote, linkClass } from "../../screen-ui";
import { ReadingBulletText, TopicPath } from "../../reading-bullet";
import { useOptionalKnowledgeChatPanel } from "../../../../_components/knowledge-chat-panel";
import { ASK_AI } from "@/lib/branding/ask-ai";
import { subjectUpdatesHref } from "@/lib/studio/knowledge-update-review-policy";
import type { getInlineUpdate } from "@/lib/studio/knowledge-inline-updates";
import { isCascadeActive, type CascadeChain } from "@/lib/studio/knowledge-cascades-policy";
import { CascadeSteps } from "./inline-updates";
import { UpdateReview } from "./update-review";

type Level = 1 | 2 | 3;
export type OutlineStatus = "Verified" | "Confirmed" | "Unconfirmed" | "Planned";
export type OutlineSection = {
  id: string;
  text: string;
  headline?: string;
  bullets?: ReadingLevelBullet[];
  editor?: ReactNode;
  status?: OutlineStatus;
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

function bulletCitationNumbers(bullets: ReadingLevelBullet[]) {
  const numbers = new Map<string, number>();
  for (const bullet of bullets) {
    if (typeof bullet === "string") continue;
    for (const id of bullet.citations) {
      if (!numbers.has(id)) numbers.set(id, numbers.size + 1);
    }
  }
  return numbers;
}

function BulletCitationLinks({ bullet, numbers }: { bullet: ReadingLevelBullet; numbers: Map<string, number> }) {
  if (typeof bullet === "string") return null;
  return bullet.citations.map(id => <Link key={id} href={`/studio/knowledge/${id}#citations`}
    className="studio-chip knowledge-bullet-citation" aria-label={`Takeaway ${numbers.get(id)}`}>
    {numbers.get(id)}
  </Link>);
}

function ReadingBullets({ bullets, numbers }: { bullets: ReadingLevelBullet[]; numbers?: Map<string, number> }) {
  return <ul className="list-disc space-y-0.5 pl-[18px]">
    {bullets.map((bullet, index) => <li key={index}><ReadingBulletText text={readingBulletText(bullet)} />
      {numbers && <BulletCitationLinks bullet={bullet} numbers={numbers} />}
    </li>)}
  </ul>;
}

const levels = [[1, "Headlines"], [2, "Bullets"], [3, "Full text"]] as const;
export function SubjectOutline({ topicPaths, locationId, canDecide, updatesToolbar, reviewing, reviewDetail, afterReviewDecision, subjectId, initialCascades, subjectName, headline, overviewBullets, overviewSummary, topics, all, overviewId, targetId, fullBrief, briefControls, overviewEditor, refreshingLevels, pageLabel = "Pages", aspectLabel = "Across the app", filter, footer, emptyFilter }: {
  /** Topic names from the subject root to each topic, read from the topic tree. */
  topicPaths?: Record<string, string[]>;
  locationId: string;
  canDecide: boolean;
  updatesToolbar?: ReactNode;
  reviewing?: boolean;
  reviewDetail?: Awaited<ReturnType<typeof getInlineUpdate>>;
  afterReviewDecision?: string;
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
  pageLabel?: string;
  aspectLabel?: string;
  filter?: ReactNode;
  footer?: ReactNode;
  emptyFilter?: string;
}) {
  const router = useRouter();
  const panel = useOptionalKnowledgeChatPanel();
  const [cascadeRead, setCascadeRead] = useState<{ subjectId: string; chains: CascadeChain[] } | null>(null);
  const [cascadeCheck, setCascadeCheck] = useState(0);
  const [pageRefreshing, refreshPage] = useTransition();
  const cascades = cascadeRead?.subjectId === subjectId ? cascadeRead.chains : initialCascades;
  const activeCascades = cascades.some(isCascadeActive);
  const visibleTakeawayIds = new Set(topics.flatMap(topic => [topic, ...topic.children ?? []]).flatMap(topic => topic.sections.map(section => section.id)));
  const byTakeaway = new Map(cascades.flatMap(chain => chain.insightId && visibleTakeawayIds.has(chain.insightId) ? [[chain.insightId, chain] as const] : []));
  const looseCascades = cascades.filter(chain => !chain.insightId || !byTakeaway.has(chain.insightId));
  const checkCascade = () => setCascadeCheck(value => value + 1);
  function reviewFor(topicId: string) {
    if (!reviewDetail || reviewDetail.update.topicId !== topicId) return null;
    return <div className="px-3.5 pb-3"><UpdateReview key={reviewDetail.update.id} detail={reviewDetail} locationId={locationId}
      canDecide={canDecide} afterDecision={afterReviewDecision} onCascadeChanged={checkCascade} path={topicPaths?.[topicId]} /></div>;
  }
  const [level, setLevel] = useState<Level>(all ? 1 : 2);
  const [overrides, setOverrides] = useState<Record<string, Level>>({});
  const [focusedTopic, setFocusedTopic] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<{ topic: OutlineTopic; text: string } | null>(null);
  function choose(next: Level) {
    setLevel(next);
    setOverrides({});
  }

  useEffect(() => {
    if (!targetId) return;
    const target = document.getElementById(`knowledge-section-${targetId}`);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "start" });
  }, [targetId, topics[0]?.id]);

  useEffect(() => {
    if (!initialCascades.some(isCascadeActive) && cascadeCheck === 0) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ locationId, subjectId });
    let timer: number | undefined;
    async function read() {
      if (controller.signal.aborted) return;
      if (document.visibilityState === "visible") {
        try {
          const response = await fetch(`/api/studio/knowledge/cascades?${query}`, { signal: controller.signal, cache: "no-store" });
          if (response.status === 401 || response.status === 403 || response.status === 404) return;
          if (response.ok) {
            const chains: CascadeChain[] = await response.json();
            if (controller.signal.aborted) return;
            setCascadeRead({ subjectId, chains });
            if (!chains.some(isCascadeActive)) return;
          }
        } catch {
          if (controller.signal.aborted) return;
        }
      }
      timer = window.setTimeout(read, 1000);
    }
    void read();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [locationId, subjectId, initialCascades, cascadeCheck]);

  useEffect(() => {
    if (!refreshingLevels || activeCascades || pageRefreshing) return;
    const timer = window.setTimeout(() => {
      if (document.visibilityState === "visible") refreshPage(() => router.refresh());
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [refreshingLevels, activeCascades, pageRefreshing, router]);

  useEffect(() => choose(all ? 1 : 2), [all]);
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

  const canExpand = level !== 3 || Object.values(overrides).some(current => current !== 3);
  const overviewText = headline;
  const lines = overviewBullets.length
    ? overviewBullets.map(bullet => ({ text: readingBulletText(bullet), status: null, bullet }))
    : [];
  const overviewLineCount = overviewBullets.some(bullet => typeof bullet !== "string") ? 6 : 5;
  const hasOverview = Boolean(overviewId && (overviewText || lines.length));
  const visibleTopics = hasOverview && !all && !emptyFilter
    ? topics.filter(topic => topic.id !== overviewId || topic.sections.length > 0) : topics;
  const citationNumbers = bulletCitationNumbers([
    ...overviewBullets,
    ...cascades.flatMap(chain => chain.steps.flatMap(step => step.before?.bullets ?? [])),
    ...visibleTopics.flatMap(topic => [
      ...topic.bullets,
      ...topic.sections.flatMap(section => section.bullets ?? []),
      ...(topic.children ?? []).flatMap(child => child.sections.flatMap(section => section.bullets ?? [])),
    ]),
  ]);
  const shownHighlight = highlight && topics.some(topic => topic.id === highlight.topic.id) ? highlight : null;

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

  function renderSections(topic: OutlineTopic, nested = false) {
    if (!topic.sections.length) return null;
    return <ol className={nested ? "pb-1" : "mx-3.5 pb-2.5"}>
      {topic.sections.map((section, index) => {
        const current = overrides[section.id] ?? level;
        const chain = byTakeaway.get(section.id);
        const savedLevels = chain?.steps.find(step => step.kind === "levels" && step.status === "applied")?.before;
        const bullets = savedLevels?.bullets ?? section.bullets;
        const title = savedLevels?.headline ?? section.headline ?? (section.href ? "Headline not generated yet" : section.text);
        return <li className={`min-w-0 ${nested && index === 0 ? "" : "knowledge-section"}`} key={section.id}>
          <div className="flex min-w-0 flex-wrap items-start gap-x-1">
            <button type="button" aria-expanded={current === 3}
              onClick={() => setOverrides(previous => ({ ...previous, [section.id]: current === 3 ? 1 : 3 }))}
              className="knowledge-section-toggle min-w-0 flex-1">
              {!nested && <span className="knowledge-section-number" aria-hidden="true">{index + 1}</span>}
              <ChevronDown className={`relative top-0.5 size-3 shrink-0 ${current === 3 ? "" : "-rotate-90"}`} aria-hidden="true" />
              <span className="min-w-0 break-words">{title}</span>
            </button>
            {section.status && <span className="mt-2"><StatusBadge status={section.status} /></span>}
            {section.pendingUpdateId && section.pendingUpdateId !== reviewDetail?.update.id && <Link
              className="studio-action studio-action-compact mt-1.5" href={subjectUpdatesHref(subjectId, { updateId: section.pendingUpdateId })} scroll={false}>Review update</Link>}
            {panel && <Button variant="ghost" size="icon" className="size-9 shrink-0 hover:bg-[var(--studio-soft)]" aria-label={`${ASK_AI} about ${section.headline ?? topic.name}`}
              onClick={event => {
                panel.setKnowledgeFocus({ topicId: topic.id, label: section.headline ?? topic.name, section: section.href ? section.id : section.id.includes("/step:") ? section.id.split("/")[1] : undefined, excerpt: section.text.slice(0, 500) });
                panel.show(event.currentTarget);
              }}><MessageSquare className="size-4" aria-hidden="true" /></Button>}
            {section.editor}
          </div>
          {current > 1 && <div className="knowledge-section-body space-y-2">
            {current === 2 && <TopicPath path={topicPaths?.[topic.id]} />}
            {current === 2 && !!bullets?.length && <ReadingBullets bullets={bullets} numbers={citationNumbers} />}
            {(current === 3 || current === 2 && section.href && !bullets?.length) && section.text !== title &&
              <p className="whitespace-pre-wrap break-words">{section.text}</p>}
            {current === 3 && <>
              {section.evidence?.length ? <ul className="knowledge-evidence space-y-1.5">{section.evidence.map((evidence, evidenceIndex) =>
                <EvidenceQuote key={evidence.id ?? evidenceIndex} evidence={evidence} statement={section.text} />)}</ul> : null}
              {section.references?.length ? <ul className="space-y-0.5 text-xs text-muted-foreground">{section.references.map(({ path, line }, referenceIndex) =>
                <li key={referenceIndex} className="knowledge-code-reference [overflow-wrap:anywhere]"><code>{path}:{line}</code></li>)}</ul> : null}
              {section.href && <Link className={linkClass} href={section.href}>Open takeaway</Link>}
            </>}
          </div>}
          {chain && <div className="knowledge-section-body"><CascadeSteps chain={chain} locationId={locationId} canDecide={canDecide} onChanged={checkCascade} /></div>}
        </li>;
      })}
    </ol>;
  }

  return <div className="min-w-0">
    <div className="knowledge-toolbar" data-reviewing={reviewing || undefined}>
      {!reviewing && <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2">
        <div role="group" aria-label="Reading level" className="knowledge-levels">
          {levels.map(([value, name]) => <button key={value} type="button" aria-pressed={value === level}
            aria-keyshortcuts={String(value)} onClick={() => choose(value)}>{name}</button>)}
        </div>
        {(topics.length > 0 || hasOverview) && <Button type="button" size={null} variant={null} className="studio-action studio-action-compact"
          onClick={() => choose(canExpand ? 3 : 1)}>{canExpand ? "Expand all" : "Collapse all"}</Button>}
        <span className="hidden text-[length:var(--studio-text-label)] text-[color:var(--studio-muted)] min-[900px]:inline" aria-hidden="true">
          {levels.map(([value]) => <kbd key={value} className="mr-1 rounded border border-[var(--studio-line)] bg-[var(--studio-surface)] px-1.5 font-sans">{value}</kbd>)}
        </span>
        {updatesToolbar}
      </div>}
      {reviewing && updatesToolbar}
      {!reviewing && filter}
    </div>

    <div className="knowledge-reading space-y-3">
      {overviewId && briefControls && <div className="flex justify-end">{briefControls}</div>}
      {hasOverview && <section aria-label="Subject overview" className="knowledge-overview">
        <div className="flex flex-wrap items-baseline gap-2">
          <h2 className="min-w-0 break-words">{overviewText || subjectName}</h2>
        </div>
        {level > 1 && lines.length > 0 && <ol className="knowledge-overview-lines">
          {lines.slice(0, overviewLineCount).map((line, index) => <li key={index} className="flex min-w-0 gap-2.5">
            <span className="knowledge-overview-number" aria-hidden="true">{index + 1}</span>
            <span className="min-w-0 break-words"><ReadingBulletText text={line.text} />
              {level === 2 && "bullet" in line && <BulletCitationLinks bullet={line.bullet} numbers={citationNumbers} />}
              {line.status === "guess" && <span className="ml-2"><StatusBadge status="Unconfirmed" /></span>}
            </span>
          </li>)}
        </ol>}
        {level === 2 && !lines.length && overviewSummary && <p className="mt-2">{overviewSummary}</p>}
        {!all && level === 3 && fullBrief && <div className="knowledge-overview-detail">{fullBrief}</div>}
      </section>}

      {overviewId && reviewFor(overviewId)}
      {overviewId && overviewEditor && <div className="flex flex-wrap items-center justify-end gap-2">{overviewEditor}</div>}

      {shownHighlight && panel && <Button variant={null} size={null} className="studio-action" onClick={event => {
        panel.setKnowledgeFocus({ topicId: shownHighlight.topic.id, label: shownHighlight.topic.name, excerpt: shownHighlight.text });
        panel.show(event.currentTarget);
      }}><MessageSquare className="size-4" aria-hidden="true" />{ASK_AI} about selection</Button>}

      {looseCascades.map(chain => <CascadeSteps key={chain.id} chain={chain} locationId={locationId} canDecide={canDecide} onChanged={checkCascade} />)}
      {all && topics.length === 0 && <p className="knowledge-empty">{emptyFilter ? `No topics in ${emptyFilter}` : "No topics yet"}</p>}
      <div className="space-y-3">
        {visibleTopics.map((topic, index) => {
          const showTopicBody = !all || level > 1 || focusedTopic === topic.id;
          const isRoot = topic.id === overviewId && !all;
          const title = isRoot ? hasOverview ? "Takeaways" : subjectName : topic.name;
          const Icon = topic.kind === "page" ? FileText : topic.kind === "aspect" ? CircleDashed : null;
          if (isRoot && hasOverview && !topic.sections.length) {
            return <p className="knowledge-empty" key={topic.id}>No takeaways in {emptyFilter}</p>;
          }
          if (!all && !hasOverview && !topic.children?.length && !topic.sections.length && !topic.headline && !topic.bullets.length && !briefControls && reviewDetail?.update.topicId !== topic.id) {
            return <div key={topic.id} className="space-y-3">
              {topic.learning}
              <p className="knowledge-empty">{emptyFilter ? `No takeaways in ${emptyFilter}` : isRoot ? "No overview yet" : "No takeaways here yet"}</p>
              {level === 3 && fullBrief && <div className="knowledge-topic p-3.5">{fullBrief}</div>}
            </div>;
          }
          const group = topic.kind && topic.kind !== visibleTopics[index - 1]?.kind
            ? topic.kind === "page" ? pageLabel : aspectLabel : null;
          return <div className="space-y-2" key={topic.id}>
            {group && <p className="knowledge-group-label knowledge-rule-label">{group}</p>}
            <article aria-label={title} className="knowledge-topic" data-kind={topic.kind ?? undefined} data-topic-id={topic.id}
                onMouseUp={event => selectText(event, topic)} onKeyUp={event => {
                  if (!event.shiftKey || !event.key.startsWith("Arrow")) return;
                  selectText(event, topic);
                }}>
                <div className={all && level === 1 ? "space-y-0.5 px-3.5 py-2" : "space-y-1 px-3.5 py-3"}>
                  <div className="flex flex-wrap items-center justify-between gap-x-3">
                    <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
                      <h2 className="knowledge-topic-title flex min-w-0 items-center gap-2 break-words">
                        {Icon && <Icon className="size-3.5 shrink-0" aria-hidden="true" />}
                        {all ? <Link href={topic.href} className="min-w-0 break-words hover:underline">{title}</Link> : <span className="min-w-0 break-words">{title}</span>}
                      </h2>
                      {topic.route && showTopicBody && <code className="min-w-0 rounded-[var(--studio-radius-label)] border border-[var(--studio-line)] bg-[var(--studio-soft)] px-1.5 py-px text-xs text-[color:var(--studio-muted)] [overflow-wrap:anywhere]">{topic.route}</code>}
                    </div>
                    <div className="flex flex-wrap items-center gap-1 empty:hidden">
                      {topic.learning}
                      {topic.status && <StatusBadge status={topic.status} />}
                      {all && level === 1 && <Button type="button" variant="ghost" size="icon"
                        aria-label={showTopicBody ? `Collapse ${topic.name}` : `Expand ${topic.name}`}
                        aria-expanded={showTopicBody} onClick={() => setFocusedTopic(showTopicBody ? null : topic.id)}>
                        <ChevronDown className={`size-4 ${showTopicBody ? "rotate-180" : ""}`} aria-hidden="true" />
                      </Button>}
                    </div>
                  </div>
                  {!overviewId && (briefControls || (!all && overviewEditor)) && <div className="flex flex-wrap items-center justify-end gap-2">{briefControls}{!all && overviewEditor}</div>}
                  {topic.headline && <p className="break-words text-[color:var(--studio-body)]">{topic.headline}</p>}
                  {showTopicBody && level > 1 && topic.bullets.length > 0 && <div className="text-[color:var(--studio-body)]">
                    <ReadingBullets bullets={topic.bullets} numbers={level === 2 ? citationNumbers : undefined} />
                  </div>}
                  {showTopicBody && level === 2 && !topic.bullets.length && topic.summary && <p className="break-words">{topic.summary}</p>}
                </div>

                {!all && !hasOverview && level === 3 && fullBrief && <div className="mx-3.5 border-t border-[var(--studio-soft)] py-2">{fullBrief}</div>}
                {!isRoot && reviewFor(topic.id)}
                {showTopicBody && renderSections(topic)}
                {showTopicBody && Boolean(topic.children?.length) && <ol className="mx-3.5 pb-2.5">
                  {topic.children?.map((child, index) => <li key={child.id}
                    id={`knowledge-section-${child.id}`} tabIndex={-1}
                    className="knowledge-section knowledge-subtopic min-w-0" data-selected={child.id === targetId || undefined}>
                    <h3 className="flex items-baseline gap-2.5 px-1.5 py-2 font-semibold">
                      <span className="knowledge-section-number" aria-hidden="true">{index + 1}</span>{child.name}
                    </h3>
                    {reviewFor(child.id)}
                    <div className="pl-1.5">{child.learning}{renderSections(child, true)}</div>
                  </li>)}
                </ol>}
              {!all && !topic.sections.length && !topic.children?.some(child => child.sections.length) && emptyFilter && <p className="mx-3.5 mb-3 knowledge-empty">No takeaways in {emptyFilter}</p>}
          </article>
        </div>;
      })}
      </div>
      {footer}
    </div>
  </div>;
}

function StatusBadge({ status }: { status: OutlineStatus }) {
  return <span className="studio-status" data-status={status}>{status}</span>;
}
