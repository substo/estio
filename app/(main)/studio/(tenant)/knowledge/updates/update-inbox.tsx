"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Bot } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { matchesTriageFilter, TRIAGE_FILTER_LABELS, type AgentTriageMap, type TriageFilter } from "@/lib/studio/knowledge-triage-policy";
import type { KnowledgeUpdateEdits } from "@/lib/studio/knowledge-base";
import type { UpdateCommand } from "@/lib/studio/knowledge-screen-commands";
import type { KnowledgeUpdateCard } from "@/lib/studio/knowledge-screens-data";
import { canEditUpdate, undoDisabledReason, updateGroup } from "@/lib/studio/knowledge-screens-presenter";
import { EmptyKnowledge } from "../screen-ui";
import { useKnowledgeRequestIds } from "../use-knowledge-request";
import { clearUpdateTriageAction } from "../triage-actions";
import { alwaysApplyFromSource, submitUpdateCommand } from "./actions";
import { UpdateCard } from "./update-card";
import { ConflictChoice, UpdateEdit, type UpdateTopicOption } from "./update-edit";

const groups = ["New", "Changed", "Conflicts"] as const;
type Action = Exclude<UpdateCommand["action"], "bulkApply">;

const UPDATE_FILTERS: TriageFilter[] = ["agentKept", "agentSkipped", "needsYou"];

export function UpdateInbox({ locationId, cards, subjects, topics, canDecide, timeline, agent = {}, hasFeatureCards = false }: {
  agent?: AgentTriageMap; locationId: string; cards: KnowledgeUpdateCard[]; subjects: Record<string, string>;
  topics: Record<string, UpdateTopicOption[]>; canDecide: boolean; timeline: boolean; hasFeatureCards?: boolean;
}) {
  const router = useRouter();
  const ids = useKnowledgeRequestIds();
  const live = useRef<HTMLParagraphElement>(null);
  const locked = useRef(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [pending, setPending] = useState<string[]>([]);
  const [editing, setEditing] = useState(false);
  const [confirmed, setConfirmed] = useState<string[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState("");
  const busy = pending.length > 0;
  const [filter, setFilter] = useState<TriageFilter | null>(null);
  const [cleared, setCleared] = useState<string[]>([]);
  const agentNow: AgentTriageMap = Object.fromEntries(Object.entries(agent).filter(([id]) => !cleared.includes(id)));
  const hasAgent = !timeline && Object.keys(agentNow).length > 0;
  const counts = Object.fromEntries(UPDATE_FILTERS.map(name => [name, cards.filter(({ update }) => !confirmed.includes(update.id) && matchesTriageFilter(name, update.id, {}, agentNow)).length])) as Record<TriageFilter, number>;
  const allCards = cards.filter(({ update }) => (!confirmed.includes(update.id) || timeline) && (!filter || timeline || matchesTriageFilter(filter, update.id, {}, agentNow)));

  async function decide(action: Action, items: string[], edits?: KnowledgeUpdateEdits, editDialog = false) {
    if (locked.current || !items.length) return "Wait for the current update to finish.";
    const key = (updateId: string) => JSON.stringify([action, updateId, edits ?? {}]);
    const attempts = items.map(updateId => ({ updateId, requestId: ids.idFor(key(updateId)) }));
    const first = attempts[0];
    const command: UpdateCommand = attempts.length > 1 ? { action: "bulkApply", items: attempts }
      : action === "apply" ? { action, ...first, edits } : { action, ...first };
    locked.current = true;
    setPending(items);
    setEditing(editDialog);
    setStatus(action === "undo" ? "Undoing update…" : action === "dismiss" ? "Dismissing update…" : "Applying updates…");
    if (!editDialog) live.current?.focus();
    setErrors(current => Object.fromEntries(Object.entries(current).filter(([id]) => !items.includes(id))));
    let failure: string | null = null;
    try {
      const response = await submitUpdateCommand(locationId, command);
      if (!response.ok) {
        failure = response.error;
        setErrors(current => ({ ...current, ...Object.fromEntries(items.map(id => [id, response.error])) }));
        setStatus("The update could not be completed.");
        return failure;
      }
      const successes: string[] = [];
      const failures: Record<string, string> = {};
      for (const { updateId, result } of response.data) {
        if (result.ok) {
          successes.push(updateId);
          ids.complete(key(updateId));
        } else {
          failures[updateId] = result.error;
        }
      }
      failure = Object.values(failures)[0] ?? null;
      setErrors(current => ({ ...current, ...failures }));
      setSelected(current => current.filter(id => !successes.includes(id)));
      if (successes.length) {
        setConfirmed(current => [...current, ...successes]);
        // The edit dialog returns focus to the inbox when its applied card goes away.
        if (editDialog) requestAnimationFrame(() => live.current?.focus());
      }
      const verb = action === "undo" ? "undone" : action === "dismiss" ? "dismissed" : "applied";
      setStatus(successes.length
        ? `${successes.length} ${successes.length === 1 ? "update" : "updates"} ${verb}.${failure ? " Some updates still need review." : ""}`
        : "Review the message on the update before retrying.");
      if (successes.length) router.refresh();
    } catch {
      const unconfirmed = "The result could not be confirmed. Retry to check the same request.";
      failure = unconfirmed;
      setErrors(current => ({ ...current, ...Object.fromEntries(items.map(id => [id, unconfirmed])) }));
      setStatus("The result could not be confirmed.");
    } finally {
      locked.current = false;
      setPending([]);
      setEditing(false);
    }
    return failure;
  }

  function renderCard(card: KnowledgeUpdateCard, index: number) {
    const { update } = card;
    const id = update.id;
    const selectedCard = selected.includes(id);
    const headingId = `update-${id}`;
    const reason = confirmed.includes(id) ? "Already undone" : undoDisabledReason(card, canDecide);
    const error = errors[id];
    const select = canDecide && !timeline && update.action !== "contradict" ? <label className="flex size-11 shrink-0 cursor-pointer items-center justify-center">
      <input type="checkbox" className="size-4 accent-primary" checked={selectedCard} disabled={busy}
        aria-label={`Select update ${index + 1} for ${subjects[update.subject_id] ?? "subject"}`}
        onChange={event => setSelected(current => event.target.checked ? [...current, id] : current.filter(item => item !== id))} />
    </label> : null;
    const hidden = !timeline && !editing && pending.includes(id);
    return <div key={id} hidden={hidden}><UpdateCard card={timeline && confirmed.includes(id) && !update.undone_at
      ? { ...card, update: { ...update, undone_at: new Date().toISOString() } } : card} subjectName={subjects[update.subject_id] ?? "Subject"} selection={select} timeline={timeline} headingId={headingId}
      sourceAction={canDecide ? ({ watch, title }) => watch
        ? <AlwaysApplySource locationId={locationId} subjectId={update.subject_id} watchId={watch.id} title={title} disabled={busy} /> : null : undefined}>
      {!timeline && agentNow[id] ? <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <Badge variant="outline" className="gap-1 font-medium"><Bot aria-hidden="true" className="h-3 w-3" />{agentNow[id].decision === "keep" ? "Kept by agent" : "Skipped by agent"}</Badge>
        <span className="min-w-0 break-words">{agentNow[id].reason}</span>
        {canDecide ? <button type="button" className="min-h-8 text-primary underline disabled:opacity-50" disabled={busy}
          onClick={() => void clearUpdateTriageAction(locationId, [id]).then(result => { if (result.ok) setCleared(current => [...current, id]); })}>Undo agent decision</button> : null}
      </div> : null}
      {timeline ? <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Button type="button" className="min-h-11" variant="outline" disabled={Boolean(reason) || busy}
          aria-describedby={reason ? `${headingId}-undo` : undefined} onClick={() => void decide("undo", [id])}>Undo</Button>
        {reason ? <span id={`${headingId}-undo`} className="text-sm text-muted-foreground">{reason}</span> : null}
      </div> : canDecide ? <UpdateDecisions card={card} busy={busy} topics={topics[update.subject_id] ?? []}
        decide={(action, edits, dialog) => decide(action, [id], edits, dialog)} /> : null}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    </UpdateCard></div>;
  }

  return <div className="space-y-4">
    <p ref={live} tabIndex={-1} role="status" className="rounded-sm text-sm text-muted-foreground empty:sr-only">{status}</p>
    {!canDecide && !timeline && cards.length ? <p className="text-sm text-muted-foreground">An owner or admin can review these updates.</p> : null}
    {!timeline && canDecide && (allCards.some(({ update }) => update.action !== "contradict") || selected.length > 0) ? <div className="flex flex-wrap items-center gap-3">
      <Button type="button" className="min-h-11" disabled={busy || !selected.length} onClick={() => void decide("apply", selected)}>Apply selected{selected.length ? ` (${selected.length})` : ""}</Button>
      {selected.length ? <Button type="button" className="min-h-11" variant="ghost" disabled={busy} onClick={() => setSelected([])}>Clear selection</Button> : null}
    </div> : null}
    {hasAgent ? <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter by agent decision">
      <Button type="button" variant={filter === null ? "secondary" : "outline"} size="sm" className="min-h-11" aria-pressed={filter === null} onClick={() => setFilter(null)}>All updates</Button>
      {UPDATE_FILTERS.map(name => <Button key={name} type="button" variant={filter === name ? "secondary" : "outline"} size="sm" className="min-h-11" aria-pressed={filter === name}
        onClick={() => setFilter(name)}>{TRIAGE_FILTER_LABELS[name]} ({counts[name]})</Button>)}
    </div> : null}
    {!allCards.length && !busy && !hasFeatureCards ? <EmptyKnowledge title={timeline ? "No changes yet" : "No updates waiting"}>
      {timeline ? "Applied updates will appear here." : "Proposed changes will appear here for review."}
    </EmptyKnowledge> : null}
    {timeline ? <div className="space-y-3">{allCards.map(renderCard)}</div> : groups.map(group => {
      const items = allCards.filter(({ update }) => updateGroup(update.action) === group);
      const visibleCount = editing ? items.length : items.filter(({ update }) => !pending.includes(update.id)).length;
      return items.length ? <section key={group} aria-label={group} className="space-y-3" hidden={!visibleCount}>
        <h2 className="text-lg font-semibold">{group} <span className="text-sm font-normal text-muted-foreground">{visibleCount}</span></h2>
        {items.map(renderCard)}
      </section> : null;
    })}
  </div>;
}

function UpdateDecisions({ card, busy, topics, decide }: {
  card: KnowledgeUpdateCard; busy: boolean; topics: UpdateTopicOption[];
  decide: (action: Action, edits?: KnowledgeUpdateEdits, dialog?: boolean) => Promise<string | null>;
}) {
  const [winner, setWinner] = useState<KnowledgeUpdateEdits["winner"]>();
  const conflict = card.update.action === "contradict";
  return <div className="space-y-2">
    {conflict ? <ConflictChoice winner={winner} onChange={setWinner} disabled={busy} /> : null}
    <div className="flex flex-wrap gap-2">
      <Button type="button" className="min-h-11" disabled={busy || (conflict && !winner)}
        onClick={() => void decide("apply", conflict ? { winner } : undefined)}>Apply</Button>
      {canEditUpdate(card.update) ? <UpdateEdit card={card} topics={topics} disabled={busy} submit={edits => decide("apply", edits, true)} /> : null}
      <Button type="button" className="min-h-11" disabled={busy} variant="ghost" onClick={() => void decide("dismiss")}>Dismiss</Button>
    </div>
  </div>;
}

function AlwaysApplySource({ locationId, subjectId, watchId, title, disabled }: {
  locationId: string; subjectId: string; watchId: string; title: string; disabled: boolean;
}) {
  const router = useRouter();
  const ids = useKnowledgeRequestIds();
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  async function submit() {
    if (pending || saved) return;
    setPending(true);
    setError("");
    try {
      const result = await alwaysApplyFromSource(locationId, { subjectId, watchId, requestId: ids.idFor(watchId) });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      ids.complete(watchId);
      setSaved(true);
      router.refresh();
    } catch {
      setError("The change could not be confirmed. Retry to check the same request.");
    } finally {
      setPending(false);
    }
  }

  return <>
    <Button type="button" className="min-h-11 whitespace-normal text-left" variant="ghost" size="sm"
      aria-label={`Always apply from this source: ${title}`} disabled={disabled || pending || saved} onClick={() => void submit()}>
      {pending ? "Saving…" : saved ? "Approval mode saved" : "Always apply from this source"}
    </Button>
    {error ? <span role="alert" className="basis-full text-destructive">{error}</span> : null}
  </>;
}
