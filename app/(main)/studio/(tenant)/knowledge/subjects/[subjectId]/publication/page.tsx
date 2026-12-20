import { StudioBreadcrumb } from "@/app/(main)/studio/_components/studio-page-header";
import { getWebsiteHostname } from "@/lib/public-site-domains/website-address";
import db from "@/lib/db";
import { WebsiteSettingsLink } from "@/components/website/website-settings-link";
import { loadKnowledgeWebsiteWorkspace } from "@/lib/studio/knowledge-website";
import { studioRouteParams } from "@/lib/studio/route-context";
import { PublicationForm } from "./publication-form";

export const dynamic = "force-dynamic";

export default async function KnowledgePublicationPage({ params }: { params: Promise<{ subjectId: string }> }) {
  const { locationId, subjectId } = await studioRouteParams(params);
  const { state } = await loadKnowledgeWebsiteWorkspace(locationId, subjectId);
  const location = await db.location.findUniqueOrThrow({ where: { id: locationId }, select: { id: true, authRealm: true, isPlatformMaster: true } });
  const hostname = await getWebsiteHostname(location);
  return <main className="knowledge-form mx-auto w-full max-w-4xl space-y-5 p-4 sm:p-8">
    <StudioBreadcrumb items={[
      { label: state.subjectName || "Knowledge", href: state.subjectName ? `/studio/knowledge/subjects/${subjectId}` : "/studio/knowledge" },
      { label: "Website publication" },
    ]} />
    <header>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">Website publication</h1>
        <WebsiteSettingsLink from="studio" />
      </div>
      {state.subjectName && <p className="break-words text-muted-foreground">{state.subjectName}</p>}
    </header>
    <PublicationForm key={`${locationId}:${subjectId}`} {...{ state, hostname, locationId, subjectId }} />
  </main>;
}
