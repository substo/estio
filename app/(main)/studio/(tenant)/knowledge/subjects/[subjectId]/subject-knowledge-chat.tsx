"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { AgentTurnView } from "@/lib/studio/agent";
import type { getKnowledgeDiscovery } from "@/lib/studio/knowledge-discovery";
import type { StudioTextProvider } from "@/lib/studio/text-provider";
import { AgentChat } from "../../../../_components/agent-chat";
import { AgentDraftProvider } from "../../../../_components/agent-workspace";
import { useKnowledgeRequestIds } from "../../use-knowledge-request";
import { submitDiscoveryCommand } from "../discovery-actions";
import { AnalysisRouteNote, SourceDialog } from "./settings/source-controls";
import type { KnowledgeCheckoutState } from "@/lib/studio/knowledge-watches";
import type { AnalysisRouteSummary } from "@/lib/studio/knowledge-analysis-route-policy";
import type { WATCH_SOURCE_LABELS } from "@/lib/studio/knowledge-watches-policy";
import { SuggestedSources } from "./settings/suggested-sources";
import type { TopicLayers } from "@/lib/studio/knowledge-synthesis";
import { BriefEditor } from "./subject-controls";
import { LearnProjectChat } from "./learn-project";
import type { LearnProjectView } from "@/lib/studio/knowledge-learn-project";
import { KnowledgeAsk } from "./knowledge-ask";
import { PreferenceProposalCard, type PreferenceScope } from "../../review-preferences";

function SubjectKnowledgeTools({ locationId, subjectId, name, appliedTurnId, turns, scope, discovery, brief, canDecide, checkoutState, route, sourceLabels, preferenceScopes, learnProject }: {
  preferenceScopes?: PreferenceScope[];
  learnProject?: LearnProjectView | null;
  locationId: string; subjectId: string; name: string; appliedTurnId: string | null; turns: AgentTurnView[]; scope: string;
  discovery: Pick<NonNullable<Awaited<ReturnType<typeof getKnowledgeDiscovery>>>, "suggestions" | "job">;
  brief: TopicLayers | null; canDecide: boolean;
  checkoutState?: KnowledgeCheckoutState; route?: AnalysisRouteSummary | null; sourceLabels: typeof WATCH_SOURCE_LABELS;
}) {
  const router = useRouter();
  const ids = useKnowledgeRequestIds();
  const [provider, setProvider] = useState<StudioTextProvider>("subscription");
  const [notice, setNotice] = useState("");

  async function onProposal(turnId: string, undo: boolean) {
    const key = JSON.stringify([turnId, undo]);
    const discoveryKey = key + ":discovery";
    const result = await submitDiscoveryCommand(locationId, subjectId, {
      action: "setup", turnId, undo, requestId: ids.idFor(key), discoveryRequestId: ids.idFor(discoveryKey),
    });
    if (!result.ok) throw new Error(result.error);
    ids.complete(key);
    ids.complete(discoveryKey);
    setNotice(result.data.notice ?? "");
    router.refresh();
  }

  return <AgentDraftProvider recordId={subjectId} sessionKey={`setup:${subjectId}`} initialRecord={null} initialPlan={[]} initialTarget={null}>
    <AgentChat locationId={locationId} source={null} initialTurns={turns} provider={provider} onProvider={setProvider} scope={scope + ":knowledge"}
      setup={{
        subjectName: name,
        appliedTurnId,
        onProposal,
        refreshSources: () => router.refresh(),
        reviewConversationSource: suggestion => <SourceDialog locationId={locationId} subjectId={subjectId}
          labels={sourceLabels} checkoutState={checkoutState} route={route} suggestion={suggestion} />,
        reviewPreference: preferenceScopes?.length ? rules => <PreferenceProposalCard locationId={locationId} rules={rules} scopes={preferenceScopes} /> : undefined,
        reviewBrief: brief && canDecide ? (field, text) => <BriefEditor locationId={locationId} topicId={subjectId} brief={brief} proposal={{ field, text }} /> : undefined,
        sources: <>
          {learnProject && <LearnProjectChat project={learnProject} locationId={locationId} subjectId={subjectId} />}
          <AnalysisRouteNote route={route} />
          {notice && <p role="status" className="rounded-md border p-3 text-sm text-muted-foreground">{notice}</p>}
          <details open={discovery.suggestions.length > 0 || discovery.job?.status === "queued" || discovery.job?.status === "running"} className="space-y-2 rounded-lg border px-3 open:pb-3">
            <summary className="min-h-11 cursor-pointer py-3 font-medium">Sources and Discovery{discovery.suggestions.length ? ` (${discovery.suggestions.length})` : ""}</summary>
            <SuggestedSources locationId={locationId} subjectId={subjectId} canEdit setup {...discovery} />
          </details>
        </>,
      }} />
  </AgentDraftProvider>;
}

type ChatProps = Parameters<typeof SubjectKnowledgeTools>[0];

/** Questions go to the Knowledge agent and its approved reader. Pasting a source and setup still use the conversation below. */
export function SubjectKnowledgeChat(props: ChatProps) {
  const [mode, setMode] = useState<"ask" | "tools">("ask");
  return <div className="flex min-h-0 flex-1 flex-col">
    <div role="group" aria-label="Ask AI mode" className="knowledge-levels m-3 mb-0 self-start">
      {([["ask", "Ask"], ["tools", "Paste & setup"]] as const).map(([value, name]) =>
        <button key={value} type="button" aria-pressed={mode === value} onClick={() => setMode(value)}>{name}</button>)}
    </div>
    {mode === "ask" ? <KnowledgeAsk locationId={props.locationId} subjectId={props.subjectId} /> : <SubjectKnowledgeTools {...props} />}
  </div>;
}
