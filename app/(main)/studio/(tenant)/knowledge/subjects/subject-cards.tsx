import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { KNOWLEDGE_LENSES } from "@/lib/studio/knowledge-base-policy";
import type { KnowledgeSubjectSummary } from "@/lib/studio/knowledge-base";
import { lensLabels, subjectHref } from "@/lib/studio/knowledge-screens-presenter";
import { subjectUpdatesHref } from "@/lib/studio/knowledge-update-review-policy";
import { cardClass } from "../screen-ui";

export function SubjectCards({ subjects }: { subjects: readonly KnowledgeSubjectSummary[] }) {
  return <section aria-label="Subjects" className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
    {subjects.map(subject => {
      const lenses = KNOWLEDGE_LENSES.filter(lens => subject.subject.lenses.includes(lens) || subject.lensCounts[lens]);
      return <article className={`${cardClass} relative flex flex-col gap-3 transition-colors hover:border-foreground/30`} key={subject.id}>
        <header className="flex items-start justify-between gap-2">
          <h2 className="min-w-0 break-words text-lg font-semibold leading-snug">
            <Link href={subjectHref(subject.id)} className="after:absolute after:inset-0 after:rounded-xl hover:underline">{subject.name}</Link>
          </h2>
          <ArrowUpRight className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </header>
        <p className="break-words text-sm leading-relaxed">{subject.headline || "No summary yet"}</p>
        {lenses.length ? <ul aria-label="Takeaways by lens" className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {lenses.map(lens => <li key={lens}>{lensLabels[lens]} <span className="font-medium text-foreground">{subject.lensCounts[lens] ?? 0}</span></li>)}
        </ul> : null}
        <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
          {subject.stale !== null ? <Badge variant={subject.stale ? "secondary" : "outline"}>{subject.stale ? "Summary needs refresh" : "Summary up to date"}</Badge> : null}
          {subject.subject.is_our_business ? <Badge variant="outline">Our business</Badge> : null}
          {subject.pending_updates > 0 ? <Link href={subjectUpdatesHref(subject.id)} className="relative z-10 inline-flex min-h-8 items-center hover:underline">
            <Badge variant="secondary">{subject.pending_updates} {subject.pending_updates === 1 ? "update" : "updates"} waiting</Badge>
          </Link> : null}
        </div>
      </article>;
    })}
  </section>;
}
