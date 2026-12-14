"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { subjectHref } from "@/lib/studio/knowledge-screens-presenter";
import type { TopicStructureHistory } from "@/lib/studio/knowledge-topic-structure";
import { subjectRecentChangesHref } from "@/lib/studio/knowledge-v2-review-policy";
import { useKnowledgeRequestIds } from "../../use-knowledge-request";
import { submitSubjectTopicChange } from "../topic-structure-actions";
import { LevelLink as Link } from "./reading-level";

function description(entry: TopicStructureHistory) {
  switch (entry.operation) {
    case "rename": return `Renamed “${entry.topicName}” to “${entry.destinationName}”`;
    case "move": return `Moved “${entry.topicName}” under “${entry.destinationName}”`;
    case "merge": return `Merged “${entry.topicName}” into “${entry.destinationName}”`;
    case "split": return `Split “${entry.destinationName}” from “${entry.topicName}”`;
    case "pins": return `Updated pins for “${entry.topicName}”`;
    case "undo": return `Restored “${entry.topicName}” after ${entry.restoredOperation === "pins" ? "a pin change" : `a topic ${entry.restoredOperation}`}`;
  }
}

export function TopicHistory({ items, page, hasNext, locationId, subjectId }: {
  items: TopicStructureHistory[]; page: number; hasNext: boolean; locationId: string; subjectId: string;
}) {
  const pageHref = (next: number) => `${subjectRecentChangesHref(subjectId)}${next ? `&structurePage=${next}` : ""}`;
  return <section aria-labelledby="topic-structure-history" className="min-w-0 space-y-3 rounded-lg border p-3">
    <h2 id="topic-structure-history" className="font-semibold">Topic history</h2>
    {items.length > 0 ? <ul className="divide-y">
      {items.map(item => <li key={item.id} className="flex flex-wrap items-start justify-between gap-2 py-3">
        <div className="min-w-0 flex-1 space-y-1 [overflow-wrap:anywhere]">
          <p className="text-sm font-medium">{description(item)}</p>
          <p className="text-sm text-muted-foreground">{item.attribution} · <time dateTime={new Date(item.createdAt).toISOString()}>
            {new Date(item.createdAt).toISOString().slice(0, 16).replace("T", " ")} UTC
          </time>{item.maintenanceMode === "automatic" ? " · Automatic maintenance"
            : item.maintenanceMode === "approved" ? " · Approved maintenance" : ""}{item.undone ? " · Undone" : ""}</p>
          {item.operation === "pins" ? <p className="text-sm">Name {item.namePinned ? "pinned" : "unpinned"} · Position {item.positionPinned ? "pinned" : "unpinned"}</p> : null}
          {item.statementCount > 0 ? <p className="text-sm">{item.statementCount} {item.statementCount === 1 ? "Statement" : "Statements"} moved</p> : null}
          {item.reason ? <p className="text-sm">{item.reason}</p> : null}
          <Link className="text-sm underline underline-offset-2" href={subjectHref(subjectId, item.topicId)}>Open topic</Link>
        </div>
        {!item.undone && item.operation !== "undo" ? <UndoTopicChange locationId={locationId} subjectId={subjectId} entry={item} /> : null}
      </li>)}
    </ul> : <p className="text-sm text-muted-foreground">No saved topic changes on this page.</p>}
    {page > 0 || hasNext ? <nav className="flex flex-wrap gap-3 text-sm" aria-label="Topic history pages">
      {page > 0 ? <Link className="studio-action" href={pageHref(page - 1)}>Newer changes</Link> : null}
      {hasNext ? <Link className="studio-action" href={pageHref(page + 1)}>Older changes</Link> : null}
    </nav> : null}
  </section>;
}

function UndoTopicChange({ locationId, subjectId, entry }: { locationId: string; subjectId: string; entry: TopicStructureHistory }) {
  const router = useRouter();
  const ids = useKnowledgeRequestIds();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function undo() {
    setPending(true);
    setError("");
    try {
      const result = await submitSubjectTopicChange(locationId, { action: "undo", subjectId, historyId: entry.id, requestId: ids.idFor(entry.id) });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      ids.complete(entry.id);
      setOpen(false);
      router.refresh();
    } catch {
      setError("The restore could not be confirmed. Retry to check the same request.");
    } finally {
      setPending(false);
    }
  }

  return <AlertDialog open={open} onOpenChange={next => { if (!pending) setOpen(next); }}>
    <AlertDialogTrigger asChild><Button type="button" variant="outline" aria-label={`Undo topic change for ${entry.topicName}`}>Undo</Button></AlertDialogTrigger>
    <AlertDialogContent className="studio-visual max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-lg data-[state=closed]:animate-none [overflow-wrap:anywhere]">
      <AlertDialogHeader>
        <AlertDialogTitle>Undo topic change?</AlertDialogTitle>
        <AlertDialogDescription>{description(entry)}. Undo restores the previous structure if the affected topics and Statements still match.</AlertDialogDescription>
      </AlertDialogHeader>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <AlertDialogFooter className="gap-2">
        <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
        <Button type="button" disabled={pending} onClick={() => void undo()}>{pending ? "Restoring…" : "Restore"}</Button>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>;
}
