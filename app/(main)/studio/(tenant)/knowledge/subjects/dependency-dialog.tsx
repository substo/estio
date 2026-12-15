"use client";

import { useEffect, useState, useTransition, type ReactElement } from "react";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { changeLibraryLink, checkEmptyTopic, checkLibraryLink, removeEmptyTopic } from "./removal-controls-actions";

type TopicImpact = NonNullable<Awaited<ReturnType<typeof checkEmptyTopic>>["impact"]>;
type LibraryImpact = NonNullable<Awaited<ReturnType<typeof checkLibraryLink>>["impact"]>;

export function KnowledgeDependencyDialog({ kind, locationId, subjectId, id, name, open, onOpen, onSaved, onCloseFocus, trigger, relink }: {
  kind: "topic" | "library"; locationId: string; subjectId: string; id: string; name: string;
  open: boolean; onOpen: (open: boolean) => void; onSaved: (parentId?: string) => void;
  onCloseFocus?: () => void; trigger?: ReactElement; relink?: boolean;
}) {
  const [impact, setImpact] = useState<TopicImpact | LibraryImpact>();
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [pending, start] = useTransition();
  useEffect(() => {
    if (!open) return;
    let active = true;
    setImpact(undefined);
    setError("");
    const check = kind === "topic" ? checkEmptyTopic : checkLibraryLink;
    void check(locationId, subjectId, id).then(result => {
      if (!active) return;
      setImpact(result.impact);
      setError(result.error ?? "");
    }).catch(() => { if (active) setError("Studio could not load the preview."); });
    return () => { active = false; };
  }, [open, refresh, kind, locationId, subjectId, id]);

  const caption = kind === "topic" ? "Remove empty topic" : relink ? "Relink Library item" : "Unlink Library item";
  const blocked = impact && ("blocked" in impact ? impact.blocked : relink ? !impact.canRelink || impact.linked : !impact.linked);

  function confirm() {
    if (!impact || blocked) return;
    setError("");
    start(async () => {
      try {
        const result = kind === "topic"
          ? await removeEmptyTopic(locationId, subjectId, id, impact.stamp)
          : await changeLibraryLink(locationId, subjectId, id, impact.stamp, !!relink);
        if (!result.ok) {
          setImpact(result.impact);
          setError(result.error ?? "");
          return;
        }
        onSaved(result.impact && "parentId" in result.impact ? result.impact.parentId : undefined);
      } catch {
        setError("Studio could not confirm the change. Open a fresh preview.");
        setImpact(undefined);
      }
    });
  }

  return <AlertDialog open={open} onOpenChange={next => { if (!pending) onOpen(next); }}>
    {trigger && <AlertDialogTrigger asChild>{trigger}</AlertDialogTrigger>}
    <AlertDialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto rounded-lg"
      onCloseAutoFocus={event => {
        if (!onCloseFocus) return;
        event.preventDefault();
        onCloseFocus();
      }}>
      <AlertDialogHeader>
        <AlertDialogTitle>{caption}?</AlertDialogTitle>
        <AlertDialogDescription className="break-words">{impact?.name ?? name}</AlertDialogDescription>
      </AlertDialogHeader>
      {!impact && !error && <p className="text-sm" role="status">Checking dependencies…</p>}
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      {impact && ("blocked" in impact
        ? <p className="text-sm">{impact.blocked
          ? "This topic has subtopics, saved content, history, pins or other dependencies. Studio will keep it."
          : "Studio found no dependent content or history. Removing this topic takes it out of the subject."}</p>
        : blocked
          ? <p className="text-sm">This Library link is unavailable for that change.</p>
          : <div className="space-y-2 text-sm">
            <p>{relink ? "Allow future learning from this Library item. Start learning separately when needed."
              : "Stop learning from this Library item in this subject. The original, other subjects, and saved citations stay."}</p>
            {!relink && <p>Studio keeps {impact.citations} saved citations and stops {impact.jobs} active jobs.</p>}
          </div>)}
      <AlertDialogFooter>
        <AlertDialogCancel className="min-h-11" disabled={pending}>Cancel</AlertDialogCancel>
        {error && !impact && <Button className="min-h-11" onClick={() => setRefresh(previous => previous + 1)}>Refresh preview</Button>}
        {impact && !blocked && <Button className="min-h-11" variant={relink ? "default" : "destructive"} disabled={pending} onClick={confirm}>
          {pending ? "Saving…" : caption}
        </Button>}
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>;
}
