"use client";

import { Fragment, useRef, useState, useTransition } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { undoTranscriptCorrection } from "../(tenant)/library/transcript-correction-actions";
import type { TranscriptCorrectionView } from "@/lib/studio/transcript-correction-policy";

export type TranscriptCorrectionScope = { locationId: string; recordId: string; revision: string; canUndo: boolean };
type Change = TranscriptCorrectionView["changes"][number];

function evidenceLabel(change: Change) {
  const { kind, key } = change.evidence;
  return kind === "slide" ? `Slide ${Number(key) + 1}` : { title: "Video title", channel: "Channel name", description: "Video description" }[kind];
}

function CorrectedWord({ change, scope }: { change: Change; scope: TranscriptCorrectionScope }) {
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState("");
  const label = evidenceLabel(change);
  const trigger = useRef<HTMLButtonElement>(null);
  const focusAfterClose = useRef<HTMLElement | null>(null);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button ref={trigger} type="button" className="inline rounded-sm text-left underline decoration-muted-foreground/60 decoration-dotted underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
          title={`Original speech: ${change.original}. Evidence: ${label}.`}
          aria-description={`Evidence from ${label}`}
          aria-label={`${change.replacement}, corrected from ${change.original}. Show evidence`}>
          {change.replacement}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-64 max-w-[calc(100vw-2rem)] space-y-2 break-words p-3 text-sm" align="start" aria-label="Transcript correction"
        onEscapeKeyDown={() => { focusAfterClose.current = trigger.current; }}
        onCloseAutoFocus={event => {
          const target = focusAfterClose.current;
          if (!target?.isConnected) return;
          event.preventDefault();
          target.focus();
          focusAfterClose.current = null;
        }}>
        <p>Original speech: <span className="font-medium">{change.original}</span></p>
        <p className="text-muted-foreground">Evidence: {label}</p>
        <p className="max-h-24 overflow-y-auto">{change.evidence.excerpt}</p>
        {scope.canUndo ? (
          <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => {
            const line = trigger.current?.closest<HTMLElement>("[data-transcript-line]");
            startTransition(async () => {
              try {
                if (await undoTranscriptCorrection({ ...scope, change: change.id })) {
                  if (line?.isConnected) line.focus();
                  return;
                }
              } catch { /* The same actionable message covers a failed or stale request. */ }
              setMessage("The transcript could not be updated. Refresh and try again.");
            });
          }}>Undo correction</Button>
        ) : null}
        {message ? <p role="status">{message}</p> : null}
      </PopoverContent>
    </Popover>
  );
}

export function transcriptLineCorrections(text: string, changes: Change[]) {
  const characters = Array.from(text);
  let cursor = 0;
  const pieces: Array<{ text: string; change?: Change }> = [];
  for (const change of [...changes].sort((a, b) => a.from - b.from)) {
    if (change.from < cursor || characters.slice(change.from, change.through).join("") !== change.original) continue;
    pieces.push({ text: characters.slice(cursor, change.from).join("") }, { text: change.replacement, change });
    cursor = change.through;
  }
  pieces.push({ text: characters.slice(cursor).join("") });
  return pieces;
}

export function CorrectedTranscriptLine({ pieces, scope }: { pieces: ReturnType<typeof transcriptLineCorrections>; scope: TranscriptCorrectionScope }) {
  return pieces.map(({ text, change }, index) => change
    ? <CorrectedWord key={change.id} change={change} scope={scope} />
    : <Fragment key={index}>{text}</Fragment>);
}
