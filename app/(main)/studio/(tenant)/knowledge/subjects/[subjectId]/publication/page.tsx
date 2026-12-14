import Link from "next/link";
import { loadKnowledgeWebsiteWorkspace } from "@/lib/studio/knowledge-website";
import { studioRouteParams } from "@/lib/studio/route-context";
import { PublicationForm } from "./publication-form";

export const dynamic = "force-dynamic";

export default async function KnowledgePublicationPage({ params }: { params: Promise<{ subjectId: string }> }) {
  const { locationId, subjectId } = await studioRouteParams(params);
  const { state, app } = await loadKnowledgeWebsiteWorkspace(locationId, subjectId);
  return <main className="knowledge-form mx-auto w-full max-w-4xl space-y-5 p-4 sm:p-8">
    <Link className="studio-action" href={state.subjectName ? `/studio/knowledge/subjects/${subjectId}` : "/studio/knowledge"}>Back to Knowledge</Link>
    <header>
      <h1 className="text-2xl font-semibold">Website publication</h1>
      {state.subjectName && <p className="break-words text-muted-foreground">{state.subjectName}</p>}
    </header>
    <PublicationForm key={`${locationId}:${subjectId}`} {...{ state, app, locationId, subjectId }} />
  </main>;
}
