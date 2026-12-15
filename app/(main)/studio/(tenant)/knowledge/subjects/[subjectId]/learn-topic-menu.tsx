"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { MoreHorizontal } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuPortal, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { ConversationLearningStatus, TopicLearningStatus } from "@/lib/studio/knowledge-conversation-learning";
import { useAdaptiveRefresh } from "../../../../_components/auto-refresh";
import { learnTopic, learnTopicStatus } from "./conversation-learning-actions";

export function LearnTopicMenu({ locationId, subjectId, topicId, name, freshness, projects = [] }: {
  locationId: string; subjectId: string; topicId: string; name: string; freshness: TopicLearningStatus;
  projects?: Array<{ id: string; label: string; localOnly: boolean; lastLearned?: string; activeRequest?: string; status?: ConversationLearningStatus }>;
}) {
  const router = useRouter();
  const active = projects.find(project => project.activeRequest);
  const request = useRef<{ id: string; source?: string } | null>(
    active?.activeRequest ? { id: active.activeRequest, source: active.id } : null);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const [confirmSource, setConfirmSource] = useState<string | null>(null);
  const [reading, setReading] = useState(Boolean(active));
  const [error, setError] = useState("");
  const [live, setStatus] = useState<ConversationLearningStatus | null>(null);
  const recent = projects.filter(project => project.status && (project.status.detail || project.status.proposed || project.status.applied || project.status.state === "preparing" && project.status.passes));
  const outcomes = live && (reading || projects.length === 0 || !recent.length)
    ? [{ id: "latest", label: undefined, status: live }] : recent;

  useAdaptiveRefresh(reading, async () => {
    const current = request.current;
    if (!current) return;
    const result = await learnTopicStatus(locationId, current.id, current.source).catch(() => null);
    if (request.current !== current || !result) return;
    setStatus(result);
    if (result.state === "preparing") return;
    request.current = null;
    setReading(false);
    router.refresh();
  });

  async function start(source?: string) {
    if (!request.current || request.current.source !== source) request.current = { id: crypto.randomUUID(), source };
    setError("");
    setStatus(null);
    setReading(true);
    const result = await learnTopic(locationId, subjectId, topicId, request.current.id, source).catch(() => ({ error: "Could not confirm the request. Try again." }));
    if (result.error) {
      setError(result.error);
      setReading(false);
    }
  }

  function select(project?: { id: string; localOnly: boolean }) {
    if (project?.localOnly) setConfirmSource(project.id);
    else void start(project?.id);
  }

  return <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
    {!reading && projects.map(project => project.lastLearned && <span key={project.id} className="[overflow-wrap:anywhere]">
      {project.label} last read <time dateTime={project.lastLearned}>{project.lastLearned.slice(0, 10)}</time>
    </span>)}
    {!reading && projects.length === 0 && freshness.lastLearned && <span>
      Conversations last read <time dateTime={freshness.lastLearned}>{freshness.lastLearned.slice(0, 10)}</time>
    </span>}
    {projects.length === 0 && freshness.newConversations > 0 && <span>
      {freshness.newConversations} {freshness.newConversations === 1 ? "match" : "matches"} in indexed previews
    </span>}
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild><Button ref={menuTrigger} type="button" variant="ghost" size="icon" className="size-8"
        aria-label={`Learning actions for ${name}`}><MoreHorizontal className="size-4" aria-hidden="true" /></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {projects.length <= 1
          ? <DropdownMenuItem disabled={reading} onSelect={() => select(projects[0])}>Learn this topic</DropdownMenuItem>
          : <DropdownMenuSub>
            <DropdownMenuSubTrigger disabled={reading}>Learn this topic</DropdownMenuSubTrigger>
            <DropdownMenuPortal><DropdownMenuSubContent className="max-w-[min(26rem,85vw)]">
              {projects.map(project => <DropdownMenuItem key={project.id} className="break-all"
                onSelect={() => select(project)}>{project.label}{project.localOnly ? " · Local only" : ""}</DropdownMenuItem>)}
            </DropdownMenuSubContent></DropdownMenuPortal>
          </DropdownMenuSub>}
      </DropdownMenuContent>
    </DropdownMenu>
    <AlertDialog open={confirmSource !== null} onOpenChange={open => { if (!open) setConfirmSource(null); }}>
      <AlertDialogContent className="max-h-[90dvh] overflow-y-auto" onCloseAutoFocus={event => {
        event.preventDefault();
        menuTrigger.current?.focus();
      }}>
        <AlertDialogHeader>
          <AlertDialogTitle>Learn this topic on your Mac</AlertDialogTitle>
          <AlertDialogDescription>Ollama reads permitted committed code and selected exchanges on your Mac with cloud features off. The run waits for the installed Research model and uses no subscription or paid API. Studio saves proposals and redacted quotes as citations. Later uses of approved Knowledge follow the subject’s usual settings.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={() => { if (confirmSource) void start(confirmSource); }}>Learn this topic</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    {reading && <span role="status">{projects.length ? "Learning from the project…" : "Reading conversations…"}</span>}
    {error && <span role="alert">{error}</span>}
    {outcomes.map(({ id, label, status }) => status && <div key={id} className="flex flex-wrap gap-x-2">
      {label && projects.length > 1 && <span className="break-all">{label}</span>}
      {status.passes && status.state === "preparing" ? <span role="status">{status.passes} {status.passes === 1 ? "pass" : "passes"} saved</span> : null}
      {status.progress?.remaining ? <span>{status.progress.remaining} {status.progress.remaining === 1 ? "area" : "areas"} left</span> : null}
      {status.progress?.exchangesPending && <span>Conversation evidence remains</span>}
      {status.progress?.historyPending && <span>Commit history remains</span>}
      {status.proposed > 0 && <Link className="font-medium text-primary underline" href={status.href}>Review {status.proposed} {status.proposed === 1 ? "update" : "updates"}</Link>}
      {status.applied ? <span role="status">Applied {status.applied} {status.applied === 1 ? "change" : "changes"}</span> : null}
      {status.state === "none" && !status.applied && !status.detail && <span role="status">No new updates</span>}
      {(status.detail || status.state === "stopped") && <span role="status">{status.detail ?? "The Mac could not finish reading."}</span>}
    </div>)}
  </div>;
}
