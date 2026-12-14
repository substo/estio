"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { KnowledgeTopicNode } from "@/lib/studio/knowledge-base";
import type { TopicStructureChange, TopicStructureProposal } from "@/lib/studio/knowledge-screen-commands";
import { topicOptions } from "@/lib/studio/knowledge-screens-presenter";
import type { TopicStructurePreview } from "@/lib/studio/knowledge-topic-structure";
import { useKnowledgeRequestIds } from "../../use-knowledge-request";
import { submitSubjectCommand } from "../actions";
import { loadSplitStatements, previewSubjectTopicChange, submitSubjectTopicChange } from "../topic-structure-actions";

export type TopicOperation = TopicStructureChange["operation"];

const titles = { rename: "Rename topic", split: "Split topic", move: "Move topic", merge: "Merge topics", pins: "Topic pins" };
const instructions = {
  rename: "Enter the topic’s new name.",
  split: "Move selected Statements to a new topic beside this one.",
  move: "Choose a new parent for this topic and its subtopics.",
  merge: "Choose the topic that will receive these Statements and subtopics.",
  pins: "Protect the topic name and position independently.",
};
const statementLabel = (count: number) => `${count} ${count === 1 ? "Statement" : "Statements"}`;
const subtopicLabel = (count: number) => `${count} ${count === 1 ? "subtopic" : "subtopics"}`;

function previewText(change: TopicStructureChange, impact: TopicStructurePreview) {
  switch (change.operation) {
    case "rename": return `Rename “${impact.topicName}” to “${change.name}”.`;
    case "move": return `Move “${impact.topicName}” and ${subtopicLabel(impact.descendantCount)} under “${impact.destinationName}”.`;
    case "merge": return `Move ${statementLabel(impact.statementCount)} and ${subtopicLabel(impact.descendantCount)} from “${impact.topicName}” into “${impact.destinationName}”. Saved links will open the merged topic.`;
    case "split": return `Move ${statementLabel(impact.statementCount)} from “${impact.topicName}” into “${change.name}”. The original topic and its subtopics stay in place.`;
    case "pins": return `Save the pins for “${impact.topicName}”. Name ${change.namePinned ? "pinned" : "unpinned"}. Position ${change.positionPinned ? "pinned" : "unpinned"}.`;
  }
}

type Editor = { node: KnowledgeTopicNode; operation: TopicOperation };

export function TopicStructureDialog({ open, editor, tree, locationId, onSaved, onClose, restoreFocus }: {
  open: boolean; editor?: Editor & { opening: number }; tree: KnowledgeTopicNode; locationId: string;
  onSaved: (topicId: string, operation: TopicOperation) => void; onClose: () => void; restoreFocus: () => void;
}) {
  const [pending, setPending] = useState(false);
  const content = useRef<HTMLDivElement>(null);
  return <Dialog open={open} onOpenChange={next => { if (!next && !pending) onClose(); }}>
    <DialogContent ref={content} className="studio-visual max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-lg data-[state=closed]:animate-none"
      onOpenAutoFocus={event => {
        event.preventDefault();
        requestAnimationFrame(() => content.current?.querySelector<HTMLElement>("input, select")?.focus());
      }}
      onCloseAutoFocus={event => {
        event.preventDefault();
        restoreFocus();
      }}>
      {editor ? <TopicStructureForm key={editor.opening} node={editor.node} operation={editor.operation}
        tree={tree} locationId={locationId} pending={pending} setPending={setPending} onSaved={onSaved} /> : null}
    </DialogContent>
  </Dialog>;
}

function TopicStructureForm({ node, operation, tree, locationId, pending, setPending, onSaved }: Editor & {
  tree: KnowledgeTopicNode; locationId: string; pending: boolean;
  setPending: (pending: boolean) => void; onSaved: (topicId: string, operation: TopicOperation) => void;
}) {
  const root = node.id === tree.id;
  const ids = useKnowledgeRequestIds();
  const review = useRef<HTMLHeadingElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const sawPreview = useRef(false);
  const [name, setName] = useState(operation === "split" ? "" : node.name);
  const [destinationId, setDestinationId] = useState("");
  const [namePinned, setNamePinned] = useState(!!node.namePinned);
  const [positionPinned, setPositionPinned] = useState(!!node.positionPinned);
  const [statementIds, setStatementIds] = useState<string[]>([]);
  const [preview, setPreview] = useState<{ proposal: TopicStructureProposal; impact: TopicStructurePreview }>();
  const [error, setError] = useState("");

  useEffect(() => {
    if (preview) {
      sawPreview.current = true;
      review.current?.focus();
    } else if (sawPreview.current) {
      form.current?.querySelector<HTMLElement>("input, select")?.focus();
    }
  }, [preview]);

  const branch = topicOptions(node);
  const inBranch = new Set(branch.map(({ node }) => node.id));
  const deepest = branch.reduce((depth, { node }) => Math.max(depth, node.depth), node.depth);
  const destinations = operation === "move" || operation === "merge" ? topicOptions(tree).filter(({ node: candidate }) =>
    !inBranch.has(candidate.id) && (operation !== "move" || candidate.id !== node.parent_id)
    && candidate.depth + deepest - node.depth + Number(operation === "move") <= 8) : [];
  const topicId = node.id;
  let change: TopicStructureChange;
  switch (operation) {
    case "rename": change = { operation, topicId, name: name.trim() }; break;
    case "split": change = { operation, topicId, name: name.trim(), statementIds }; break;
    case "move":
    case "merge": change = { operation, topicId, destinationId }; break;
    case "pins": change = { operation, topicId, namePinned, positionPinned }; break;
  }
  const valid = operation === "pins" ? namePinned !== !!node.namePinned || positionPinned !== !!node.positionPinned
    : operation === "rename" ? !!name.trim() && name.trim() !== node.name
    : operation === "split" ? !!name.trim() && statementIds.length > 0 : !!destinationId;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending || !valid || preview?.impact.blocked) return;
    setPending(true);
    setError("");
    try {
      if (!root && !preview) {
        const proposal = { subjectId: tree.id, change };
        const result = await previewSubjectTopicChange(locationId, proposal);
        if (result.ok) setPreview({ proposal, impact: result.data });
        else setError(result.error);
        return;
      }
      const key = preview?.impact.token ?? JSON.stringify(change);
      const requestId = ids.idFor(key);
      const result = preview
        ? await submitSubjectTopicChange(locationId, { action: "apply", proposal: preview.proposal, token: preview.impact.token, requestId })
        : await submitSubjectCommand(locationId, { action: "renameSubject", subjectId: tree.id, name, requestId });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      ids.complete(key);
      onSaved(result.data.topicId ?? tree.id, operation);
    } catch {
      setError("The change could not be confirmed. Retry to check the same request.");
    } finally {
      setPending(false);
    }
  }

  return <>
    <DialogHeader>
      <DialogTitle>{root ? "Rename subject" : titles[operation]}</DialogTitle>
      <DialogDescription>{root ? "Enter the subject’s new name." : instructions[operation]}</DialogDescription>
    </DialogHeader>
    <form ref={form} onSubmit={submit} className="min-w-0 space-y-4">
      {preview ? <div className="min-w-0 space-y-2 rounded-md border p-3 [overflow-wrap:anywhere]">
        <h3 ref={review} tabIndex={-1} className="font-medium">Review change</h3>
        <p className="text-sm">{previewText(preview.proposal.change, preview.impact)}</p>
        {preview.impact.blocked ? <p className="text-sm text-destructive">A topic pin blocks this change. Check the pins on the affected topics.</p> : null}
      </div> : null}
      <div hidden={!!preview} className="space-y-4">
        {operation === "rename" || operation === "split" ? <label className="grid gap-1.5 text-sm font-medium">
          {operation === "split" ? "New topic name" : "Name"}
          <Input required className="min-h-11" value={name} onChange={event => setName(event.target.value)} maxLength={120} disabled={pending} />
        </label> : null}
        {operation === "move" || operation === "merge" ? <label className="grid min-w-0 gap-1.5 text-sm font-medium">
          {operation === "move" ? "New parent" : "Merge into"}
          <select className="min-h-11 min-w-0 w-full rounded-md border bg-background px-3" required
            value={destinationId} onChange={event => setDestinationId(event.target.value)} disabled={pending}>
            <option value="">{destinations.length ? "Choose a destination" : "No available destinations"}</option>
            {destinations.map(({ node, path }) => <option value={node.id} key={node.id}>{path.join(" › ") || tree.name}</option>)}
          </select>
        </label> : null}
        {operation === "pins" ? <fieldset disabled={pending} className="grid gap-1">
          <legend className="sr-only">Pins for {node.name}</legend>
          <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={namePinned} onChange={event => setNamePinned(event.target.checked)} /> Pin name</label>
          <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={positionPinned} onChange={event => setPositionPinned(event.target.checked)} /> Pin position</label>
        </fieldset> : null}
        {operation === "split" ? <SplitStatements locationId={locationId} subjectId={tree.id} topicId={node.id}
          selected={statementIds} setSelected={setStatementIds} pending={pending} /> : null}
      </div>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <DialogFooter className="gap-2">
        {preview ? <Button type="button" variant="outline" className="min-h-11" disabled={pending} onClick={() => {
          setPreview(undefined);
          setError("");
        }}>Back</Button> : null}
        {!preview?.impact.blocked ? <Button type="submit" className="min-h-11" disabled={pending || !valid}>
          {pending ? "Working…" : root ? "Save name" : preview ? "Apply change" : "Preview change"}
        </Button> : null}
      </DialogFooter>
    </form>
  </>;
}

function SplitStatements({ locationId, subjectId, topicId, selected, setSelected, pending }: {
  locationId: string; subjectId: string; topicId: string; selected: string[]; setSelected: (ids: string[]) => void; pending: boolean;
}) {
  const [items, setItems] = useState<Array<{ id: string; label: string }>>([]);
  const [next, setNext] = useState<string>();
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async (after?: string) => {
    setLoading(true);
    setError("");
    try {
      const result = await loadSplitStatements(locationId, { subjectId, topicId, after });
      if (result.ok) {
        setItems(current => after ? [...current, ...result.data.items] : result.data.items);
        setNext(result.data.next);
        setLoaded(true);
      } else setError(result.error);
    } catch {
      setError("Statements could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [locationId, subjectId, topicId]);

  useEffect(() => { void load(); }, [load]);

  return <fieldset className="min-w-0 space-y-2 text-sm" disabled={pending}>
    <legend className="font-medium">Statements to move</legend>
    {loading ? <p role="status">Loading Statements…</p> : null}
    {error ? <p role="alert" className="text-destructive">{error}</p> : null}
    {loaded && items.length === 0 ? <p>No approved Statements are placed directly in this topic.</p> : null}
    {items.length > 0 ? <>
      <p className="text-muted-foreground" aria-live="polite">{selected.length} selected</p>
      <ul className="max-h-52 space-y-1 overflow-y-auto rounded-md border px-2">
        {items.map(item => <li key={item.id}>
          <label className="flex min-h-11 items-center gap-2 py-1 [overflow-wrap:anywhere]">
            <input type="checkbox" checked={selected.includes(item.id)}
              onChange={event => setSelected(event.target.checked ? [...selected, item.id] : selected.filter(id => id !== item.id))} />
            <span className="min-w-0">{item.label}</span>
          </label>
        </li>)}
      </ul>
    </> : null}
    {next || error ? <Button type="button" variant="outline" disabled={loading} onClick={() => void load(next)}>
      {error ? "Retry" : "Show more Statements"}
    </Button> : null}
  </fieldset>;
}
