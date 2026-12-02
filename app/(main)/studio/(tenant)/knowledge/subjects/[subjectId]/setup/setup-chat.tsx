"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { AgentTurnView } from "@/lib/studio/agent";
import type { getKnowledgeDiscovery } from "@/lib/studio/knowledge-discovery";
import type { StudioTextProvider } from "@/lib/studio/text-provider";
import { AgentChat } from "../../../../../_components/agent-chat";
import { AgentDraftProvider } from "../../../../../_components/agent-workspace";
import { useKnowledgeRequestIds } from "../../../use-knowledge-request";
import { submitDiscoveryCommand } from "../../discovery-actions";
import { SuggestedSources } from "../sources/suggested-sources";

export function KnowledgeSetupChat({ locationId, subjectId, name, appliedTurnId, turns, scope, discovery }: {
  locationId: string; subjectId: string; name: string; appliedTurnId: string | null; turns: AgentTurnView[]; scope: string;
  discovery: NonNullable<Awaited<ReturnType<typeof getKnowledgeDiscovery>>>;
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
    <section aria-label="Subject setup assistant" className="flex h-[77dvh] min-h-[26rem] min-w-0 flex-col overflow-hidden rounded-xl border bg-card text-sm">
      <AgentChat locationId={locationId} source={null} initialTurns={turns} provider={provider} onProvider={setProvider} scope={scope + ":knowledge"}
        setup={{ subjectName: name, appliedTurnId, onProposal, refreshSources: () => router.refresh(), sources: <>
          {notice && <p role="status" className="rounded-md border p-3 text-sm text-muted-foreground">{notice}</p>}
          {(appliedTurnId || discovery.suggestions.length > 0) && <SuggestedSources locationId={locationId} subjectId={subjectId}
            canEdit setup {...discovery} />}
        </> }} />
    </section>
  </AgentDraftProvider>;
}
