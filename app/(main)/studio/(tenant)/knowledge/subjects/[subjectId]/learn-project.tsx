"use client";

import { useRef, useState, useTransition, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { LearnProjectView, LearnQuestionView } from "@/lib/studio/knowledge-learn-project";
import type { KnowledgeCheckoutState } from "@/lib/studio/knowledge-watches";
import { useOptionalKnowledgeChatPanel } from "../../../../_components/knowledge-chat-panel";
import { changeLearnProject } from "./learn-project-actions";

const folderName = (path: string) => path.replace(/\/+$/, "").split("/").pop() ?? path;

/** Starts learning the project overview on the Knowledge agent by sending it a chat message for the chosen allowed folder. */
export function LearnProjectControl({ checkoutState, initiallyOpen = false }: { checkoutState?: KnowledgeCheckoutState; initiallyOpen?: boolean }) {
  const panel = useOptionalKnowledgeChatPanel();
  const names = [...new Set(checkoutState?.checkouts.map(checkout => folderName(checkout.path)) ?? [])];
  const [open, setOpen] = useState(initiallyOpen);
  const [folder, setFolder] = useState(names[0] ?? "");
  const trigger = useRef<HTMLButtonElement>(null);
  const start = (name: string) => { setOpen(false); panel?.send(`Learn the project overview of ${name}`, trigger.current ?? undefined); };

  if (!names.length) return <Link href="/settings/computer" className="studio-action">Allow a project folder to learn</Link>;
  if (names.length === 1) return <Button ref={trigger} type="button" variant={null} size={null} className="studio-action studio-action-primary"
    disabled={!panel} onClick={() => start(names[0])}>Learn project overview</Button>;
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><Button ref={trigger} variant={null} size={null} className="studio-action studio-action-primary">Learn project overview</Button></DialogTrigger>
    <DialogContent className="studio-visual-dialog max-h-[90dvh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>Learn project overview</DialogTitle>
        <DialogDescription>The Knowledge agent reads this folder on your Mac, then proposes cited takeaways for you to review. A later run learns only what changed.</DialogDescription>
      </DialogHeader>
      <form className="space-y-4" onSubmit={(event: FormEvent) => { event.preventDefault(); if (folder) start(folder); }}>
        <div className="grid gap-1">
          <Label htmlFor="learn-folder">Project folder</Label>
          <select id="learn-folder" className="min-h-11 w-full rounded-md border bg-background px-2 text-sm" required value={folder} onChange={event => setFolder(event.target.value)}>
            {names.map(name => <option key={name} value={name}>{name}</option>)}
          </select>
        </div>
        <DialogFooter><Button type="submit" disabled={!folder}>Learn project overview</Button></DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}

export function LearnProjectChat({ project, locationId, subjectId }: { project: LearnProjectView; locationId: string; subjectId: string }) {
  return <div className="space-y-2">
    {(project.status === "running" || project.status === "paused" || project.narration.length > 0) && <details open={project.status === "running"} className="rounded-lg border px-3 open:pb-3">
      <summary className="min-h-11 cursor-pointer py-3 font-medium">Project learning</summary>
      <ul className="space-y-1 text-sm text-muted-foreground">{project.narration.map((line, index) => <li key={index}>{line}</li>)}</ul>
      {project.status === "paused" && <p className="mt-2 text-sm">Learning paused. Completed stages are saved.</p>}
    </details>}
    {project.questions.map(question => <QuestionCard key={question.id} question={question} locationId={locationId} subjectId={subjectId} />)}
  </div>;
}

export function QuestionCard({ question, locationId, subjectId }: { question: LearnQuestionView; locationId: string; subjectId: string }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [answer, setAnswer] = useState(question.body.guess);
  const [error, setError] = useState("");
  const [pending, transition] = useTransition();
  const send = (action: "accept" | "edit" | "skip") => {
    setError("");
    transition(async () => {
      const result = await changeLearnProject(locationId, subjectId, { action, id: question.id, answer: action === "edit" ? answer : undefined });
      if (result.error) setError(result.error);
      else { setEditing(false); router.refresh(); }
    });
  };
  if (question.profileUpdate) return <div className="rounded-lg border p-3 text-sm">
    <p className="font-medium">Proposed business profile update</p>
    <p>{question.profileUpdate.value}</p>
    <Link href="/studio/brand-profile" className="text-primary underline">Open business profile</Link>
  </div>;
  if (question.status !== "open") return null;
  return <article className="studio-question space-y-1">
    <div className="knowledge-group-label font-semibold text-[color:var(--studio-unconfirmed)]">Unconfirmed</div>
    <h3 className="font-semibold">{question.body.text}</h3>
    <p className="text-[0.84375rem] text-[color:var(--studio-body)]">{question.body.why}</p>
    {question.body.guess && <p className="studio-question-guess"><span className="text-xs font-semibold text-[color:var(--studio-unconfirmed)]">Best guess</span> {question.body.guess}</p>}
    {editing && <form className="space-y-2" onSubmit={event => { event.preventDefault(); send("edit"); }}>
      <Label htmlFor={`learn-answer-${question.id}`}>Your answer</Label>
      <Textarea id={`learn-answer-${question.id}`} value={answer} maxLength={1200} required autoFocus
        onChange={event => setAnswer(event.target.value)} />
      <Button size={null} variant={null} className="studio-action studio-action-primary studio-action-compact" type="submit" disabled={pending || !answer.trim()}>Save answer</Button>
    </form>}
    <div className="flex flex-wrap gap-1.5 pt-1">
      {question.body.guess && !editing && <Button size={null} variant={null} className="studio-action studio-action-primary studio-action-compact" disabled={pending} onClick={() => send("accept")}>Accept</Button>}
      {!editing && <Button size={null} variant={null} className="studio-action studio-action-compact" disabled={pending} onClick={() => setEditing(true)}>{question.body.guess ? "Edit" : "Answer"}</Button>}
      <Button size={null} variant={null} className="studio-action studio-action-compact" disabled={pending} onClick={() => send("skip")}>Skip</Button>
    </div>
    {error && <p role="alert" className="text-destructive">{error}</p>}
  </article>;
}
