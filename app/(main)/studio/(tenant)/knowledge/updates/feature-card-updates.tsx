import Link from "next/link";
import type { KnowledgeFeatureArea } from "@/lib/studio/knowledge-feature-cards";
import { FeatureCardView } from "../subjects/[subjectId]/knowledge-map";

export function FeatureCardUpdates({ locationId, items, canEdit }: { locationId: string; items: Array<{ subjectId: string; subjectName: string; area: KnowledgeFeatureArea }>; canEdit: boolean }) {
  if (!items.length) return null;
  return <section aria-labelledby="feature-card-updates" className="space-y-4">
    <div><h2 id="feature-card-updates" className="text-lg font-semibold">Feature cards</h2><p className="text-sm text-muted-foreground">Review each grounded area as one update.</p></div>
    {items.map(item => <article key={item.area.id} className="rounded-xl border bg-card p-4">
      <Link href={`/studio/knowledge/subjects/${item.subjectId}`} className="text-sm text-primary underline">{item.subjectName}</Link>
      <FeatureCardView locationId={locationId} area={item.area} canEdit={canEdit} />
    </article>)}
  </section>;
}
