"use client";

import { useEffect, useRef, useState } from "react";
import type { AgentTurnView } from "@/lib/studio/agent";
import { agentSessionKey, type AgentSelection } from "@/lib/studio/agent-policy";
import type { CreationRecord, CreationStage } from "@/lib/studio/creation-policy";
import type { StudioTextProvider } from "@/lib/studio/text-provider";
import { AgentChat } from "../agent-chat";
import { AgentDraftProvider, WritingAudiencePanel } from "../agent-workspace";

export type WritingAgentData = { record: CreationRecord; turns: AgentTurnView[]; plan: string[]; target: number | null; scope: string };
export function ScriptWritingAgent({ locationId, data, onClose, focus, focusStale, startApply, endApply, onApplied, clearFocus, onSent, prompt, onPromptHandled }: {
  onPromptHandled: (nonce: number) => void;
  prompt?: { message: string; nonce: number; writeScript?: boolean } | null;
  locationId: string;
  data: WritingAgentData;
  onClose: () => void;
  focusStale?: boolean;
  focus: { selection: AgentSelection; label: string } | null;
  startApply: () => boolean;
  endApply: () => void;
  onApplied: (record: CreationRecord, stage: CreationStage) => void;
  clearFocus: () => void;
  onSent: () => void;
}) {
  const [showAudience, setShowAudience] = useState(false);
  const [provider, setProvider] = useState<StudioTextProvider>("subscription");
  const panel = useRef<HTMLDivElement>(null);
  const sessionKey = agentSessionKey(data.record.id, null);

  useEffect(() => {
    if (focus || prompt) setShowAudience(false);
  }, [focus, prompt]);

  function backToWriting() {
    setShowAudience(false);
    requestAnimationFrame(() => panel.current?.querySelector<HTMLElement>("[data-assistant-field]:enabled")?.focus());
  }

  return (
    <div ref={panel} className="flex min-h-0 flex-1 flex-col">
      <AgentDraftProvider recordId={data.record.id} sessionKey={sessionKey} initialRecord={data.record} initialPlan={data.plan} initialTarget={data.target}>
        {focusStale ? <div role="alert" className="space-y-2 border-b p-3 text-sm">
          <p>Your script or brief changed. Select the text again before sending.</p>
          <button type="button" className="fm-btn" onClick={clearFocus}>Clear outdated selection</button>
        </div> : null}
        <div inert={focusStale} className={showAudience ? "hidden" : "flex min-h-0 flex-1 flex-col"}>
          <AgentChat key={`${data.scope}:${sessionKey}`} locationId={locationId} source={null} initialTurns={data.turns} provider={provider} onProvider={setProvider} scope={data.scope}
            focus={focus} draftPrompt={prompt} onPromptHandled={onPromptHandled} scriptEditor={{ startApply, endApply, onApplied, clearFocus, onSent, onPlanClip: onClose, showAudience: () => setShowAudience(true) }} />
        </div>
        <div hidden={!showAudience} className="min-h-0 flex-1 overflow-y-auto">
          <button type="button" className="fm-btn fm-btn--ghost" onClick={backToWriting}>Back to writing</button>
          <WritingAudiencePanel startSave={startApply} endSave={endApply} onSaved={onSent} onPrepared={backToWriting} />
        </div>
      </AgentDraftProvider>
    </div>
  );
}
