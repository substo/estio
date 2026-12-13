import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import type { KnowledgeSubjectSummary } from "@/lib/studio/knowledge-base";
import { subjectHref } from "@/lib/studio/knowledge-screens-presenter";
import { subjectUpdatesHref } from "@/lib/studio/knowledge-update-review-policy";
import { SubjectArtwork } from "./subject-artwork";

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The meta line of a card: "6 topics · 5 sources". */
export const subjectMeta = (subject: Pick<KnowledgeSubjectSummary, "topicCount" | "sourceCount">) =>
  `${count(subject.topicCount, "topic")} · ${count(subject.sourceCount, "source")}`;

/** Form subject cards: generated artwork, title, "N topics · N sources" and an arrow. The whole card opens the subject. */
export function SubjectCards({ subjects }: { subjects: readonly KnowledgeSubjectSummary[] }) {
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
      <span className="kf-card-arrow" aria-hidden="true"><ArrowUpRight className="size-4" /></span>
      <p className="kf-card-meta">{subjectMeta(subject)}</p>
    </article>)}
  </section>;
}
