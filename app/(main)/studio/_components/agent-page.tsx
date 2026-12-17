"use client";
import { KnowledgeChatPanel } from "./knowledge-chat-panel";
import { useState } from "react";
import type { AgentTurnView } from "@/lib/studio/agent";
import type { ProposalFocus } from "@/lib/studio/citation-navigation";
import type { CreationRecord } from "@/lib/studio/creation-policy";
import type { StudioTextProvider } from "@/lib/studio/text-provider";
import { AgentChat } from "./agent-chat";
import { AgentDraftProvider, DraftPanel } from "./agent-workspace";

/** Blank or existing draft outside a source page: the same conversation, with the draft beside it. */
export function AgentPage({ locationId, recordId, record, turns, plan, target, scope, sessionKey, newDraftHref, focusProposal }: { locationId: string; recordId: string | null; sessionKey: string; newDraftHref: string; record: CreationRecord | null; turns: AgentTurnView[]; plan: string[]; target: number | null; scope: string; focusProposal?: ProposalFocus | null }) {
  const [provider, setProvider] = useState<StudioTextProvider>("subscription");
  return <AgentDraftProvider key={`${scope}:${sessionKey}`} recordId={recordId} sessionKey={sessionKey} initialRecord={record} initialPlan={plan} initialTarget={target}>
    <KnowledgeChatPanel contextKey={`${scope}:draft:${sessionKey}`} description={record?.state.source?.title || "Create a script"} openOnDesktop initiallyOpen={Boolean(focusProposal) || !record} chat={
        <AgentChat key={sessionKey} locationId={locationId} source={null} initialTurns={turns} focusProposal={focusProposal} provider={provider} onProvider={setProvider} newDraftHref={newDraftHref} scope={scope} />
    }>
      <DraftPanel />
    </KnowledgeChatPanel>
  </AgentDraftProvider>;
}
