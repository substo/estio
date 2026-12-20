import { StudioBreadcrumb } from "@/app/(main)/studio/_components/studio-page-header";
import { evidenceUuid } from "@/lib/studio/knowledge-evidence-policy";
import { subjectCreationCitation } from "@/lib/studio/subject-creation";
import { notFound } from "next/navigation";
import { studioRouteParams } from "@/lib/studio/route-context";
import { getSavedEvidence } from "@/lib/studio/knowledge-subject-sources";
import { KnowledgeErasureControl } from "../../../../../../_components/knowledge-erasure-control";
import { EvidenceBackButton } from "../../../evidence-link";
import { SavedEvidenceViewer } from "../../../saved-evidence-viewer";

export const dynamic = "force-dynamic";

/** The one destination of every citation number. The address reopens on reload and for any signed-in reader of the Location. */
export default async function KnowledgeEvidencePage({ params, searchParams }: {
  params: Promise<{ statementId: string; revision: string; evidenceId: string }>;
  searchParams: Promise<{ creation?: string | string[]; current?: string | string[] }>;
}) {
  const { locationId, statementId, revision, evidenceId } = await studioRouteParams(params);
  const { creation, current } = await searchParams;
  const number = Number(revision);
  if (!evidenceUuid.test(statementId) || !evidenceUuid.test(evidenceId) || !Number.isSafeInteger(number) || !/^[1-9][0-9]*$/.test(revision)) notFound();
  if (creation !== undefined && (typeof creation !== "string" || !evidenceUuid.test(creation))) notFound();
  if (current !== undefined && (current !== "1" || creation !== undefined)) notFound();
  const evidence = current === "1" ? await getSavedEvidence(locationId, statementId, number, evidenceId, true)
    : creation === undefined ? await getSavedEvidence(locationId, statementId, number, evidenceId)
    : await subjectCreationCitation(locationId, creation, statementId, number, evidenceId).catch(() => null);
  if (!evidence) notFound();
  return <main className="mx-auto w-full min-w-0 max-w-3xl space-y-4 p-4 sm:p-6 md:p-8">
    <StudioBreadcrumb items={[{ label: "Knowledge", href: "/studio/knowledge" }, { label: "Citation" }]} />
    {evidence === "erased" ? <>
      <h1 className="text-2xl font-semibold">Citation erased</h1>
      <p role="status">A privacy erasure removed the saved content for this citation.</p>
      <EvidenceBackButton fallbackHref="/studio/knowledge" />
    </> : <>
      <SavedEvidenceViewer evidence={evidence} backHref={evidence.subjectId ? `/studio/knowledge/subjects/${evidence.subjectId}` : null} />
      {"retained" in evidence && evidence.retained?.map(original => <KnowledgeErasureControl key={original.kind} locationId={locationId} {...original} />)}
    </>}
  </main>;
}
