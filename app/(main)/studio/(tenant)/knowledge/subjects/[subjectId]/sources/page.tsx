import { auth } from "@clerk/nextjs/server";
import { getKnowledgeDiscovery } from "@/lib/studio/knowledge-discovery";
import { notFound } from "next/navigation";
import { getStudioAccess } from "@/lib/studio/access";
import { canManageStudioAi } from "@/lib/studio/ai-settings-policy";
import { getSubject } from "@/lib/studio/knowledge-base";
import { describeKnowledgeAnalysisRoute } from "@/lib/studio/knowledge-analysis-route";
import { getKnowledgeCheckoutState, listKnowledgeWatches } from "@/lib/studio/knowledge-watches";
import { WATCH_SOURCE_LABELS } from "@/lib/studio/knowledge-watches-policy";
import { studioRouteParams } from "@/lib/studio/route-context";
import { SourcesView } from "./sources-view";

export const dynamic = "force-dynamic";

export default async function KnowledgeSourcesPage({ params, searchParams }: {
  params: Promise<{ subjectId: string }>; searchParams: Promise<{ added?: string }>;
}) {
  const { locationId, subjectId } = await studioRouteParams(params);
  const [access, subject, watches, discovery, session] = await Promise.all([
    getStudioAccess(locationId), getSubject(locationId, subjectId), listKnowledgeWatches(locationId, subjectId),
    getKnowledgeDiscovery(locationId, subjectId), auth(),
  ]);
  if (!access || !subject || !watches || !discovery) notFound();
  const { added } = await searchParams;
  const canEdit = canManageStudioAi(access) && !session.actor;
  const [checkoutState, route] = canEdit ? await Promise.all([getKnowledgeCheckoutState(locationId), describeKnowledgeAnalysisRoute(locationId, true)]) : [undefined, null];
  return <SourcesView locationId={locationId} subjectId={subjectId} subjectName={subject.name}
    initialAddedId={watches.find(watch => watch.id === added)?.id} watches={watches} labels={WATCH_SOURCE_LABELS} canEdit={canEdit} checkoutState={checkoutState} route={route} discovery={discovery} />;
}
