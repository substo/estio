"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useOptionalKnowledgeChatPanel } from "../../../../_components/knowledge-chat-panel";
import { KnowledgeAsk } from "./knowledge-ask";
import type { SetupState } from "../../_review/discussion-actions";

/** One conversation with the Knowledge agent. Subject setup is a message to it: the button sends "Set up this subject". */
export function SubjectKnowledgeChat(props: { locationId: string; subjectId: string; setup: SetupState | null; canLearn: boolean; turnId?: string; draftScope: string }) {
  const panel = useOptionalKnowledgeChatPanel();
  const [local, setLocal] = useState<{ id: number; text: string } | undefined>();
  // Other controls (Learn project overview) send through the panel; with no panel the button keeps its own message.
  const send = (text: string) => panel ? panel.send(text) : setLocal(value => ({ id: (value?.id ?? 0) + 1, text }));
  const setupAction = props.canLearn && (!props.setup || props.setup.status === "failed") ?
    <Button type="button" size={null} variant={null} className="studio-action studio-action-compact" onClick={event => {
      const menu = event.currentTarget.closest("details");
      if (menu) menu.open = false;
      send("Set up this subject");
    }}>Subject setup</Button> : null;
  return <KnowledgeAsk {...props} setupAction={setupAction} autoSend={panel ? panel.outbox ?? undefined : local} />;
}
