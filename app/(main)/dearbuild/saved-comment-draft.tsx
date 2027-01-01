"use client";

import { useState } from "react";
import { FormButton } from "@/components/form";
import type { ReviewNoteDetail } from "@/lib/build/review-history-api";
import { feedbackArea } from "@/lib/build/library-feedback-api";
import { libraryDraftLabels, libraryHeading } from "@/lib/build/library-draft";
import { targetName } from "./original-review-target";

type Note = NonNullable<ReviewNoteDetail>;
export type SavedCommentDraft = {
  mode: "ask" | "review";
  heading: string;
  text: string;
  // Only the private history read needs the event ID. The composer receives
  // an access check and the selected text, never an attachment to serialize.
  recheck: () => Promise<boolean>;
};

function headingFor({ selection, selectionSource }: Note) {
  const key = selection.kind === "element" ? selection.placement.key : undefined;
  const label = targetName(selection.kind, key);
  if (!selectionSource) return "Studio Library · " + label;
  const area = selection.kind === "region" && feedbackArea(selection);
  return libraryHeading(area ? libraryDraftLabels[area] : key ? libraryDraftLabels[key] : label);
}

export function SavedCommentActions({ note, prepare, read }: {
  note: Note;
  prepare?: (draft: SavedCommentDraft) => void;
  read: (eventId: string) => Promise<ReviewNoteDetail>;
}) {
  const [comment, setComment] = useState(false);
  const [goal, setGoal] = useState(false);
  function open(mode: SavedCommentDraft["mode"]) {
    const heading = headingFor(note);
    const fields = [comment && "Comment: " + note.comment, goal && note.goal && "Goal: " + note.goal];
    const text = heading + "\n\n" + fields.filter(Boolean).join("\n\n").replace(/\r\n?/g, "\n");
    prepare?.({ mode, heading, text, recheck: async () => {
      const current = await read(note.eventId);
      return !!current && current.eventId === note.eventId && current.recordedAt === note.recordedAt &&
        headingFor(current) === heading && (!comment || current.comment === note.comment) && (!goal || current.goal === note.goal);
    } });
  }
  return <section aria-label="Draft from saved comment" className="space-y-2 rounded-lg border border-form-line p-3 text-sm">
    <h3 className="font-medium">Use in Ask AI · Estio</h3>
    {!prepare ? <p>Finish or discard the open request on Home first.</p> : <>
      <p>Only the target label goes into the draft by default. Choose any text to include, then review and edit before sending.</p>
      <label className="flex items-center gap-2 py-1">
        <input type="checkbox" autoComplete="off" checked={comment} onChange={event => setComment(event.target.checked)} />
        Include original comment
      </label>
      {note.goal !== undefined && <label className="flex items-center gap-2 py-1">
        <input type="checkbox" autoComplete="off" checked={goal} onChange={event => setGoal(event.target.checked)} />
        Include original goal
      </label>}
      <div className="flex flex-wrap gap-2">
        <FormButton type="button" size="sm" onClick={() => open("ask")}>Discuss this</FormButton>
        <FormButton type="button" size="sm" onClick={() => open("review")}>Create a task</FormButton>
      </div>
      <p className="fm-meta">Discuss this opens Ask only. Create a task opens Review plan. Neither sends a message or proposes a rule.</p>
    </>}
  </section>;
}
