import { notFound } from "next/navigation";
import { studioRouteParams } from "@/lib/studio/route-context";
import { getSavedEvidence } from "@/lib/studio/knowledge-subject-sources";
import { SavedEvidenceViewer } from "../../../saved-evidence-viewer";

export const dynamic = "force-dynamic";

/** The one destination of every citation number. The address reopens on reload and for any signed-in reader of the Location. */
export default async function KnowledgeEvidencePage({ params }: { params: Promise<{ statementId: string; revision: string; evidenceId: string }> }) {
  const { locationId, statementId, revision, evidenceId } = await studioRouteParams(params);
  const evidence = /^[1-9][0-9]{0,15}$/.test(revision) ? await getSavedEvidence(locationId, statementId, Number(revision), evidenceId) : null;
  if (!evidence) notFound();
  return <main className="mx-auto w-full min-w-0 max-w-3xl space-y-4 p-4 sm:p-6 md:p-8">
    <SavedEvidenceViewer evidence={evidence} backHref={evidence.subjectId ? `/studio/knowledge/subjects/${evidence.subjectId}` : null} />
  </main>;
}
