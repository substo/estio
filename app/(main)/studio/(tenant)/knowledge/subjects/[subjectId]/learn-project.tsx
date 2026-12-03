"use client";

import { useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { LearnAreaView, LearnProjectView, LearnQuestionView } from "@/lib/studio/knowledge-learn-project";
import type { KnowledgeCheckoutState } from "@/lib/studio/knowledge-watches";
import type { AnalysisRouteSummary } from "@/lib/studio/knowledge-analysis-route-policy";
import { subjectHref, updatesHref } from "@/lib/studio/knowledge-screens-presenter";
import { useOptionalKnowledgeChatPanel } from "../../../../_components/knowledge-chat-panel";
import { changeLearnProject } from "./learn-project-actions";

export function LearnProjectControl({ locationId, subjectId, project, checkoutState, route, initiallyOpen = false }: {
  locationId: string; subjectId: string; project: LearnProjectView | null;
  checkoutState?: KnowledgeCheckoutState; route: AnalysisRouteSummary; initiallyOpen?: boolean;
}) {
  const panel = useOptionalKnowledgeChatPanel();
  const router = useRouter();
  const paths = checkoutState?.checkouts.map(checkout => checkout.path) ?? [];
  const [open, setOpen] = useState(initiallyOpen);
  const [pending, transition] = useTransition();
  const [error, setError] = useState("");
  const [folder, setFolder] = useState(project?.target.repoPath ?? paths[0] ?? "");
  const [branch, setBranch] = useState(project?.target.branch ?? "");
  const [history, setHistory] = useState(project?.target.includeCommits ?? false);
  const [continued, setContinued] = useState(false);
  const focusChat = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const request = useRef<{ key: string; id: string } | null>(null);
  const estimating = project?.status === "estimating";
  const running = project?.status === "running";
  const paused = project?.status === "paused";
  const estimate = project?.status === "estimated" && project.target.repoPath === folder &&
    project.target.branch === branch && project.target.includeCommits === history ? project.estimate : undefined;

  useEffect(() => {
    if (!estimating && !running && !continued) return;
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") router.refresh(); }, 4000);
    return () => window.clearInterval(timer);
  }, [router, estimating, running, continued]);
  useEffect(() => {
    if (project?.status) setContinued(false);
  }, [project?.status]);

  function submit(action: "prepare" | "start" | "resume" | "cancel") {
    setError("");
    transition(async () => {
      const target = { repoPath: folder, branch: branch.trim(), includeCommits: history };
      const key = JSON.stringify(target);
      if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
      const result = await changeLearnProject(locationId, subjectId,
        action === "prepare" ? { action, target, requestId: request.current.id } : { action });
      if (result.error) { setError(result.error); return; }
      request.current = null;
      if (action === "start") { focusChat.current = true; setOpen(false); }
      if (action !== "cancel") setContinued(true);
      router.refresh();
    });
  }

  if ((running || paused || estimating) && !open) return <div className="flex flex-wrap items-center gap-2">
    <span role="status" className="text-sm text-muted-foreground">{paused ? "Learning paused" : estimating ? "Estimating" : "Learning project"}</span>
    {project?.canControl && paused && <Button variant="outline" disabled={pending} onClick={() => submit("resume")}>Resume</Button>}
    {project?.canControl && <Button variant="outline" disabled={pending} onClick={() => submit("cancel")}>Cancel</Button>}
    {error && <span role="alert" className="text-sm text-destructive">{error}</span>}
  </div>;

  return <Dialog open={open} onOpenChange={next => { setOpen(next); setError(""); }}>
    <DialogTrigger asChild><Button ref={trigger} variant="outline" className="min-h-11">Learn this project</Button></DialogTrigger>
    <DialogContent className="max-h-[90dvh] overflow-y-auto" onCloseAutoFocus={event => {
      if (!focusChat.current || !panel) return;
      event.preventDefault();
      focusChat.current = false;
      panel.show(trigger.current ?? undefined);
    }}>
      <DialogHeader>
        <DialogTitle>Learn this project</DialogTitle>
        <DialogDescription>Read the selected Git branch and its AI coding conversations using your Mac subscription.</DialogDescription>
      </DialogHeader>
      <form className="space-y-4" onSubmit={(event: FormEvent) => { event.preventDefault(); submit(estimate ? "start" : "prepare"); }}>
        <div className="grid gap-1">
          <Label htmlFor="learn-folder">Project folder</Label>
          <select id="learn-folder" className="min-h-11 w-full rounded-md border bg-background px-2 text-sm" required
            value={folder} disabled={pending || estimating} onChange={event => setFolder(event.target.value)}>
            <option value="">Choose an allowed folder</option>
            {paths.map(path => <option key={path} value={path}>{path}</option>)}
          </select>
          {!paths.length && <Link href="/settings/computer" className="text-sm text-primary underline">Manage allowed folders</Link>}
        </div>
        <div className="grid gap-1">
          <Label htmlFor="learn-branch">Branch</Label>
          <Input id="learn-branch" value={branch} placeholder={estimate?.branch || "Checked-out branch"} maxLength={100}
            disabled={pending || estimating} onChange={event => setBranch(event.target.value)} />
        </div>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" className="size-4" checked={history} disabled={pending || estimating}
            onChange={event => setHistory(event.target.checked)} />
          Include commit history
        </label>
        <p className="text-sm">{route.text} <Link href={route.changeHref} className="text-primary underline">Change</Link></p>
        {estimating && <p role="status" className="text-sm text-muted-foreground">Counting product areas and owner exchanges on your Mac…</p>}
        {estimate && <div role="status" className="space-y-1 rounded-lg border p-3 text-sm">
          <p>About {estimate.areas} areas and {estimate.exchanges} owner exchanges</p>
          <p>{estimate.minutes[0]}–{estimate.minutes[1]} minutes · {estimate.tokens.map(tokens => tokens.toLocaleString()).join("–")} tokens</p>
          <p className="text-muted-foreground">Branch {estimate.branch || "at the current revision"}</p>
        </div>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {paused && <p role="status" className="text-sm">The estimate paused. Close this dialog to resume or cancel.</p>}
        <DialogFooter>
          <Button type="submit" disabled={!paths.includes(folder) || !route.ready || pending || estimating || paused}>
            {pending ? "Sending…" : estimate ? "Start learning" : "Get estimate"}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}

export function LearnUpdatesButton({ subjectId, updates, questions }: { subjectId: string; updates: number; questions: number }) {
  const panel = useOptionalKnowledgeChatPanel();
  const label = <>Updates{updates + questions > 0 && <Badge variant="secondary">{updates + questions}</Badge>}</>;
  if (panel && questions) return <Button variant="outline" className="min-h-11 gap-2" onClick={event => panel.show(event.currentTarget)}>{label}</Button>;
  return <Button asChild variant="outline" className="min-h-11 gap-2"><Link href={updatesHref(subjectId)}>{label}</Link></Button>;
}

export function LearnAreaCard({ area }: { area: LearnAreaView }) {
  const { card, reason } = area.result;
  return <section className="space-y-3 rounded-xl border bg-card p-4" aria-label={area.name}>
    <div className="flex flex-wrap items-center gap-2">
      <h2 className="text-lg font-semibold">{card?.headline.text ?? area.name}</h2>
      <Badge variant="secondary">{area.stale ? "Stale" : card ? "Verified" : "Awaiting verification"}</Badge>
      {area.result.partial && <Badge variant="outline">Unconfirmed</Badge>}
    </div>
    <p className="text-sm">{card?.summary.text ?? area.result.area.purpose}</p>
    {reason && <p className="text-sm text-muted-foreground">{reason}</p>}
    {card && <details className="space-y-3">
      <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">Read area card</summary>
      <h3 className="text-sm font-semibold">How it works</h3>
      <ol className="list-decimal space-y-3 pl-5 text-sm">{card.steps.map((step, index) => <li key={index}>
        {step.text}<ul className="text-xs text-muted-foreground">{step.citations.map((item, index) => <li key={index} className="break-all">{item.path}:{item.line}</li>)}</ul>
      </li>)}</ol>
      {([["Decisions", card.decisions], ["Owner quotes", card.quotes], ["Open items", card.openItems], ["History", card.history]] as const).map(([label, items]) =>
        items.length > 0 && <div key={label} className="space-y-1"><h3 className="text-sm font-semibold">{label}</h3>
          <ul className="space-y-1 text-sm">{items.map((item, index) => <li className="break-words" key={index}>{item.statement}</li>)}</ul></div>)}
    </details>}
  </section>;
}

export function LearnAreaList({ project, subjectId }: { project: LearnProjectView; subjectId: string }) {
  return <section className="space-y-2" aria-label="Product areas">
    {project.core && <div className="rounded-xl border bg-card p-4">
      <h2 className="text-lg font-semibold">{project.core.oneLine.text}</h2>
      {project.core.oneLine.status === "guess" && <Badge variant="outline">Unconfirmed</Badge>}
      <details className="mt-1 text-sm"><summary className="min-h-10 cursor-pointer py-2">Core idea</summary>
        <ul className="space-y-2">{project.core.lines.map((line, index) => <li key={index}>{line.text} {line.status === "guess" && <Badge variant="outline">Unconfirmed</Badge>}</li>)}</ul>
      </details>
    </div>}
    {project.areas.length > 0 && <nav aria-label="Product areas">
      <ul className="grid gap-2 sm:grid-cols-2">{project.areas.map(area => <li key={area.topicId}>
        <Link href={subjectHref(subjectId, area.topicId)} className="block min-h-11 rounded-lg border bg-card p-3 text-sm hover:bg-muted focus-visible:outline focus-visible:outline-ring">
          <span className="font-medium">{area.name}</span>
          {area.result.card && <Badge variant="secondary" className="ml-1">{area.stale ? "Stale" : "Verified"}</Badge>}
          <span className="mt-1 block text-muted-foreground">{area.result.card?.headline.text ?? area.result.area.purpose}</span>
        </Link>
      </li>)}</ul>
    </nav>}
  </section>;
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

function QuestionCard({ question, locationId, subjectId }: { question: LearnQuestionView; locationId: string; subjectId: string }) {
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
  return <article className="space-y-2 rounded-lg border p-3 text-sm">
    <div className="flex flex-wrap gap-2"><Badge variant="outline">Unconfirmed</Badge>{question.area && <span>{question.area}</span>}</div>
    <h3 className="font-medium">{question.body.text}</h3>
    <p className="text-muted-foreground">{question.body.why}</p>
    {question.body.guess && <p>{question.body.guess}</p>}
    {editing && <form className="space-y-2" onSubmit={event => { event.preventDefault(); send("edit"); }}>
      <Label htmlFor={`learn-answer-${question.id}`}>Your answer</Label>
      <Textarea id={`learn-answer-${question.id}`} value={answer} maxLength={1200} required autoFocus
        onChange={event => setAnswer(event.target.value)} />
      <Button size="sm" type="submit" disabled={pending || !answer.trim()}>Save answer</Button>
    </form>}
    <div className="flex flex-wrap gap-1">
      {question.body.guess && !editing && <Button size="sm" variant="outline" disabled={pending} onClick={() => send("accept")}>Accept guess</Button>}
      {!editing && <Button size="sm" variant="outline" disabled={pending} onClick={() => setEditing(true)}>{question.body.guess ? "Edit answer" : "Answer"}</Button>}
      <Button size="sm" variant="ghost" disabled={pending} onClick={() => send("skip")}>Skip</Button>
    </div>
    {error && <p role="alert" className="text-destructive">{error}</p>}
  </article>;
}
