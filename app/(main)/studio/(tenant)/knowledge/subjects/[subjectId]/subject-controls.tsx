"use client";

import { useState, type FormEvent } from "react";
import { Check } from "lucide-react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { SynthesisRequestResult, TopicLayers } from "@/lib/studio/knowledge-synthesis";
import { useKnowledgeRequestIds } from "../../use-knowledge-request";
import { submitSubjectCommand } from "../actions";

const refreshMessages: Record<SynthesisRequestResult["outcome"], string> = {
  queued: "Summary refresh queued.",
  already_queued: "A summary refresh is already queued.",
  pinned: "Unpin the brief before refreshing.",
  empty: "Add approved takeaways before refreshing.",
  waiting_for_children: "Refresh the child topics first.",
  route_unavailable: "No summary model is available for this workspace. Check AI settings.",
};

export function SubjectControl({ locationId, topicId }: { locationId: string; topicId: string }) {
  const router = useRouter();
  const ids = useKnowledgeRequestIds();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean }>();
  async function submit() {
    if (pending) return;
    const key = topicId;
    setPending(true);
    setMessage(undefined);
    try {
      const requestId = ids.idFor(key);
      const result = await submitSubjectCommand(locationId, { action: "refresh", requestId, topicId });
      if (result.ok) {
        ids.complete(key);
        const outcome = result.data.synthesis;
        setMessage({
          text: outcome ? refreshMessages[outcome] : "Summary refresh requested.",
          error: outcome === "route_unavailable",
        });
        router.refresh();
      } else {
        setMessage({ text: result.error, error: true });
      }
    } catch {
      setMessage({ text: "The result could not be confirmed. Retry to check the same request.", error: true });
    } finally {
      setPending(false);
    }
  }

  return <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
    <Button type="button" className="min-h-11" variant="outline"
      disabled={pending} onClick={submit}>{pending ? "Refreshing…" : "Refresh summary"}</Button>
    {message ? <p role={message.error ? "alert" : "status"} className={`text-sm ${message.error ? "text-destructive" : "text-muted-foreground"}`}>{message.text}</p> : null}
  </div>;
}

export function OurBusinessToggle({ locationId, subjectId, marked }: { locationId: string; subjectId: string; marked: boolean }) {
  const router = useRouter();
  const ids = useKnowledgeRequestIds();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function toggle() {
    if (pending) return;
    const key = JSON.stringify([subjectId, !marked]);
    setPending(true);
    setError("");
    try {
      const result = await submitSubjectCommand(locationId, {
        action: "ourBusiness", requestId: ids.idFor(key), subjectId: marked ? null : subjectId,
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      ids.complete(key);
      router.refresh();
    } catch {
      setError("The change could not be confirmed. Try again.");
    } finally {
      setPending(false);
    }
  }

  return <>
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <button type="button" className="studio-chip min-h-9 hover:bg-muted" aria-pressed={marked}
            aria-label="Our business" aria-disabled={pending} aria-busy={pending} onClick={() => void toggle()}>
            {marked ? <><Check aria-hidden className="size-4 text-emerald-600 dark:text-emerald-400" />Our business</> : "Mark as our business"}
          </button>
        </TooltipTrigger>
        {marked && <TooltipContent>Mark as not our business</TooltipContent>}
      </Tooltip>
    </TooltipProvider>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </>;
}

export function BriefEditor({ locationId, topicId, brief, proposal }: {
  locationId: string; topicId: string; brief: TopicLayers | null;
  proposal?: { field: "headline" | "summary" | "brief"; text: string };
}) {
  const router = useRouter();
  const ids = useKnowledgeRequestIds();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function save(form: FormData | null) {
    if (pending) return;
    const layers = form ? {
      headline: String(form.get("headline") ?? ""),
      summary: String(form.get("summary") ?? ""),
      brief: String(form.get("brief") ?? ""),
    } : null;
    const key = JSON.stringify([topicId, layers]);
    setPending(true);
    setError("");
    try {
      const result = await submitSubjectCommand(locationId, { action: "editBrief", requestId: ids.idFor(key), topicId, layers });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      ids.complete(key);
      setOpen(false);
      router.refresh();
    } catch {
      setError("The change could not be confirmed. Retry to check the same request.");
    } finally {
      setPending(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void save(new FormData(event.currentTarget));
  }

  return <Dialog open={open} onOpenChange={next => { if (!pending) { setOpen(next); setError(""); } }}>
    <DialogTrigger asChild><Button variant="outline" className="min-h-11">{proposal ? "Review rewrite" : "Edit knowledge card"}</Button></DialogTrigger>
    <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-lg">
      <DialogHeader>
        <DialogTitle>Edit knowledge card</DialogTitle>
        <DialogDescription>These layers are reused by lists, agents and public drafts. Saving pins your version; unpinning lets a future refresh replace it.</DialogDescription>
      </DialogHeader>
      {open ? <form onSubmit={submit} className="space-y-4">
        <label className="grid gap-1.5 text-sm font-medium">
          Headline <span className="text-xs font-normal text-muted-foreground">Used in lists and public page titles.</span><Input name="headline" defaultValue={proposal?.field === "headline" ? proposal.text : brief?.headline} maxLength={120} required disabled={pending} />
        </label>
        <label className="grid gap-1.5 text-sm font-medium">
          Summary <span className="text-xs font-normal text-muted-foreground">The short explanation readers and agents see first.</span><Textarea name="summary" defaultValue={proposal?.field === "summary" ? proposal.text : brief?.summary} maxLength={600} rows={3} required disabled={pending} />
        </label>
        <label className="grid gap-1.5 text-sm font-medium">
          Working detail (Markdown) <span className="text-xs font-normal text-muted-foreground">Explain how the product works, the decisions behind it, and any open items.</span><Textarea name="brief" defaultValue={proposal?.field === "brief" ? proposal.text : brief?.brief} maxLength={12500} rows={10} required disabled={pending} />
        </label>
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        <DialogFooter>
          {brief?.pinned && !proposal ? <Button type="button" className="min-h-11" variant="outline" disabled={pending} onClick={() => void save(null)}>Use automatic updates</Button> : null}
          <Button type="submit" className="min-h-11" disabled={pending}>{pending ? "Saving…" : "Save and pin"}</Button>
        </DialogFooter>
      </form> : null}
    </DialogContent>
  </Dialog>;
}
