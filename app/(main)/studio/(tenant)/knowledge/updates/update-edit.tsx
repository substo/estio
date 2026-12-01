"use client";

import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import type { KnowledgeUpdateEdits } from "@/lib/studio/knowledge-base";
import { isKnowledgeLens, KNOWLEDGE_LENSES } from "@/lib/studio/knowledge-base-policy";
import type { KnowledgeUpdateCard } from "@/lib/studio/knowledge-screens-data";
import { lensLabels } from "@/lib/studio/knowledge-screens-presenter";

type Winner = NonNullable<KnowledgeUpdateEdits["winner"]>;

export function ConflictChoice({ winner, onChange, disabled }: { winner?: Winner; onChange: (value: Winner) => void; disabled: boolean }) {
  const id = useId();
  return <fieldset className="space-y-1" disabled={disabled}>
    <legend className="text-sm font-medium">Which takeaway should be preferred?</legend>
    <div className="flex flex-wrap gap-x-4">
      {([["target", "Existing statement"], ["proposed", "Proposed statement"]] as const).map(([value, label]) =>
        <label key={value} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
          <input type="radio" name={id} value={value} checked={winner === value} onChange={() => onChange(value)} className="size-4 accent-primary" /> {label}
        </label>)}
    </div>
  </fieldset>;
}

export type UpdateTopicOption = { id: string; label: string; path: string[] };

export function UpdateEdit({ card, topics, disabled, submit }: {
  card: KnowledgeUpdateCard; topics: UpdateTopicOption[]; disabled: boolean; submit: (edits: KnowledgeUpdateEdits) => Promise<string | null>;
}) {
  const { update } = card;
  const [open, setOpen] = useState(false);
  const [statement, setStatement] = useState(card.after ?? "");
  const [lens, setLens] = useState<string>(update.proposed_lens ?? "");
  const [topic, setTopic] = useState("");
  const [winner, setWinner] = useState<Winner>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const isConflict = update.action === "contradict";
  const selectClass = "min-h-11 w-full min-w-0 rounded-md border bg-background px-3";

  async function apply(event: FormEvent) {
    event.preventDefault();
    if (pending || !isKnowledgeLens(lens) || !statement.trim() || (isConflict && !winner)) return;
    setError("");
    setPending(true);
    try {
      const problem = await submit({ statement: statement.trim(), lens, topicPath: topics.find(item => item.id === topic)?.path, winner });
      if (problem) setError(problem);
      else setOpen(false);
    } finally {
      setPending(false);
    }
  }

  return <Dialog open={open} onOpenChange={next => { if (!pending) setOpen(next); }}>
    <DialogTrigger asChild><Button type="button" className="min-h-11" variant="outline" disabled={disabled}>Edit then apply</Button></DialogTrigger>
    <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-lg">
      <DialogHeader>
        <DialogTitle>Edit takeaway</DialogTitle>
        <DialogDescription>Review the statement, lens, and topic before applying this update.</DialogDescription>
      </DialogHeader>
      <form className="space-y-4" onSubmit={apply}>
        <label className="grid gap-1.5 text-sm font-medium">
          Statement
          <Textarea rows={4} value={statement} onChange={event => setStatement(event.target.value)} maxLength={4000} required disabled={pending} />
        </label>
        <label className="grid gap-1.5 text-sm font-medium">
          Lens
          <select className={selectClass} value={lens} onChange={event => setLens(event.target.value)} required disabled={pending}>
            <option value="">Choose a lens</option>
            {KNOWLEDGE_LENSES.map(item => <option key={item} value={item}>{lensLabels[item]}</option>)}
          </select>
        </label>
        <label className="grid gap-1.5 text-sm font-medium">
          Topic
          <select className={selectClass} value={topic} onChange={event => setTopic(event.target.value)} disabled={pending}>
            <option value="">Keep proposed topic</option>
            {topics.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label>
        {isConflict ? <ConflictChoice winner={winner} onChange={setWinner} disabled={pending} /> : null}
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        <DialogFooter><Button type="submit" className="min-h-11" disabled={pending || !statement.trim() || !lens || (isConflict && !winner)}>
          {pending ? "Applying…" : "Apply edited takeaway"}
        </Button></DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
