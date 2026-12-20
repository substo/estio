import { StudioBreadcrumb } from "@/app/(main)/studio/_components/studio-page-header";
import Link from "next/link";
import { notFound } from "next/navigation";
import { studioRouteParams } from "@/lib/studio/route-context";
import { knowledgePasteHref } from "@/lib/studio/knowledge-source-lifecycle-policy";
import { readKnowledgePaste } from "@/lib/studio/knowledge-subject-sources";

import { KnowledgeErasureControl } from "../../../../../../_components/knowledge-erasure-control";

export const dynamic = "force-dynamic";

export default async function KnowledgePastePage({ params, searchParams }: {
  params: Promise<{ subjectId: string; pasteId: string }>;
  searchParams: Promise<{ section?: string }>;
}) {
  const { locationId, subjectId, pasteId } = await studioRouteParams(params);
  const { section = "1" } = await searchParams;
  if (!/^[1-9][0-9]{0,2}$/.test(section)) notFound();
  const ordinal = Number(section) - 1;
  const original = await readKnowledgePaste(locationId, subjectId, pasteId, ordinal);
  if (!original) notFound();
  return <main className="mx-auto w-full min-w-0 max-w-3xl space-y-4 p-4 sm:p-6 md:p-8">
    <StudioBreadcrumb items={[{ label: "Subject settings", href: `/studio/knowledge/subjects/${subjectId}/settings` }, { label: "Original" }]} />
    <h1 className="text-2xl font-semibold [overflow-wrap:anywhere]">{original.name}</h1>
    <KnowledgeErasureControl locationId={locationId} kind="paste" originalId={pasteId} name={original.name} />
    <p className="whitespace-pre-wrap break-words rounded-lg border bg-card p-4">{original.text}</p>
    {original.sectionCount > 1 && <nav aria-label="Paste sections" className="flex flex-wrap gap-4 text-sm">
      {ordinal > 0 && <Link className="text-primary hover:underline" href={knowledgePasteHref(subjectId, pasteId, ordinal - 1)}>Previous section</Link>}
      <span>Section {ordinal + 1} of {original.sectionCount}</span>
      {ordinal < original.sectionCount - 1 && <Link className="text-primary hover:underline" href={knowledgePasteHref(subjectId, pasteId, ordinal + 1)}>Next section</Link>}
    </nav>}
  </main>;
}
