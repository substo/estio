import Link from "next/link";
import type { KnowledgeIntakeSource } from "@/lib/studio/knowledge-intake-data";
import { subjectHref } from "@/lib/studio/knowledge-screens-presenter";
import { subjectUpdatesHref } from "@/lib/studio/knowledge-update-review-policy";

export function KnowledgeIntakeSources({ items }: { items: KnowledgeIntakeSource[] }) {
  if (!items.length) return null;
  return <section aria-label="Knowledge subjects" className="space-y-2">
    <h3 className="text-sm font-semibold">Feeds into</h3>
    <ul className="divide-y rounded-lg border px-3 text-sm">
      {items.map(item => <li key={item.subjectId} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2">
        <Link className="min-w-0 break-words font-medium text-primary hover:underline"
          href={subjectHref(item.subjectId)}>
          {item.subject}
        </Link>
        {item.applied ? <span className="text-muted-foreground">In knowledge</span> : null}
        {item.status !== "complete" ? <span className="text-muted-foreground">
          {item.status === "running" ? "Processing" : item.status === "queued" ? "Queued" : "Processing stopped"}
        </span> : !item.applied && !item.proposed ? <span className="text-muted-foreground">No pending updates</span> : null}
        {item.proposed ? <Link className="text-primary underline" href={subjectUpdatesHref(item.subjectId)}>
          {item.proposed} proposed {item.proposed === 1 ? "update" : "updates"}
        </Link> : null}
      </li>)}
    </ul>
  </section>;
}
