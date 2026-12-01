"use client";

import { startTransition, useActionState, useEffect, useId, useState } from "react";
import { Github, Globe2, ListTree, MessageSquare, Plus, Rss, Youtube } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { KnowledgeWatch, KnowledgeWatchSource } from "@/lib/studio/knowledge-base";
import { changeSourceAction, saveSourceAction } from "./actions";

type Labels = Record<KnowledgeWatchSource, string>;
type Identity = { locationId: string; subjectId: string };
const fieldClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

const icons = { youtube_channel: Youtube, web_page: Globe2, web_section: ListTree, rss: Rss, youtube_comments: MessageSquare, repository_docs: Github };
export function SourceTypeIcon({ type }: { type: KnowledgeWatchSource }) {
  const Icon = icons[type];
  return <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />;
}

export function SourceDialog({ locationId, subjectId, labels, watch }: Identity & { labels: Labels; watch?: KnowledgeWatch }) {
  const [open, setOpen] = useState(false);
  const [requestId, setRequestId] = useState("");
  const [type, setType] = useState<KnowledgeWatchSource>(watch?.source_type ?? "web_page");
  const [state, action, pending] = useActionState(saveSourceAction.bind(null, locationId, subjectId, watch?.id ?? null), {});
  const id = useId();
  const repo = type === "repository_docs";
  const fixedAuthority = repo ? "internal" : type === "youtube_comments" ? "community" : undefined;
  const targetLabel = repo ? "Checkout path on your Mac"
    : type === "youtube_channel" ? "Approved YouTube channel ID or URL"
    : type === "youtube_comments" ? "YouTube video or approved channel URL"
    : type === "rss" ? "Feed URL" : type === "web_section" ? "Start URL or sitemap URL" : "Page URL";
  useEffect(() => {
    if (state.success && state.requestId === requestId) setOpen(false);
  }, [state, requestId]);
  return <Dialog open={open} onOpenChange={next => {
    if (next) { setRequestId(crypto.randomUUID()); setType(watch?.source_type ?? "web_page"); }
    setOpen(next);
  }}>
    <DialogTrigger asChild>
      {watch
        ? <Button type="button" size="sm" variant="ghost" aria-label={`Edit ${watch.target.url ?? watch.target.repoPath}`}>Edit</Button>
        : <Button type="button" size="sm"><Plus aria-hidden className="size-4" /> Add source</Button>}
    </DialogTrigger>
    <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>{watch ? "Edit source" : "Add source"}</DialogTitle>
        <DialogDescription>Studio saves new evidence to the Library for this subject.</DialogDescription>
      </DialogHeader>
      <form onSubmit={event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        startTransition(() => action(form));
      }} className="grid gap-4">
        <input type="hidden" name="requestId" value={requestId} />
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-type`}>Source type</Label>
          <select id={`${id}-type`} name="sourceType" className={fieldClass} value={type} onChange={event => setType(event.target.value as KnowledgeWatchSource)}>
            {Object.entries(labels).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
          </select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-target`}>{targetLabel}</Label>
          <Input id={`${id}-target`} name="target" key={type} required maxLength={repo ? 1024 : 2048}
            defaultValue={watch?.source_type === type ? watch.target.repoPath ?? watch.target.url : ""} />
        </div>
        {type === "web_section" && <div className="grid gap-1.5">
          <Label htmlFor={`${id}-prefix`}>Include path prefix (optional)</Label>
          <Input id={`${id}-prefix`} name="pathPrefix" placeholder="/docs" maxLength={500}
            defaultValue={watch?.source_type === type ? String(watch.target.includePathPrefix ?? "") : ""} />
        </div>}
        {repo && <div className="grid gap-1.5">
          <Label htmlFor={`${id}-globs`}>Markdown globs (one per line)</Label>
          <Textarea id={`${id}-globs`} name="globs" rows={2} maxLength={2000}
            defaultValue={(watch?.target.includeGlobs ?? ["documentation/**/*.md", "README.md"]).join("\n")} />
          <p className="text-xs text-muted-foreground">The paired Mac must allow this checkout.</p>
        </div>}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-cadence`}>Check every</Label>
            <select id={`${id}-cadence`} name="cadence" className={fieldClass} defaultValue={watch?.cadence_hours ?? 24}>
              <option value="6">6 hours</option><option value="24">24 hours</option><option value="168">7 days</option>
            </select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-authority`}>Authority</Label>
            <select id={`${id}-authority`} name="authority" className={fieldClass} key={type} disabled={Boolean(fixedAuthority)}
              defaultValue={fixedAuthority ?? (watch?.source_type === type ? watch.authority : "expert")}>
              <option value="expert">Expert</option><option value="community">Community</option>
              {type !== "youtube_channel" && <option value="official">Official</option>}<option value="internal">Internal</option>
            </select>
          </div>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-trust`}>Approval mode</Label>
          <select id={`${id}-trust`} name="trust" className={fieldClass}
            defaultValue={watch?.trust_auto_apply === true ? "auto" : "ask"}>
            <option value="ask">Ask me first</option>
            <option value="auto">Apply automatically</option>
          </select>
        </div>
        {state.requestId === requestId && state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
        <DialogFooter><Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save source"}</Button></DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}

export function SourceButtons({ locationId, subjectId, watch, labels }: Identity & { watch: KnowledgeWatch; labels: Labels }) {
  const [state, action, pending] = useActionState(changeSourceAction.bind(null, locationId, subjectId, watch.id, watch.enabled ? "pause" : "enable"), {});
  const [approvalState, changeApproval, changingApproval] = useActionState(
    changeSourceAction.bind(null, locationId, subjectId, watch.id, watch.trust_auto_apply ? "ask" : "auto"), {},
  );
  const target = watch.target.url ?? watch.target.repoPath;
  const [runState, run, running] = useActionState(changeSourceAction.bind(null, locationId, subjectId, watch.id, "run"), {});
  const [deleteState, remove, deleting] = useActionState(changeSourceAction.bind(null, locationId, subjectId, watch.id, "delete"), {});
  // Refresh request IDs for separate user actions. React reuses them if an identical submission is in flight.
  function request(form: HTMLFormElement | null) {
    const input = form?.elements.namedItem("requestId") as HTMLInputElement | null;
    if (input) input.value = crypto.randomUUID();
  }
  return <div className="space-y-2">
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <form action={changeApproval} onSubmit={event => request(event.currentTarget)} className="basis-full">
        <input type="hidden" name="requestId" />
        <label className="inline-flex min-h-9 items-center gap-2 text-sm">
          <Switch type="submit" checked={watch.trust_auto_apply === true} disabled={changingApproval} aria-label={`Apply automatically for ${target}`} />
          {watch.trust_auto_apply ? "Apply automatically" : "Ask me first"}
        </label>
      </form>
      <form action={action} onSubmit={event => request(event.currentTarget)} className="mr-2">
        <input type="hidden" name="requestId" />
        <label className="inline-flex min-h-9 items-center gap-2 text-sm">
          <Switch type="submit" checked={watch.enabled} disabled={pending} aria-label={`Enable ${watch.target.url ?? watch.target.repoPath}`} />
          {watch.enabled ? "Enabled" : "Paused"}
        </label>
      </form>
      <form action={run} onSubmit={event => request(event.currentTarget)}>
        <input type="hidden" name="requestId" />
        <Button type="submit" size="sm" variant="outline" disabled={!watch.enabled || running}>{running ? "Queueing…" : "Run now"}</Button>
      </form>
      <SourceDialog locationId={locationId} subjectId={subjectId} labels={labels} watch={watch} />
      <AlertDialog>
        <AlertDialogTrigger asChild><Button type="button" size="sm" variant="ghost">Remove</Button></AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this source?</AlertDialogTitle>
            <AlertDialogDescription>Studio will stop checking this source. Previously saved Library records will stay available.</AlertDialogDescription>
          </AlertDialogHeader>
          <form action={remove} onSubmit={event => request(event.currentTarget)}>
            <input type="hidden" name="requestId" />
            {deleteState.error && <p role="alert" className="mb-3 text-sm text-destructive">{deleteState.error}</p>}
            <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><Button type="submit" variant="destructive" disabled={deleting}>{deleting ? "Removing…" : "Remove source"}</Button></AlertDialogFooter>
          </form>
        </AlertDialogContent>
      </AlertDialog>
    </div>
    {(approvalState.error || state.error || runState.error) && <p role="alert" className="text-sm text-destructive">{approvalState.error || state.error || runState.error}</p>}
    {runState.success && <p role="status" className="text-sm text-muted-foreground">{runState.success}</p>}
  </div>;
}
