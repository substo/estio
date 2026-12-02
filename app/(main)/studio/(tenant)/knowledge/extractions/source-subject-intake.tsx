"use client";

import { useEffect, useId, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { subjectTemplates } from "@/lib/studio/knowledge-subject-templates";
import { useStudioCommand } from "../../../_components/use-studio-command";
import { submitSubjectCommand } from "../subjects/actions";
import { useKnowledgeRequestIds } from "../use-knowledge-request";

export function RefreshKnowledgeIntake({ active }: { active: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => { if (!document.hidden) router.refresh(); }, 6000);
    return () => clearInterval(timer);
  }, [active, router]);
  return null;
}

export function SourceSubjectIntake({ locationId, recordId, subjects }: {
  locationId: string; recordId: string; subjects: Array<{ id: string; name: string }>;
}) {
  const router = useRouter();
  const ids = useKnowledgeRequestIds();
  const subjectField = useId();
  const command = useStudioCommand("/studio/knowledge/extractions/api");
  const [open, setOpen] = useState(false);
  const [selection, setSelection] = useState(subjects.length ? "" : "new");
  const [created, setCreated] = useState<{ id: string; name: string }[]>([]);
  const [name, setName] = useState("");
  const [template, setTemplate] = useState<keyof typeof subjectTemplates>("platform");
  const [busy, setBusy] = useState(false);
  const [createError, setCreateError] = useState("");
  const options = [...subjects, ...created.filter(item => !subjects.some(subject => subject.id === item.id))];
  const creating = selection === "new";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setCreateError("");
    try {
      let subjectId = selection;
      if (creating) {
        const key = JSON.stringify([name.trim(), template]);
        const result = await submitSubjectCommand(locationId, { action: "create", requestId: ids.idFor(key), name, template });
        if (!result.ok || !result.data.topicId) {
          setCreateError(result.ok ? "The subject is unavailable." : result.error);
          return;
        }
        subjectId = result.data.topicId;
        ids.complete(key);
        setCreated(items => [...items, { id: subjectId, name: name.trim() }]);
        setSelection(subjectId);
        setName("");
      }
      const result = await command.run({ action: "intake", requestId: crypto.randomUUID(), sourceId: recordId, subjectId });
      if (result?.ok) {
        setOpen(false);
        router.refresh();
      }
    } catch {
      setCreateError("The subject could not be confirmed. Retry to check the same request.");
    } finally {
      setBusy(false);
    }
  }

  return <Dialog open={open} onOpenChange={next => { if (!busy) setOpen(next); }}>
    <DialogTrigger asChild><Button type="button" className="min-h-11" size="sm">
      <Plus className="size-4" aria-hidden="true" /> Add to subject…
    </Button></DialogTrigger>
    <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-lg">
      <DialogHeader>
        <DialogTitle>Add to subject</DialogTitle>
        <DialogDescription>Studio uses this record’s saved evidence to propose updates for review.</DialogDescription>
      </DialogHeader>
      <form className="space-y-4" onSubmit={submit}>
        <div className="grid gap-1.5">
          <label htmlFor={subjectField} className="text-sm font-medium">Subject</label>
          <select id={subjectField} className="min-h-11 min-w-0 rounded-md border bg-background px-3"
            value={selection} onChange={event => setSelection(event.target.value)} disabled={busy || command.retry} required>
            <option value="">Choose a subject</option>
            {options.map(subject => <option key={subject.id} value={subject.id}>{subject.name}</option>)}
            <option value="new">Create a new subject</option>
          </select>
        </div>
        {creating ? <>
          <label className="grid gap-1.5 text-sm font-medium">Subject name
            <Input required maxLength={120} className="min-h-11" value={name} onChange={event => setName(event.target.value)} disabled={busy} />
          </label>
          <label className="grid gap-1.5 text-sm font-medium">Template
            <select className="min-h-11 min-w-0 rounded-md border bg-background px-3" value={template}
              onChange={event => setTemplate(event.target.value as keyof typeof subjectTemplates)} disabled={busy}>
              {Object.entries(subjectTemplates).map(([key, item]) => <option key={key} value={key}>{item.label}</option>)}
            </select>
          </label>
        </> : null}
        {createError || command.error ? <p role="alert" className="text-sm text-destructive">{createError || command.error}</p> : null}
        <DialogFooter><Button type="submit" className="min-h-11" disabled={busy || !selection || (creating && !name.trim())}>
          {busy ? "Queueing…" : command.retry ? "Retry request" : creating ? "Create subject and add" : "Add to subject"}
        </Button></DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
