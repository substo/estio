import { freshnessLabel } from "@/lib/studio/knowledge-code-policy";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import type { KnowledgeTakeaway } from "@/lib/studio/knowledge-screens-data";
import { groupTakeaways, presentKnowledgeStatement } from "@/lib/studio/knowledge-screens-presenter";
import { AuthorityBadge, cardClass, disclosureClass, disclosureIcon, EmptyKnowledge, EvidenceQuote, linkClass } from "../../screen-ui";

function Takeaway({ takeaway }: { takeaway: KnowledgeTakeaway }) {
  const speakerClaim = !takeaway.independentlySupported && (takeaway.evidence.some(item => item.citation.basis === "speaker_claim")
    || (takeaway.authority === "expert" && (takeaway.kind === "claim" || takeaway.lens === "result" || takeaway.lens === "statistic")));
  return <details className="group py-2">
    <summary className={`${disclosureClass} items-start py-2`}>
      <span className="mt-1">{disclosureIcon}</span>
      <span className="min-w-0 space-y-1.5">
        <span className="block whitespace-pre-wrap break-words font-medium leading-relaxed">{takeaway.videoConcept ? takeaway.statement : presentKnowledgeStatement(takeaway.statement)}</span>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span>{takeaway.evidenceCount} {takeaway.evidenceCount === 1 ? "quote" : "quotes"}</span>
          {takeaway.authority ? <span className="rounded-full border px-2.5 py-0.5 font-semibold capitalize text-foreground">{takeaway.authority}</span> : null}
          {takeaway.codeVerification && <span>{freshnessLabel(takeaway.codeVerification.state, takeaway.codeVerification.sha, takeaway.codeVerification.date)}</span>}
          {!takeaway.codeVerification && takeaway.evidence.some(item => item.citation.unverified_by_code === true) && <span>Unverified by code</span>}
          {takeaway.unconfirmed && <span>Unconfirmed</span>}
          {speakerClaim ? <span>Unverified speaker claim</span> : null}
        </span>
      </span>
    </summary>
    <div className="space-y-2 pb-2 pl-6">
      {takeaway.evidence.length ? <ul className="space-y-3">{takeaway.evidence.map(evidence => <EvidenceQuote key={evidence.id} evidence={evidence} statement={takeaway.statement} />)}</ul>
        : <p className="text-sm text-muted-foreground">No quotes saved.</p>}
      <Link href={`/studio/knowledge/${takeaway.id}#citations`} className={`${linkClass} inline-flex min-h-9 items-center text-sm`}>
        {takeaway.evidenceCount > takeaway.evidence.length ? "Open all quotes" : "Open takeaway"}
      </Link>
    </div>
  </details>;
}

export function SubjectTakeaways({ takeaways, category }: { takeaways: KnowledgeTakeaway[]; category?: string }) {
  if (!takeaways.length) return <EmptyKnowledge title={category ? `No takeaways in ${category}` : "No takeaways here yet"}>
    {category ? "Choose another category or topic." : "Takeaways appear here after they’re added to this topic."}
  </EmptyKnowledge>;

  const groups = category ? groupTakeaways(takeaways) : [];
  if (!groups.some(group => group.entity)) return <section aria-label="Takeaways" className={`${cardClass} divide-y py-1 sm:py-1`}>
    {takeaways.map(takeaway => <Takeaway key={takeaway.id} takeaway={takeaway} />)}
  </section>;

  return <section aria-label={`${category} by entity`} className="grid items-start gap-3 xl:grid-cols-2">
    {groups.map(({ entity, takeaways }) => {
      const quoteCount = takeaways.reduce((total, item) => total + item.evidenceCount, 0);
      const authorities = [...new Set(takeaways.map(item => item.authority).filter(authority => authority !== null))];
      return <article className={cardClass} key={entity?.id ?? "unattributed"}>
        <header className="space-y-2 pb-2">
          <h3 className="break-words font-semibold">{entity?.name ?? "Unattributed"}</h3>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {entity ? <Badge variant="secondary" className="capitalize">{entity.kind}</Badge> : null}
            {authorities.map(authority => <AuthorityBadge key={authority} authority={authority} />)}
            <span>{quoteCount} {quoteCount === 1 ? "quote" : "quotes"}</span>
          </div>
        </header>
        <div className="divide-y border-t">{takeaways.map(takeaway => <Takeaway key={takeaway.id} takeaway={takeaway} />)}</div>
      </article>;
    })}
  </section>;
}
