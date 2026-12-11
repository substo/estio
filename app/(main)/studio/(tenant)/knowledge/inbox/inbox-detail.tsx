"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { InlineUpdate } from "@/lib/studio/knowledge-inline-updates-policy";
import type { KnowledgeUpdateCard } from "@/lib/studio/knowledge-screens-data";
import { subjectHref, undoDisabledReason } from "@/lib/studio/knowledge-screens-presenter";
import type { InboxRow } from "@/lib/studio/knowledge-inbox-policy";
import { InlineUpdateCard } from "../subjects/[subjectId]/inline-updates";
import { loadInboxDetail } from "./actions";
import { SourceApproval } from "./source-approval";
import { UpdateCard } from "./update-card";

type Detail = { update: InlineUpdate; card: KnowledgeUpdateCard; subjectName: string; subjectId: string };
type State = { id: string; detail: Detail } | { id: string; error: string } | null;

/**
 * One update beside the list. A pending update shows the in-place review (Changes and Result, Keep, Edit, Skip, Discuss). An
 * applied update shows what changed, with Undo where the update can still be undone. The detail is read when a row opens, so
 * the list itself stays light.
 */
export function InboxDetail({ locationId, row, position, canDecide, onDecided, onUndo, onBack, busy }: {
  locationId: string; row: InboxRow; position: string; canDecide: boolean; busy: boolean;
  onDecided: (id: string, kind: "kept" | "skipped") => void;
  onUndo: (id: string) => void;
  onBack: () => void;
}) {
  const [state, setState] = useState<State>(null);
  const [mode, setMode] = useState<"bullets" | "full">("full");
  const pending = row.status === "proposed";

  useEffect(() => {
    let current = true;
    setState(null);
    loadInboxDetail(locationId, row.id)
      .then(result => { if (current) setState(result.ok ? { id: row.id, detail: result.data } : { id: row.id, error: result.error }); })
      .catch(() => { if (current) setState({ id: row.id, error: "This update could not be loaded. Try opening it again." }); });
    return () => { current = false; };
  }, [locationId, row.id]);

  const loaded = state?.id === row.id ? state : null;
  const back = <Button type="button" size={null} variant={null} className="studio-action studio-action-compact md:hidden" onClick={onBack}>
    <ArrowLeft className="size-4" aria-hidden="true" /> Back to the list
  </Button>;

  if (!loaded) return <div className="space-y-3" aria-busy="true">
    {back}
    <p role="status" className="flex items-center gap-2 text-[length:var(--studio-text-compact)] text-[color:var(--studio-muted)]">
      <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Loading the update…
    </p>
  </div>;
  if ("error" in loaded) return <div className="space-y-3">{back}<p role="alert" className="text-destructive">{loaded.error}</p></div>;

  const { update, card, subjectName, subjectId } = loaded.detail;
  const reason = pending ? null : undoDisabledReason(card, canDecide);
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      {back}
      <Link className="studio-action studio-action-compact ml-auto" href={subjectHref(subjectId, update.topicId)}>Open in {subjectName}</Link>
    </div>
    {pending ? <>
      <InlineUpdateCard key={update.id} update={update} locationId={locationId} canDecide={canDecide} active={false} position={position}
        subjectName={subjectName} path={update.path} mode={mode} onMode={setMode} onDecided={onDecided} />
      <SourceApproval locationId={locationId} subjectId={subjectId} evidence={card.evidence} canDecide={canDecide} />
    </> : <UpdateCard card={card} subjectName={subjectName} timeline headingId={`update-${update.id}`} topics={[{ id: update.topicId, path: update.path }]}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {row.status === "auto_applied" ? <Button type="button" size={null} variant={null} className="studio-action studio-action-compact"
          disabled={Boolean(reason) || busy || Boolean(row.undoneAt)} aria-describedby={reason ? `update-${update.id}-undo` : undefined} onClick={() => onUndo(update.id)}>Undo</Button> : null}
        {reason && row.status === "auto_applied" ? <span id={`update-${update.id}-undo`} className="text-[length:var(--studio-text-compact)] text-[color:var(--studio-muted)]">{reason}</span> : null}
      </div>
    </UpdateCard>}
  </div>;
}
