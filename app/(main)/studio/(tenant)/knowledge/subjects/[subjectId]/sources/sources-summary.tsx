import Link from "next/link";
import { listKnowledgeWatches } from "@/lib/studio/knowledge-watches";

export async function SourcesSummary({ locationId, subjectId }: { locationId: string; subjectId: string }) {
  const watches = await listKnowledgeWatches(locationId, subjectId);
  if (!watches) return null;
  const enabled = watches.filter(watch => watch.enabled).length;
  return <Link href={`/studio/knowledge/subjects/${subjectId}/sources`}
    className="flex flex-wrap items-baseline justify-between gap-2 rounded-lg border bg-card px-4 py-3 hover:bg-muted/50">
    <span className="text-sm font-medium">Sources</span>
    <span className="text-sm text-muted-foreground">{watches.length ? `${enabled} enabled of ${watches.length}` : "No monitored sources"}</span>
  </Link>;
}
