"use client";

import { useKnowledgeDraftsReady } from "../../../../_components/knowledge-erasure-browser";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { describeV2Outcome, v2KeepDisabledReason, type V2Change, type V2Feedback } from "@/lib/studio/knowledge-v2-review-policy";
import type { ChangeAction } from "@/lib/studio/knowledge-v2-review";
import { useBackoffRefresh } from "../../../../_components/auto-refresh";
import { useOptionalKnowledgeChatPanel } from "../../../../_components/knowledge-chat-panel";
import { useKnowledgeRequestIds } from "../../use-knowledge-request";
import { submitChangeCommand } from "../actions";
import { KnowledgeAsk } from "./knowledge-ask";
import { V2ChangeView } from "./v2-change-view";

const SETTLE_MS = 90_000;

export function V2ChangeReview({ change, locationId, subjectId, subjectName, path, canDecide, afterDecision }: {
  change: V2Change; locationId: string; subjectId: string; subjectName: string; path?: string[]; canDecide: boolean; afterDecision?: string;
}) {
  const router = useRouter();
  const panel = useOptionalKnowledgeChatPanel();
  const ids = useKnowledgeRequestIds();
  const [busy, setBusy] = useState<ChangeAction | null>(null);
  const inFlight = useRef(false);
  const [confirmUndo, setConfirmUndo] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const draftsReady = useKnowledgeDraftsReady();
  const draftKey = `studio:knowledge-edit:v1:${change.draftScope ?? ""}:${locationId}:${subjectId}:${change.id}`;
  const field = useRef<HTMLTextAreaElement>(null);
  const editOrigin = useRef<HTMLElement | null>(null);
  const [feedback, setFeedback] = useState<V2Feedback | null>(null);
  const [error, setError] = useState("");
  const [settling, setSettling] = useState(false);
  const focusChange = () => document.getElementById(`knowledge-update-${change.id}`)?.focus({ preventScroll: true });
  useEffect(() => {
    const card = document.getElementById(`knowledge-update-${change.id}`);
    card?.focus({ preventScroll: true });
    card?.scrollIntoView?.({ block: "nearest" });
  }, [change.id]);

  useEffect(() => {
    const age = change.decidedAt && change.state === "applied" ? Date.now() - new Date(change.decidedAt).getTime() : Infinity;
    if (!(age >= 0 && age < SETTLE_MS)) return;
    setSettling(true);
    const timer = window.setTimeout(() => setSettling(false), SETTLE_MS - age);
    return () => window.clearTimeout(timer);
  }, [change.decidedAt, change.state]);
  useBackoffRefresh(settling, 5000);

  function openEdit(origin?: HTMLElement) {
    if (inFlight.current) return;
    editOrigin.current = origin ?? document.getElementById(`edit-change-${change.id}`);
    if (!draftsReady) return;
    let saved: string | null = null;
    try { saved = sessionStorage.getItem(draftKey); } catch { /* Optional draft restoration. */ }
    setDraft(saved ?? change.after ?? "");
    setError("");
    setEditing(true);
  }

  function updateDraft(text: string) {
    setDraft(text);
    try { sessionStorage.setItem(draftKey, text); } catch { /* Optional draft restoration. */ }
  }

  function discuss(origin: HTMLElement) {
    panel?.discuss(<KnowledgeAsk key={change.id} locationId={locationId} subjectId={subjectId} setup={null}
      discussionId={change.id} draftScope={change.draftScope} onReturn={() => {
        panel.discuss(null);
        requestAnimationFrame(() => { if (origin.isConnected) origin.focus(); });
      }} />, origin);
  }

  async function decide(action: ChangeAction) {
    if (inFlight.current) return;
    const text = action === "edit" ? draft.trim() : undefined;
    const key = JSON.stringify([action, change.id, text]);
    inFlight.current = true;
    setBusy(action);
    setError("");
    setConfirmUndo(false);
    try {
      const query = new URLSearchParams(window.location.search);
      const scope = { updates: query.get("updates") ?? undefined, binding: query.get("binding") ?? undefined, runs: query.get("runs") ?? undefined };
      const response = await submitChangeCommand(locationId, { action, subjectId, changeId: change.id, requestId: ids.idFor(key), text, scope });
      if (!response.ok) {
        setError(response.error);
        return;
      }
      ids.complete(key);
      const result = describeV2Outcome(action, response.data);
      setFeedback(result);
      if (result.tone === "done") {
        try { sessionStorage.removeItem(draftKey); } catch { /* Optional draft restoration. */ }
        setEditing(false);
        if (action !== "undo") panel?.discuss(null);
        const destination = response.data.nextHref ?? afterDecision;
        if (action !== "undo" && destination) {
          router.replace(destination, { scroll: false });
          return;
        }
      } else if (result.refresh) setEditing(false);
      if (result.refresh) router.refresh();
      requestAnimationFrame(focusChange);
    } catch {
      setError("The result could not be confirmed. Try again to check the same request.");
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }

  const canReview = canDecide && (change.reason !== "conflict" || change.canResolveConflict !== false);
  const waiting = change.state === "pending" && canReview && feedback?.tone !== "done";
  const keepable = waiting && !v2KeepDisabledReason(change, canDecide);
  const editable = keepable && !change.videoConcept && !!change.after && ["add", "revise", "merge"].includes(change.kind);

  useEffect(() => {
    if (!waiting || editing || confirmUndo) return;
    function key(event: KeyboardEvent) {
      if (inFlight.current || event.repeat || event.defaultPrevented || event.isComposing
        || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (!(event.target instanceof HTMLElement) || event.target.isContentEditable
        || event.target.closest("input, textarea, select, [role=dialog], [role=alertdialog], [role=menu], [data-ask-ai]")) return;
      const pressed = event.key.toLowerCase();
      if (pressed === "e" && editable) {
        event.preventDefault();
        openEdit();
      } else if (pressed === "k" && keepable) {
        event.preventDefault();
        void decide("keep");
      } else if (pressed === "s") {
        event.preventDefault();
        void decide("skip");
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  return <div data-review-command-pending={busy ? "true" : undefined}>
    <V2ChangeView change={change} subjectName={subjectName} path={path} canDecide={canReview} busy={busy}
      feedback={feedback} error={editing ? "" : error} confirmUndo={confirmUndo} onConfirmUndo={setConfirmUndo} onDecide={action => void decide(action)}
      onEdit={editable ? openEdit : undefined} onDiscuss={panel && change.quotes.length ? discuss : undefined} />
    <Dialog open={editing} onOpenChange={open => { if (!inFlight.current) setEditing(open); }}>
      <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto"
        onOpenAutoFocus={event => { event.preventDefault(); field.current?.focus(); }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          if (editOrigin.current?.isConnected && !editOrigin.current.matches(":disabled")) editOrigin.current.focus();
          else focusChange();
        }}>
        <DialogHeader>
          <DialogTitle>Edit takeaway</DialogTitle>
          <DialogDescription>Keep the edited text and refresh its headline and bullets.</DialogDescription>
        </DialogHeader>
        <form className="grid gap-3" onSubmit={event => { event.preventDefault(); void decide("edit"); }}>
          <label htmlFor="knowledge-review-edit">Takeaway text</label>
          <Textarea id="knowledge-review-edit" ref={field} rows={5} value={draft} maxLength={1200} disabled={!!busy}
            onChange={event => updateDraft(event.target.value)} />
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={!!busy} onClick={() => setEditing(false)}>Back to review</Button>
            <Button type="submit" disabled={!!busy || !draft.trim()}>{busy === "edit" ? "Saving…" : "Keep edit"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </div>;
}
