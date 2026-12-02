import Link from "next/link";
import { auth } from "@clerk/nextjs/server";
import { notFound } from "next/navigation";
import { getStudioAccess } from "@/lib/studio/access";
import { canManageStudioAi } from "@/lib/studio/ai-settings-policy";
import { agentRouteScope, getAgentConversation } from "@/lib/studio/agent";
import { getSubject } from "@/lib/studio/knowledge-base";
import { getKnowledgeDiscovery } from "@/lib/studio/knowledge-discovery";
import { studioRouteParams } from "@/lib/studio/route-context";
import { KnowledgeSetupChat } from "./setup-chat";

export const dynamic = "force-dynamic";

export default async function KnowledgeSetupPage({ params }: { params: Promise<{ subjectId: string }> }) {
  const { locationId, subjectId } = await studioRouteParams(params);
  const [subject, access, session, discovery] = await Promise.all([
    getSubject(locationId, subjectId), getStudioAccess(locationId), auth(), getKnowledgeDiscovery(locationId, subjectId),
  ]);
  if (!subject || !access || !canManageStudioAi(access) || session.actor || !discovery) notFound();
  const [conversation, scope] = await Promise.all([getAgentConversation(locationId, subjectId), agentRouteScope(locationId)]);
  return <main className="mx-auto max-w-3xl space-y-3 p-4 sm:p-6">
    <Link href={`/studio/knowledge/subjects/${subjectId}`} className="inline-flex min-h-10 items-center text-sm text-muted-foreground hover:underline">Back to subject</Link>
    <h1 className="break-words text-2xl font-semibold">Set up {subject.name}</h1>
    <KnowledgeSetupChat locationId={locationId} subjectId={subjectId} name={subject.name}
      appliedTurnId={subject.setupTurnId} turns={conversation.turns} scope={scope} discovery={discovery} />
  </main>;
}
