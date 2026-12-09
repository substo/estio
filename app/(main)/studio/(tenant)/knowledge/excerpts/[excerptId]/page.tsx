import Link from "next/link";
import { notFound } from "next/navigation";
import { studioRouteParams } from "@/lib/studio/route-context";
import { getExcerpt } from "@/lib/studio/knowledge-subject-sources";
import { ExcerptDetail } from "./excerpt-detail";

export const dynamic = "force-dynamic";

export default async function KnowledgeExcerptPage({ params }: { params: Promise<{ excerptId: string }> }) {
  const { locationId, excerptId } = await studioRouteParams(params);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(excerptId)) notFound();
  const excerpt = await getExcerpt(locationId, excerptId);
  if (!excerpt) notFound();
  return <main className="mx-auto w-full min-w-0 max-w-3xl space-y-4 p-4 sm:p-6 md:p-8">
    <nav aria-label="Breadcrumb" className="flex flex-wrap gap-2 text-sm text-muted-foreground">
      <Link href="/studio/knowledge" className="hover:underline">Knowledge</Link>
      {excerpt.subjectId && <><span aria-hidden>/</span>
        <Link href={`/studio/knowledge/subjects/${excerpt.subjectId}/settings`} className="hover:underline">Sources</Link></>}
    </nav>
    <ExcerptDetail excerpt={excerpt} />
  </main>;
}
