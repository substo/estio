import { FirstContent } from "@/components/onboarding/first-content";
import { scriptEditorHref } from "@/lib/studio/script-navigation";
import { randomUUID } from "node:crypto";
import { notFound, redirect } from "next/navigation";
import { studioRouteParams } from "@/lib/studio/route-context";
import { recordLinkId } from "@/lib/studio/record-link-policy";
import { getCreationPage } from "@/lib/studio/creation";
import { proposalFocusQuery, readProposalFocus } from "@/lib/studio/citation-navigation";
import { agentSessionKey } from "@/lib/studio/agent-policy";
import { agentRouteScope, getAgentConversation } from "@/lib/studio/agent";
import { AgentPage } from "../../../_components/agent-page";
import { StudioPageHeader } from "@/app/(main)/studio/_components/studio-page-header";
import { FormPage } from "@/components/form/content";

export const dynamic = "force-dynamic";
export default async function CreateWithStudio({ params, searchParams }: {
  params: Promise<Record<string, never>>;
  searchParams: Promise<{ first?: string; draft?: string; source?: string; new?: string; proposalTurn?: string; proposalIndex?: string }>;
}) {
  const { locationId } = await studioRouteParams(params);
  const { first, draft, source, new: fresh, proposalTurn, proposalIndex } = await searchParams;
  const focus = readProposalFocus(proposalTurn, proposalIndex);
  if ((draft !== undefined && (typeof draft !== "string" || !recordLinkId(draft)))
    || (source !== undefined && (typeof source !== "string" || !recordLinkId(source)))
    || (draft && source) || (focus && !draft)) notFound();
  if (source) redirect(`/studio/library/${source}?mode=create&new=1`);
  const data = await getCreationPage(locationId, draft);
  if (!data) notFound();
  if (!draft && (first === "idea" || first === "script")) {
    return <FirstContent key={`${locationId}:${first}`} locationId={locationId} recordId={randomUUID()} stage={first} />;
  }
  if (draft && !focus) redirect(scriptEditorHref(draft));
  if (draft && focus && data.source) redirect(`/studio/library/${data.source.id}?mode=create&draft=${draft}&${proposalFocusQuery(focus)}`);
  const conversation = data.record ? await getAgentConversation(locationId, data.record.id, focus?.turnId) : { turns: [], plan: [], target: null };
  const unavailable = focus && !conversation.turns.some(turn => turn.id === focus.turnId && turn.result?.proposals[focus.index]);
  return <FormPage width="page">
    <StudioPageHeader items={[{ label: "Content pipeline", href: "/studio/content" }, ...(draft ? [{ label: "Content record", href: scriptEditorHref(draft) }] : []), { label: "Create with Studio" }]}>
      <h1 className="fm-title fm-title--compact">{focus ? "Review proposal" : "Create with Studio"}</h1>
      {unavailable && <p role="status">This proposal is unavailable. You can still open the saved draft.</p>}
    </StudioPageHeader>
    <AgentPage locationId={locationId} recordId={data.record?.id ?? null} sessionKey={agentSessionKey(data.record?.id, fresh)} newDraftHref={`/studio/content/create?new=${randomUUID().slice(0, 8)}`} record={data.record} turns={conversation.turns} focusProposal={focus} plan={conversation.plan} target={conversation.target} scope={await agentRouteScope(locationId)} />
  </FormPage>;
}
