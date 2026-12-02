import Link from "next/link";
import type { KnowledgeIntakeSource } from "@/lib/studio/knowledge-intake-data";
import { subjectHref, updatesHref } from "@/lib/studio/knowledge-screens-presenter";

export function KnowledgeIntakeSources({ items, bySubject = false }: { items: KnowledgeIntakeSource[]; bySubject?: boolean }) {
  if (!items.length && !bySubject) return null;
  return <section aria-label={bySubject ? "Contributing records" : "Knowledge subjects"} className="space-y-2">
    <h3 className="text-sm font-semibold">{bySubject ? "Contributing records" : "Feeds into"}</h3>
    {items.length ? <ul className="divide-y rounded-lg border px-3 text-sm">
      {items.map(item => <li key={bySubject ? item.recordId : item.subjectId} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2">
        <Link className="min-w-0 break-words font-medium text-primary hover:underline"
          href={bySubject ? `/studio/library/${item.recordId}#knowledge` : subjectHref(item.subjectId)}>
          {bySubject ? item.title : item.subject}
        </Link>
        {item.applied ? <span className="text-muted-foreground">In knowledge</span> : null}
        {item.status !== "complete" ? <span className="text-muted-foreground">
          {item.status === "running" ? "Processing" : item.status === "queued" ? "Queued" : "Processing stopped"}
        </span> : !item.applied && !item.proposed ? <span className="text-muted-foreground">No pending updates</span> : null}
        {item.proposed ? <Link className="text-primary underline" href={updatesHref(item.subjectId)}>
          {item.proposed} proposed {item.proposed === 1 ? "update" : "updates"}
        </Link> : null}
      </li>)}
    </ul> : <p className="text-sm text-muted-foreground">Add a Library record to this subject from its Knowledge tab.</p>}
  </section>;
}
