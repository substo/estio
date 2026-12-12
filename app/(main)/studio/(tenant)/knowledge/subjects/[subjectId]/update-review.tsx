"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { undoDisabledReason } from "@/lib/studio/knowledge-screens-presenter";
import type { getInlineUpdate } from "@/lib/studio/knowledge-inline-updates";
import { openBulkBatch, sealBulkBatch, submitUpdateCommand } from "../../_review/actions";
import { SourceApproval } from "../../_review/source-approval";
import { UpdateCard } from "../../_review/update-card";
import { useKnowledgeRequestIds } from "../../use-knowledge-request";
import { useOptionalKnowledgeChatPanel } from "../../../../_components/knowledge-chat-panel";
import { InlineUpdateCard } from "./inline-updates";
import { V2ChangeReview } from "./v2-change-review";

const action = "studio-action studio-action-compact";

export function UpdateToolbar({ locationId, start, exit, previous, next, position, total, keepable, history, recent }: {
  locationId: string; start?: string; recent?: { href: string; count: number }; exit?: string; previous?: string; next?: string;
  position: number; total: number; keepable?: string[]; history: boolean;
}) {
  const panel = useOptionalKnowledgeChatPanel();
  const router = useRouter();
  const ids = useKnowledgeRequestIds();
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!exit || busy || confirm) return;
    function pageUpdate(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.closest("input,textarea,select,[role=dialog]"))) return;
      const href = event.key === "[" ? previous : event.key === "]" ? next : undefined;
      if (!href) return;
      event.preventDefault();
      panel?.discuss(null);
      router.push(href, { scroll: false });
    }
    window.addEventListener("keydown", pageUpdate);
    return () => window.removeEventListener("keydown", pageUpdate);
  }, [busy, confirm, exit, next, panel, previous, router]);

  async function keepAll() {
    if (!keepable?.length || busy) return;
    setBusy(true);
    setConfirm(false);
    setNotice("");
    let batch: string | undefined;
    let kept = 0;
    try {
      const opened = await openBulkBatch(locationId);
      if (!opened.ok) throw new Error(opened.error);
      batch = opened.data.batchId;
      for (let offset = 0; offset < keepable.length; offset += 25) {
        const items = keepable.slice(offset, offset + 25).map(updateId => ({ updateId, requestId: ids.idFor(updateId) }));
        const response = await submitUpdateCommand(locationId, { action: "bulkApply", items });
        if (!response.ok) throw new Error(response.error);
        for (const outcome of response.data) {
          if (!outcome.result.ok) continue;
          ids.complete(outcome.updateId);
          kept += 1;
        }
      }
      setNotice(`Kept ${kept} of ${keepable.length} updates.`);
    } catch (error) {
      setNotice(`Kept ${kept} of ${keepable.length} updates. ${error instanceof Error ? error.message : "The result could not be confirmed."}`);
    } finally {
      if (batch) {
        const sealed = await sealBulkBatch(locationId, batch).catch(() => null);
        if (!sealed?.ok) setNotice(current => `${current} Overview checks will resume through the scheduled sweep.`);
      }
      setBusy(false);
      router.refresh();
    }
  }

  if (!exit) return start || recent ? <div className="flex flex-wrap items-center gap-1.5">
    {start && <Link className={action} href={start} scroll={false}>Updates <span className="studio-count">{total}</span></Link>}
    {recent && <Link className={action} href={recent.href} scroll={false}>Recent changes <span className="studio-count">{recent.count}</span></Link>}
  </div> : null;
  function arrow(href: string | undefined, label: string, shortcut: string, Icon: typeof ChevronLeft) {
    return href && !busy ? <Link className={action} href={href} scroll={false} aria-label={label} aria-keyshortcuts={shortcut} title={`${label} (${shortcut})`} onClick={() => panel?.discuss(null)}><Icon aria-hidden className="size-4" /></Link>
      : <Button size={null} variant={null} className={action} disabled aria-label={label}><Icon aria-hidden className="size-4" /></Button>;
  }
  return <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Updates">
    {arrow(previous, "Previous update", "[", ChevronLeft)}
    <span role="status" className="text-sm">{position ? `Update ${position} of ${total}` : history ? "Saved update" : "No updates waiting"}</span>
    {arrow(next, "Next update", "]", ChevronRight)}
    <Link className={action} href={exit} onClick={() => panel?.discuss(null)}>Close updates</Link>
    {keepable && keepable.length > 1 && !confirm && <Button size={null} variant={null} className={action} disabled={busy}
      onClick={() => setConfirm(true)}>{busy ? "Keeping…" : "Keep all"}</Button>}
    {confirm && <span className="flex flex-wrap items-center gap-1.5 text-sm">
      Keep {keepable?.length} updates?
      <Button size={null} variant={null} className={action} onClick={() => void keepAll()}>Confirm</Button>
      <Button size={null} variant={null} className={action} onClick={() => setConfirm(false)}>Cancel</Button>
    </span>}
    {notice && <span role="status" className="basis-full text-sm">{notice}</span>}
  </div>;
}

type Detail = NonNullable<Awaited<ReturnType<typeof getInlineUpdate>>>;

/** One update or change of a subject, in place. A Knowledge v2 change has its own review; a saved update keeps the earlier one. */
export function UpdateReview({ detail, locationId, canDecide, afterDecision, onCascadeChanged, path }: {
  detail: Detail; locationId: string; canDecide: boolean; afterDecision?: string; onCascadeChanged?: () => void; path?: string[];
}) {
  return detail.v2
    ? <div role="region" aria-label="Update preview" className="min-w-0 scroll-mt-24 space-y-3"><V2ChangeReview change={detail.v2} locationId={locationId}
      subjectId={detail.subjectId} subjectName={detail.subjectName} path={path} canDecide={canDecide} afterDecision={afterDecision} /></div>
    : <SavedUpdateReview detail={detail} locationId={locationId} canDecide={canDecide} afterDecision={afterDecision} onCascadeChanged={onCascadeChanged} />;
}

function SavedUpdateReview({ detail, locationId, canDecide, afterDecision, onCascadeChanged }: {
  detail: Extract<Detail, { card: object }>; locationId: string; canDecide: boolean; afterDecision?: string; onCascadeChanged?: () => void;
}) {
  const { update, card, subjectId, subjectName } = detail;
  const router = useRouter();
  const panel = useOptionalKnowledgeChatPanel();
  const anchor = useRef<HTMLDivElement>(null);
  const ids = useKnowledgeRequestIds();
  const [mode, setMode] = useState<"bullets" | "full">("full");
  const [undoing, setUndoing] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    anchor.current?.focus({ preventScroll: true });
    anchor.current?.scrollIntoView({ block: "start" });
  }, [update.id]);
  const reason = undoDisabledReason(card, canDecide);

  async function undo() {
    setUndoing(true);
    setError("");
    try {
      const result = await submitUpdateCommand(locationId, { action: "undo", updateId: update.id, requestId: ids.idFor(update.id) });
      const outcome = result.ok ? result.data[0]?.result : result;
      if (!outcome?.ok) setError(outcome?.error ?? "The result could not be confirmed.");
      else {
        ids.complete(update.id);
        router.refresh();
      }
    } catch {
      setError("The result could not be confirmed. Retry to check the same request.");
    } finally {
      setUndoing(false);
    }
  }

  return <div ref={anchor} tabIndex={-1} role="region" aria-label="Update preview" className="min-w-0 scroll-mt-24 space-y-3">
    {card.update.status === "proposed" ? <>
      <InlineUpdateCard update={update} locationId={locationId} canDecide={canDecide} subjectName={subjectName} path={update.path}
        mode={mode} onMode={setMode} onCascadeChanged={onCascadeChanged} onDecided={afterDecision ? () => {
          panel?.discuss(null);
          router.replace(afterDecision, { scroll: false });
        } : undefined} />
      <SourceApproval locationId={locationId} subjectId={subjectId} evidence={card.evidence} canDecide={canDecide} />
    </> : card.update.status === "applied" || card.update.status === "auto_applied" ?
      <UpdateCard card={card} subjectName={subjectName} timeline headingId={`update-${update.id}`} topics={[{ id: update.topicId, path: update.path }]}>
        {card.update.status === "auto_applied" && <div className="flex flex-wrap items-center gap-2">
          <Button size={null} variant={null} className={action} disabled={!!reason || undoing} onClick={() => void undo()}>{undoing ? "Undoing…" : "Undo"}</Button>
          {reason && <span className="text-sm">{reason}</span>}
          {error && <span role="alert" className="text-sm text-destructive">{error}</span>}
        </div>}
      </UpdateCard>
      : <p role="status" className="text-sm">This update has already been reviewed.</p>}
  </div>;
}
