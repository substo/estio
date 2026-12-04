import Link from "next/link";
import type { ReactNode } from "react";
import type { KnowledgeUpdateCard, KnowledgeUpdateEvidence } from "@/lib/studio/knowledge-screens-data";
import { inlineUpdateHref, summarisePassage, updateTitle } from "@/lib/studio/knowledge-inline-updates-policy";
import { lensLabels, presentKnowledgeStatement, subjectHref } from "@/lib/studio/knowledge-screens-presenter";
import { Badge } from "@/components/ui/badge";
import { AuthorityBadge, cardClass, EvidenceQuote, KnowledgeDate, linkClass } from "../screen-ui";

export function UpdateCard({ card, subjectName, children, selection, timeline, headingId, topics, sourceAction }: {
  card: KnowledgeUpdateCard; subjectName: string; children?: ReactNode; selection?: ReactNode; timeline?: boolean; headingId: string;
  topics: { id: string; path: string[] }[];
  sourceAction?: (entry: KnowledgeUpdateEvidence) => ReactNode;
}) {
  const { update, before, after, evidence } = card;
  const lens = update.decision?.edits.lens ?? update.proposed_lens;
  const topicId = card.added?.topicId ?? card.target?.topicId ?? update.topic_id;
  const path = update.decision?.edits.topicPath ?? topics.find(topic => topic.id === topicId)?.path ?? update.proposed_topic_path;
  const title = updateTitle({ action: update.action, path, topicName: path.at(-1) ?? subjectName, before, after }, subjectName);
  const summary = update.proposed_summary ?? summarisePassage(presentKnowledgeStatement(after ?? before ?? ""));
  const retained = update.action === "corroborate";
  const winner = update.decision?.edits.winner;
  return <article aria-labelledby={headingId} className={`${cardClass} space-y-3`}>
    <header className="flex items-start gap-3">
      {selection}
      <div className="min-w-0 flex-1 space-y-1">
        <h3 id={headingId} className="font-semibold">{title}</h3>
        {summary ? <p className="break-words text-sm">{summary}</p> : null}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <Link className={`${linkClass} min-w-0 break-words`} href={subjectHref(update.subject_id)}>{subjectName}</Link>
          {lens ? <Badge variant="outline">{lensLabels[lens]}</Badge> : null}
          <AuthorityBadge authority={update.authority} />
          {update.unconfirmed && update.status === "proposed" && <Badge variant="outline">Unconfirmed</Badge>}
        </div>
      </div>
      {!timeline && update.status === "proposed" ? <Link className={`${linkClass} shrink-0 text-sm`} href={inlineUpdateHref(update.subject_id, topicId, update.id)}>Review in place</Link> : null}
      {timeline ? <div className="flex flex-wrap items-center justify-end gap-1 text-right text-xs text-muted-foreground">
        <Badge variant="secondary">{update.undone_at ? "Undone" : update.status === "auto_applied" ? "Auto-applied" : "Applied"}</Badge>
        {update.decided_at ? <KnowledgeDate value={update.decided_at} /> : null}
      </div> : null}
    </header>
    <dl className={`grid gap-2 ${before && !retained ? "sm:grid-cols-2" : ""}`}>
      {before ? <div className="min-w-0 rounded-lg bg-muted/50 p-3">
        <dt className="mb-1 text-xs font-medium text-muted-foreground">{retained ? "Takeaway" : "Before"}</dt>
        <dd className="whitespace-pre-wrap break-words text-sm leading-relaxed">{presentKnowledgeStatement(before)}</dd>
      </div> : null}
      {!retained ? <div className="min-w-0 rounded-lg border p-3">
        <dt className="mb-1 text-xs font-medium text-muted-foreground">{timeline ? "After" : update.action === "add" ? "Proposed takeaway" : "Proposed change"}</dt>
        <dd className="whitespace-pre-wrap break-words text-sm leading-relaxed">{update.action === "retire" ? "Retire this takeaway" : after ? presentKnowledgeStatement(after) : "Statement unavailable"}</dd>
      </div> : null}
    </dl>
    {winner ? <p className="text-sm text-muted-foreground">Preferred takeaway: {winner === "target" ? "Existing statement" : "Proposed statement"}</p> : null}
    {evidence.length ? <section aria-label="Evidence" className="space-y-2">
      <h4 className="text-sm font-medium">Evidence</h4>
      <ul className="space-y-3">{evidence.map((entry, index) => {
        const { watch } = entry;
        const firstForWatch = watch && evidence.findIndex(item => item.watch?.id === watch.id) === index;
        return <EvidenceQuote key={`${entry.id ?? entry.sourceId}:${index}`} evidence={entry} sourceDetails={<>
          <Badge variant="secondary">{watch?.trust_auto_apply ? "Apply automatically" : "Ask me first"}</Badge>
          {watch && !watch.enabled ? <span className="text-xs text-muted-foreground">Source paused</span> : null}
          {firstForWatch && !watch.trust_auto_apply ? sourceAction?.(entry) : null}
        </>} />;
      })}</ul>
    </section> : <p className="text-sm text-muted-foreground">No evidence available.</p>}
    {update.reasoning ? <section aria-label="Why this was proposed" className="border-t pt-2">
      <h4 className="text-xs font-medium text-muted-foreground">Why this was proposed</h4>
      <p className="whitespace-pre-wrap break-words text-sm">{update.reasoning}</p>
    </section> : null}
    {children}
  </article>;
}
