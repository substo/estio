"use client";

import Link from "next/link";
import { useEffect, useState, type SyntheticEvent, type ReactNode } from "react";
import { ChevronDown, MessageSquare } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { splitSentences } from "@/lib/studio/source-highlights";
import type { LearnCoreView } from "@/lib/studio/knowledge-learn-project";
import type { KnowledgeScreenEvidence } from "@/lib/studio/knowledge-screens-data";
import { EmptyKnowledge, EvidenceQuote, linkClass } from "../../screen-ui";
import { useOptionalKnowledgeChatPanel } from "../../../../_components/knowledge-chat-panel";
import { ASK_AI } from "@/lib/branding/ask-ai";

type Level = 1 | 2 | 3;
export type OutlineStatus = "Verified" | "Unconfirmed" | "Planned";
export type OutlineSection = {
  id: string;
  text: string;
  status?: OutlineStatus;
  evidence?: KnowledgeScreenEvidence[];
  references?: Array<{ path: string; line: number }>;
  href?: string;
};
export type OutlineTopic = {
  id: string;
  name: string;
  route?: string | null;
  href: string;
  headline?: string;
  bullets: string[];
  status?: OutlineStatus;
  sections: OutlineSection[];
};

const levels = [[1, "Headlines"], [2, "Bullets"], [3, "Full text"]] as const;
const shorten = (text: string, length = 180) => text.length <= length ? text : `${text.slice(0, length).replace(/\s+\S*$/, "").trimEnd()}…`;
const headlineOf = (text: string) => shorten(splitSentences(text)[0] ?? text);

export function SubjectOutline({ subjectName, core, headline, overviewBullets, topics, all, showOverview, questions, questionCount, filter, footer, emptyFilter }: {
  subjectName: string;
  core?: LearnCoreView;
  headline?: string;
  overviewBullets: string[];
  topics: OutlineTopic[];
  all: boolean;
  showOverview: boolean;
  questions?: ReactNode;
  questionCount: number;
  filter?: ReactNode;
  footer?: ReactNode;
  emptyFilter?: string;
}) {
  const panel = useOptionalKnowledgeChatPanel();
  const [level, setLevel] = useState<Level>(all ? 1 : 2);
  const [overrides, setOverrides] = useState<Record<string, Level>>({});
  const [focusedTopic, setFocusedTopic] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<{ topic: OutlineTopic; text: string } | null>(null);

  function choose(next: Level) {
    setLevel(next);
    setOverrides({});
  }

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
  }, []);

  const canExpand = level !== 3 || Object.values(overrides).some(current => current !== 3);
  const overviewText = core?.oneLine.text ?? headline;
  const lines = core?.lines ?? overviewBullets.map(text => ({ text, status: null }));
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

  return <div className="min-w-0 space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div role="group" aria-label="Reading level" className="inline-flex max-w-full flex-wrap gap-0.5 rounded-lg border p-0.5">
        {levels.map(([value, name]) => <Button key={value} type="button" size="sm" className="min-h-10"
          variant={value === level ? "secondary" : "ghost"} aria-pressed={value === level}
          aria-keyshortcuts={String(value)} onClick={() => choose(value)}>{name}</Button>)}
      </div>
      {(topics.length > 0 || showOverview && lines.length > 0) && <Button type="button" size="sm" variant="outline" className="min-h-10"
        onClick={() => choose(canExpand ? 3 : 1)}>{canExpand ? "Expand all" : "Collapse all"}</Button>}
    </div>

    {showOverview && (overviewText || lines.length > 0) && <section aria-label="Subject overview" className="space-y-2 rounded-xl bg-zinc-900 p-4 text-zinc-50 dark:border dark:border-zinc-700">
      <h2 className="break-words font-semibold leading-snug">{overviewText || subjectName}</h2>
      {core?.oneLine.status === "guess" && <Badge variant="outline" className="border-zinc-500 text-inherit">Unconfirmed</Badge>}
      {level > 1 && lines.length > 0 && <ul className="list-disc space-y-1.5 pl-5 text-sm text-zinc-200">
        {lines.slice(0, 5).map((line, index) => <li key={index} className="break-words">{line.text}
          {line.status === "guess" && <Badge variant="outline" className="ml-2 border-zinc-500 text-inherit">Unconfirmed</Badge>}
        </li>)}
      </ul>}
    </section>}

    {filter}
    {shownHighlight && panel && <Button variant="outline" className="min-h-10" onClick={event => {
      panel.setKnowledgeFocus({ topicId: shownHighlight.topic.id, label: shownHighlight.topic.name, excerpt: shownHighlight.text });
      panel.show(event.currentTarget);
    }}><MessageSquare className="mr-2 size-4" aria-hidden="true" />{ASK_AI} about selection</Button>}

    {questions && (level === 1 ? <details className="rounded-lg border px-3 open:pb-3">
      <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">Open questions ({questionCount})</summary>
      {questions}
    </details> : <section aria-label="Open questions" className="space-y-2">
      <h2 className="font-semibold">Open questions</h2>
      {questions}
    </section>)}
    {all && topics.length === 0 && <EmptyKnowledge title={emptyFilter ? `No topics in ${emptyFilter}` : "No topics yet"} />}
    <div className={all && level === 1 ? "space-y-1.5" : "space-y-4"}>
    {topics.map(topic => {
      const showTopicBody = !all || level > 1 || focusedTopic === topic.id;
      return <article key={topic.id} aria-label={topic.name} className="min-w-0 rounded-xl border bg-card"
        onMouseUp={event => selectText(event, topic)} onKeyUp={event => {
          if (!event.shiftKey || !event.key.startsWith("Arrow")) return;
          selectText(event, topic);
        }}>
        <div className={all && level === 1 ? "space-y-0.5 px-3 py-1.5" : "space-y-1 p-4"}>
          <div className="flex flex-wrap items-center justify-between gap-x-3">
            <h2 className="min-w-0 break-words font-semibold">
              {all ? <Link href={topic.href} className={linkClass}>{topic.name}</Link> : topic.name}
            </h2>
            <div className="flex items-center gap-1">
              {topic.status && <StatusBadge status={topic.status} />}
              {all && level === 1 && <Button type="button" variant="ghost" size="icon"
                aria-label={showTopicBody ? `Collapse ${topic.name}` : `Expand ${topic.name}`}
                aria-expanded={showTopicBody} onClick={() => setFocusedTopic(showTopicBody ? null : topic.id)}>
                <ChevronDown className={`size-4 ${showTopicBody ? "rotate-180" : ""}`} aria-hidden="true" />
              </Button>}
            </div>
          </div>
          {topic.route && showTopicBody && <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">Find it: {topic.route}</p>}
          {topic.headline && <p className="break-words text-sm font-medium">{topic.headline}</p>}
          {showTopicBody && level > 1 && topic.bullets.length > 0 && <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            {topic.bullets.map((bullet, index) => <li key={index}>{bullet}</li>)}
          </ul>}
        </div>

        {showTopicBody && topic.sections.length > 0 && <ul className="divide-y border-t">
          {topic.sections.map(section => {
            const current = overrides[section.id] ?? level;
            const title = headlineOf(section.text);
            const sentences = splitSentences(section.text);
            const bullets = title === sentences[0] ? sentences.slice(1, 4) : sentences.slice(0, 3);
            return <li className="min-w-0 px-4" key={section.id}>
              <div className="flex min-w-0 items-start gap-1">
                <button type="button" aria-expanded={current === 3}
                  onClick={() => setOverrides(previous => ({ ...previous, [section.id]: current === 3 ? 1 : 3 }))}
                  className="flex min-h-11 min-w-0 flex-1 items-baseline gap-2 rounded-sm py-2 text-left text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">
                  <ChevronDown className={`relative top-0.5 size-3.5 shrink-0 ${current > 1 ? "rotate-180" : ""}`} aria-hidden="true" />
                  <span className="min-w-0 break-words font-medium">{title}</span>
                </button>
                {section.status && <span className="mt-2"><StatusBadge status={section.status} /></span>}
                {panel && <Button variant="ghost" size="icon" className="size-10 shrink-0" aria-label={`${ASK_AI} about ${title}`}
                  onClick={event => {
                    panel.setKnowledgeFocus({ topicId: topic.id, label: title, section: section.href ? section.id : section.id.includes("/step:") ? section.id.split("/")[1] : undefined, excerpt: section.text.slice(0, 500) });
                    panel.show(event.currentTarget);
                  }}><MessageSquare className="size-4" aria-hidden="true" /></Button>}
              </div>
              {current > 1 && <div className="space-y-3 pb-3 pl-5 text-sm">
                {current === 2 && bullets.length > 0 && <ul className="list-disc space-y-1 pl-4">{bullets.map((line, index) => <li key={index}>{line}</li>)}</ul>}
                {current === 3 && <>
                  {section.text !== title && <p className="whitespace-pre-wrap break-words">{section.text.startsWith(title) ? section.text.slice(title.length).trim() : section.text}</p>}
                  {section.evidence?.length ? <ul className="space-y-2">{section.evidence.map((evidence, index) => <EvidenceQuote key={evidence.id ?? index} evidence={evidence} />)}</ul> : null}
                  {section.references?.length ? <ul className="space-y-0.5 text-xs text-muted-foreground">{section.references.map(({ path, line }, index) =>
                    <li key={index} className="[overflow-wrap:anywhere]"><code>{path}:{line}</code></li>)}</ul> : null}
                  {section.href && <Link className={linkClass} href={section.href}>Open takeaway</Link>}
                </>}
              </div>}
            </li>;
          })}
        </ul>}
        {!all && !topic.sections.length && <div className="px-4 pb-4"><EmptyKnowledge title={emptyFilter ? `No takeaways in ${emptyFilter}` : "No takeaways here yet"} /></div>}
      </article>;
    })}
    </div>
    {footer}
  </div>;
}

function StatusBadge({ status }: { status: OutlineStatus }) {
  return <Badge variant={status === "Verified" ? "secondary" : "outline"}>{status}</Badge>;
}
