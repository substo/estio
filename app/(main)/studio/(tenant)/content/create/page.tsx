import { randomUUID } from "node:crypto";
import { notFound, redirect } from "next/navigation";
import { studioRouteParams } from "@/lib/studio/route-context";
import { recordLinkId } from "@/lib/studio/record-link-policy";
import { getCreationPage } from "@/lib/studio/creation";
import { proposalFocusQuery, readProposalFocus } from "@/lib/studio/citation-navigation";
import { agentSessionKey } from "@/lib/studio/agent-policy";
import { agentRouteScope, getAgentConversation } from "@/lib/studio/agent";
import { AgentPage } from "../../../_components/agent-page";
import { Crumbs, FormPage } from "@/components/form/content";

export const dynamic = "force-dynamic";
export default async function CreateWithStudio({ params, searchParams }: {
  params: Promise<Record<string, never>>;
  searchParams: Promise<{ draft?: string; source?: string; new?: string; proposalTurn?: string; proposalIndex?: string }>;
}) {
  const { locationId } = await studioRouteParams(params);
  const { draft, source, new: fresh, proposalTurn, proposalIndex } = await searchParams;
  const focus = readProposalFocus(proposalTurn, proposalIndex);
  if ((draft && (typeof draft !== "string" || !recordLinkId(draft))) || (source && (typeof source !== "string" || !recordLinkId(source))) || (draft && source)) notFound();
  if (source) redirect(`/studio/library/${source}?mode=create&new=1`);
  const data = await getCreationPage(locationId, draft);
  if (!data) notFound();
  if (draft && !focus) redirect(`/studio/content/${draft}?mode=script&brief=open`);
  if (draft && data.source) redirect(`/studio/library/${data.source.id}?mode=create&draft=${draft}${focus ? `&${proposalFocusQuery(focus)}` : ""}`);
  const conversation = data.record ? await getAgentConversation(locationId, data.record.id, focus?.turnId) : { turns: [], plan: [], target: null };
  return <FormPage width="page">
    <header style={{ display: "grid", gap: "0.6rem" }}>
      <Crumbs items={[{ label: "Content pipeline", href: "/studio/content" }, ...(draft ? [{ label: "Content record", href: `/studio/content/${draft}` }] : []), { label: "Create with Studio" }]} />
      <h1 className="fm-title fm-title--compact">Create with Studio</h1>
    </header>
    <AgentPage locationId={locationId} recordId={draft ?? null} sessionKey={agentSessionKey(draft, fresh)} newDraftHref={`/studio/content/create?new=${randomUUID().slice(0, 8)}`} record={data.record} turns={conversation.turns} focusProposal={focus} plan={conversation.plan} target={conversation.target} scope={await agentRouteScope(locationId)} />
  </FormPage>;
}
