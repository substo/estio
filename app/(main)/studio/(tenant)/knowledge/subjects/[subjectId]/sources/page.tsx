import { auth } from "@clerk/nextjs/server";
import { getKnowledgeDiscovery } from "@/lib/studio/knowledge-discovery";
import { notFound } from "next/navigation";
import { getStudioAccess } from "@/lib/studio/access";
import { canManageStudioAi } from "@/lib/studio/ai-settings-policy";
import { getSubject } from "@/lib/studio/knowledge-base";
import { listConversationCheckouts, listKnowledgeWatches } from "@/lib/studio/knowledge-watches";
import { WATCH_SOURCE_LABELS } from "@/lib/studio/knowledge-watches-policy";
import { studioRouteParams } from "@/lib/studio/route-context";
import { SourcesView } from "./sources-view";

export const dynamic = "force-dynamic";

export default async function KnowledgeSourcesPage({ params }: { params: Promise<{ subjectId: string }> }) {
  const { locationId, subjectId } = await studioRouteParams(params);
  const [access, subject, watches, discovery, session] = await Promise.all([
    getStudioAccess(locationId), getSubject(locationId, subjectId), listKnowledgeWatches(locationId, subjectId),
    getKnowledgeDiscovery(locationId, subjectId), auth(),
  ]);
  if (!access || !subject || !watches || !discovery) notFound();
  const canEdit = canManageStudioAi(access) && !session.actor;
  const checkouts = canEdit ? await listConversationCheckouts(locationId) : [];
  return <SourcesView locationId={locationId} subjectId={subjectId} subjectName={subject.name}
    watches={watches} labels={WATCH_SOURCE_LABELS} canEdit={canEdit} checkouts={checkouts} discovery={discovery} />;
}
