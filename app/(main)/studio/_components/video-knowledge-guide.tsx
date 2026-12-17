"use client";

import { createContext, useContext } from "react";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  conceptsFromAnswer, scopeLabel, suggestKnowledgeScopes, videoDescription, videoLabel,
  type KnowledgeScope, type VideoKnowledgeSelection,
} from "@/lib/studio/video-knowledge-scope";
import { REACTION_LIMIT } from "@/lib/studio/source-assistant-policy";
import { VoiceInput } from "./voice-input";

// The assistant may offer its unsent draft. Never read notes, earlier turns or browser storage.
export const VideoKnowledgeDraft = createContext<{ locationId: string; recordId: string; text: string; answer?: import("@/lib/studio/source-assist").SourceAssistRun | null } | null>(null);

const option = "block min-h-11 w-full rounded-lg border p-3 text-left text-sm hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--form-focus)]";

export function VideoKnowledgeGuide({ locationId, recordId, selection, intent, setIntent, choose }: {
  locationId: string; recordId: string; selection?: VideoKnowledgeSelection;
  intent: string; setIntent: (value: string) => void; choose: (scope: KnowledgeScope) => void;
}) {
  const draft = useContext(VideoKnowledgeDraft);
  const draftText = draft?.locationId === locationId && draft.recordId === recordId ? draft.text.trim() : "";
  const concepts = selection?.concepts ?? [];
  const example = concepts.find(item => typeof item.steps === "number" ? item.steps : item.steps.length);
  const fromAnswer = !intent.trim() && draft?.locationId === locationId && draft.recordId === recordId
    ? conceptsFromAnswer(recordId, selection, draft.answer) : [];
  const matches = fromAnswer.length ? fromAnswer : suggestKnowledgeScopes(intent, concepts);
  const prompt = fromAnswer.length
    ? "These concepts use quotes from the last Ask AI answer. Which would you like to keep?"
    : !intent.trim() ? "Choose one complete concept for Review, or compare the whole video."
    : !matches.length ? "I couldn’t match those words. Try a step or title, or choose below."
    : matches.length > 1 ? "Several choices match. Which one did you mean?"
    : matches[0].scope === "video" ? "Do you want to compare the whole video with one destination?"
    : `Did you mean “${concepts[matches[0].scope].title}”?`;
  const options: KnowledgeScope[] = ["video", ...concepts.map((_, index) => index)];
  const suggested = matches.map(match => match.scope);
  const ordered = [...suggested, ...options.filter(scope => !suggested.includes(scope))];
  return <>
    <DialogHeader className="pr-5 text-left">
      <DialogTitle>What should Knowledge keep?</DialogTitle>
      <DialogDescription>Choose what to share. You can check the destination before you confirm.</DialogDescription>
    </DialogHeader>
    {concepts.length ? <div className="min-w-0 space-y-2">
      <VoiceInput autoFocus label="What do you want to reuse?" placeholder={example ? `The steps in “${example.title}”` : `The idea about “${concepts[0].title}”`}
        value={intent} update={setIntent} limit={REACTION_LIMIT} />
      {draftText && !intent ? <Button type="button" size="sm" variant="outline"
        onClick={() => setIntent(draftText.slice(0, REACTION_LIMIT))}>Use my Ask AI draft</Button> : null}
      <p role="status" className="text-sm font-medium">{prompt}</p>
      <p className="text-xs text-muted-foreground">A concept includes its steps, conditions and quotes. Sending it to Review leaves video links unchanged.</p>
    </div> : <p className="text-sm text-muted-foreground">No current concepts yet. Find and organize key points in the Knowledge tab to choose one.</p>}
    <div className="min-w-0 space-y-2">
      {ordered.map(scope => {
        const match = matches.find(item => item.scope === scope);
        const concept = scope === "video" ? null : concepts[scope];
        return <button key={scope} autoFocus={!concepts.length} type="button" className={option + (match ? " border-primary bg-muted" : "")}
          onClick={() => choose(scope)}>
          <span className="block font-medium">{concept?.title ?? videoLabel}</span>
          <span className="block text-xs text-muted-foreground">{concept ? scopeLabel(concept) : videoDescription}</span>
          {match ? <span className="block text-xs font-medium">{fromAnswer.length ? "Cited in the last answer" : match.reason ? `Matches “${match.reason}”` : "Suggested"}</span> : null}
        </button>;
      })}
    </div>
  </>;
}
