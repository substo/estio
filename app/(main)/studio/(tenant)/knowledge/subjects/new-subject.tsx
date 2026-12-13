"use client";

import { ASK_AI } from "@/lib/branding/ask-ai";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Plus, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { subjectTemplates } from "@/lib/studio/knowledge-subject-templates";
import { lensLabels, subjectHref } from "@/lib/studio/knowledge-screens-presenter";
import { useKnowledgeRequestIds } from "../use-knowledge-request";
import { submitSubjectCommand } from "./actions";
import { startKnowledgeSetup } from "../_review/discussion-actions";

export function NewSubject({ locationId, businessName, canSetUp }: { locationId: string; businessName?: string; canSetUp: boolean }) {
  const router = useRouter();
  const ids = useKnowledgeRequestIds();
  const [open, setOpen] = useState(Boolean(businessName));
  const [name, setName] = useState(businessName ?? "");
  const [note, setNote] = useState("");
  const [template, setTemplate] = useState<keyof typeof subjectTemplates>(businessName ? "product" : "platform");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const lenses = subjectTemplates[template].lenses;

  async function create(withAgent: boolean) {
    if (pending) return;
    const key = JSON.stringify([name.trim(), template]);
    setPending(true);
    setError("");
    try {
      const result = await submitSubjectCommand(locationId, { action: "create", requestId: ids.idFor(key), name, template });
      if (!result.ok) {
        setError(result.error);
      } else if (result.data.topicId) {
        if (businessName) {
          const businessKey = key + ":business";
          const business = await submitSubjectCommand(locationId, { action: "ourBusiness", requestId: ids.idFor(businessKey), subjectId: result.data.topicId });
          if (!business.ok) { setError(business.error); return; }
          ids.complete(businessKey);
        }
        let setupQueued = false;
        if (withAgent) {
          const setupKey = JSON.stringify([result.data.topicId, note.trim()]);
          const setup = await startKnowledgeSetup(locationId, { requestId: ids.idFor(setupKey), subjectId: result.data.topicId, note });
          if (!setup.ok) { setError(setup.error); return; }
          ids.complete(setupKey);
          setupQueued = true;
        }
        ids.complete(key);
        setName("");
        setNote("");
        setOpen(false);
        router.push(subjectHref(result.data.topicId) + (setupQueued ? "?chat=setup" : ""));
      }
    } catch {
      setError("The subject could not be confirmed. Retry to check the same request.");
    } finally {
      setPending(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void create(canSetUp && (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") !== "manual");
  }

  return <Dialog open={open} onOpenChange={next => { if (!pending) setOpen(next); }}>
    <DialogTrigger asChild><Button size={null} variant={null} className="studio-action"><Plus className="size-4" aria-hidden="true" /> Add subject</Button></DialogTrigger>
    <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-lg">
      <DialogHeader>
        <DialogTitle>Add subject</DialogTitle>
        <DialogDescription>{businessName ? "Create a subject marked as our business." : "Choose what to track."}</DialogDescription>
      </DialogHeader>
      <form className="space-y-4" onSubmit={submit}>
        <label className="grid gap-1.5 text-sm font-medium">
          Name
          <Input className="min-h-11" value={name} onChange={event => setName(event.target.value)} maxLength={120} required disabled={pending} />
        </label>
        {canSetUp && <label className="grid gap-1.5 text-sm font-medium">
          Description (optional)
          <Textarea rows={2} maxLength={2000} value={note} onChange={event => setNote(event.target.value)} disabled={pending} />
        </label>}
        <details open={canSetUp ? undefined : true}>
          <summary className="cursor-pointer text-sm">Starting lenses</summary>
          <label className="mt-2 grid gap-1.5 text-sm font-medium">
            Template
            <select className="min-h-11 min-w-0 rounded-md border bg-background px-3" value={template} disabled={pending}
              onChange={event => setTemplate(event.target.value as keyof typeof subjectTemplates)}>
              {Object.entries(subjectTemplates).map(([key, item]) => <option value={key} key={key}>{item.label}</option>)}
            </select>
          </label>
          <p className="mt-2 text-sm text-muted-foreground">{lenses.length ? lenses.map(lens => lensLabels[lens]).join(" · ") : "No default lenses"}</p>
        </details>
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        <DialogFooter>
          {canSetUp && <Button type="submit" value="agent" className="min-h-11" disabled={pending || !name.trim()}>
            <Sparkles className="size-4" aria-hidden="true" /> {pending ? "Creating…" : `Set up with ${ASK_AI}`}
          </Button>}
          <Button type="submit" value="manual" variant={canSetUp ? "outline" : "default"} className="min-h-11" disabled={pending || !name.trim()}>
            {canSetUp ? "Create manually" : pending ? "Creating…" : "Create subject"}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
