import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import type { KnowledgeSubjectSummary } from "@/lib/studio/knowledge-base";
import { subjectHref } from "@/lib/studio/knowledge-screens-presenter";
import { subjectUpdatesHref } from "@/lib/studio/knowledge-update-review-policy";
import { SubjectArtwork } from "./subject-artwork";
import { SubjectRemoval } from "./subject-removal";

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The meta line of a card: "6 topics · 5 sources". */
export const subjectMeta = (subject: Pick<KnowledgeSubjectSummary, "topicCount" | "sourceCount">) =>
  `${count(subject.topicCount, "topic")} · ${count(subject.sourceCount, "source")}`;

export function SubjectCards({ subjects, removalLocationId }: { subjects: readonly KnowledgeSubjectSummary[]; removalLocationId?: string }) {
  return <section aria-label="Subjects" className="kf-cards">
    {subjects.map(subject => <article className="kf-card" key={subject.id}>
      <SubjectArtwork seed={subject.id} size="card" />
      <div className="kf-card-head">
        <h2><Link href={subjectHref(subject.id)}>{subject.name}</Link></h2>
        {subject.pending_updates > 0 || subject.subject.is_our_business ? <p className="kf-card-flags">
          {subject.pending_updates > 0 ? <Link href={subjectUpdatesHref(subject.id)} className="kf-card-flag">{count(subject.pending_updates, "update")} waiting</Link> : null}
          {subject.subject.is_our_business ? <span className="kf-card-flag">Our business</span> : null}
        </p> : null}
      </div>
      {removalLocationId ? <SubjectRemoval locationId={removalLocationId} subjectId={subject.id} name={subject.name} card />
        : <span className="kf-card-arrow" aria-hidden="true"><ArrowUpRight className="size-4" /></span>}
      <p className="kf-card-meta">{subjectMeta(subject)}</p>
    </article>)}
  </section>;
}
