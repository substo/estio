"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { startTransition, useActionState, useEffect, useId, useState } from "react";
import { AlertTriangle, FlaskConical, Github, Globe2, ListTree, MessageSquare, MessagesSquare, Plus, Rss, Trash2, Youtube } from "lucide-react";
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
import { CONVERSATION_AGENTS, CONVERSATION_AGENT_LABELS, CONVERSATION_WINDOWS, DEFAULT_CONVERSATION_WINDOW, conversationWindowLabel, type ConversationSourceProposal } from "@/lib/studio/knowledge-conversations-policy";
import type { KnowledgeCheckoutState } from "@/lib/studio/knowledge-watches";
import type { AnalysisRouteSummary } from "@/lib/studio/knowledge-analysis-route-policy";
import type { KnowledgeWatch, KnowledgeWatchSource } from "@/lib/studio/knowledge-base";
import { changeCheckoutAction, changeSourceAction, quickTestSourceAction, saveSourceAction } from "./actions";

type Labels = Record<KnowledgeWatchSource, string>;
type Checkout = { path: string; t3: boolean };
type Identity = { locationId: string; subjectId: string };
const fieldClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Which AI analyses this source, in plain words, with a link to change it. A clear warning when none is ready. */
export function AnalysisRouteNote({ route }: { route?: AnalysisRouteSummary | null }) {
  if (!route) return null;
  return <p role={route.ready ? undefined : "alert"} className={`flex flex-wrap items-center gap-x-2 gap-y-1 text-sm ${route.ready ? "text-muted-foreground" : "text-destructive"}`}>
    {!route.ready && <AlertTriangle aria-hidden className="size-4 shrink-0" />}
    <span>{route.text}</span>
    <Link href={route.changeHref} className="inline-flex min-h-8 items-center text-primary underline">Change</Link>
  </p>;
}

const availabilityMessage = {
  no_mac: "No paired Mac found. Pair one in Settings → Computer, then choose a project here.",
  offline: "Your paired Mac is offline. Open the Studio companion on it, then choose a project.",
  update_needed: "Update the Studio companion on your Mac to choose projects here.",
  ready: "",
} as const;
const ago = (value: string) => {
  const days = Math.floor((Date.now() - Date.parse(value)) / 86_400_000);
  return Number.isFinite(days) && Date.parse(value) > 0 ? days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago` : "no recent activity";
};

/** Allowed projects with Remove, plus candidates the Mac found with Allow. Changes ride the Mac's saved setup. */
function CheckoutPicker({ locationId, state, onAllowed }: { locationId: string; state: KnowledgeCheckoutState; onAllowed: (path: string) => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [waiting, setWaiting] = useState<string | null>(null);
  useEffect(() => {
    if (!waiting) return;
    if (state.checkouts.some(item => item.path === waiting)) { onAllowed(waiting); setWaiting(null); return; }
    const timer = setInterval(() => router.refresh(), 3000);
    const stop = setTimeout(() => { setWaiting(null); setMessage({ text: "Your Mac has not confirmed yet. It applies changes when it next checks in.", error: true }); }, 90_000);
    return () => { clearInterval(timer); clearTimeout(stop); };
  }, [waiting, state.checkouts, router, onAllowed]);
  async function change(change: { allow: string } | { remove: string }) {
    const path = "allow" in change ? change.allow : change.remove;
    setBusy(path); setMessage(null);
    const result = await changeCheckoutAction(locationId, change);
    setBusy(null);
    if (result.error) { setMessage({ text: result.error, error: true }); return; }
    setMessage({ text: result.success ?? "", error: false });
    if ("allow" in change) setWaiting(path); else router.refresh();
  }
  if (state.availability !== "ready") return <p role="status" className="text-sm text-muted-foreground">{availabilityMessage[state.availability]}</p>;
  if (!state.canManage) return <p className="text-sm text-muted-foreground">Only a Location owner or admin can allow projects.</p>;
  return <div className="space-y-3 rounded-md border p-3" aria-label="Allow another project on this Mac" role="group">
    <p className="text-sm font-medium">Allow another project on this Mac</p>
    {state.candidates.length === 0
      ? <p className="text-sm text-muted-foreground">Your Mac has not found other Git projects yet. It looks in Projects, Developer, code, src and your home folder, and in recent Claude Code and Codex sessions.</p>
      : <ul className="max-h-48 space-y-1 overflow-y-auto">{state.candidates.map(item => <li key={item.path} className="flex items-center justify-between gap-2">
        <div className="min-w-0"><p className="truncate text-sm font-medium">{item.name}</p><p className="truncate text-xs text-muted-foreground">{item.path} · active {ago(item.lastActiveAt)}</p></div>
        <Button type="button" size="sm" variant="outline" className="min-h-11 shrink-0 sm:min-h-9" disabled={busy !== null || waiting !== null} onClick={() => void change({ allow: item.path })}>
          {busy === item.path || waiting === item.path ? "Allowing…" : "Allow"}</Button>
      </li>)}</ul>}
    {state.checkouts.length > 0 && <ul className="space-y-1 border-t pt-2" aria-label="Allowed projects">{state.checkouts.map(item => <li key={item.path} className="flex items-center justify-between gap-2">
      <span className="min-w-0 truncate text-xs text-muted-foreground">{item.path}</span>
      <Button type="button" size="icon" variant="ghost" className="size-11 shrink-0 sm:size-8" aria-label={`Remove ${item.path} from allowed projects`} title="Remove from allowed projects"
        disabled={busy !== null} onClick={() => void change({ remove: item.path })}><Trash2 aria-hidden className="size-4" /></Button>
    </li>)}</ul>}
    {message && <p role={message.error ? "alert" : "status"} className={`text-sm ${message.error ? "text-destructive" : "text-muted-foreground"}`}>{message.text}</p>}
  </div>;
}

const icons = { youtube_channel: Youtube, web_page: Globe2, web_section: ListTree, rss: Rss, youtube_comments: MessageSquare, repository_docs: Github, agent_conversations: MessagesSquare };
export function SourceTypeIcon({ type }: { type: KnowledgeWatchSource }) {
  const Icon = icons[type];
  return <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />;
}

export function SourceDialog({ locationId, subjectId, labels, watch, checkouts: legacyCheckouts = [], checkoutState, route, suggestion }: Identity & {
  labels: Labels; watch?: KnowledgeWatch; checkouts?: Checkout[]; suggestion?: ConversationSourceProposal;
  checkoutState?: KnowledgeCheckoutState; route?: AnalysisRouteSummary | null;
}) {
  const checkouts: Checkout[] = checkoutState?.checkouts ?? legacyCheckouts;
  const [open, setOpen] = useState(false);
  const [requestId, setRequestId] = useState("");
  const initialType = watch?.source_type ?? (suggestion ? "agent_conversations" : "web_page");
  const [type, setType] = useState<KnowledgeWatchSource>(initialType);
  const [checkout, setCheckout] = useState("");
  const conversation = type === "agent_conversations";
  const availableCheckout = checkouts.find(item => item.path === checkout);
  const [state, action, pending] = useActionState(saveSourceAction.bind(null, locationId, subjectId, watch?.id ?? null), {});
  const id = useId();
  const [quick, quickTest, quickPending] = useActionState(quickTestSourceAction.bind(null, locationId, subjectId), {});
  const savedWatch = state.requestId === requestId && state.success ? state.watchId : undefined;
  const repo = type === "repository_docs";
  const fixedAuthority = repo || conversation ? "internal" : type === "youtube_comments" ? "community" : undefined;
  const targetLabel = repo || conversation ? "Checkout path on your Mac"
    : type === "youtube_channel" ? "Approved YouTube channel ID or URL"
    : type === "youtube_comments" ? "YouTube video or approved channel URL"
    : type === "rss" ? "Feed URL" : type === "web_section" ? "Start URL or sitemap URL" : "Page URL";
  useEffect(() => {
    // A new coding-conversations source stays open so the owner can run a Quick test right away.
    if (state.success && state.requestId === requestId && !(conversation && !watch)) setOpen(false);
  }, [state, requestId, conversation, watch]);
  return <Dialog open={open} onOpenChange={next => {
    if (next) {
      setRequestId(crypto.randomUUID());
      setType(initialType);
      setCheckout(watch?.target.repoPath ?? (checkouts.some(item => item.path === suggestion?.repoPath)
        ? suggestion?.repoPath ?? "" : checkouts.length === 1 ? checkouts[0].path : ""));
    }
    setOpen(next);
  }}>
    <DialogTrigger asChild>
      {watch
        ? <Button type="button" size="sm" variant="ghost" aria-label={`Edit ${watch.target.url ?? watch.target.repoPath}`}>Edit</Button>
        : <Button type="button" size="sm"><Plus aria-hidden className="size-4" /> {suggestion ? "Set up coding conversations" : "Add source"}</Button>}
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
          {conversation ? <select id={`${id}-target`} name="target" className={fieldClass} required
            value={checkout} onChange={event => setCheckout(event.target.value)}>
            <option value="">{checkouts.length ? "Choose an allowed project" : "No allowed projects yet"}</option>
            {checkouts.map(item => <option key={item.path} value={item.path}>{item.path}</option>)}
          </select> : <Input id={`${id}-target`} name="target" key={type} required maxLength={repo ? 1024 : 2048}
            defaultValue={watch?.source_type === type ? watch.target.repoPath ?? watch.target.url : ""} /> }
          {conversation && (checkoutState
            ? <CheckoutPicker locationId={locationId} state={checkoutState} onAllowed={setCheckout} />
            : !checkouts.length && <p className="text-sm text-muted-foreground">Allow a checkout in the Studio repository configuration on your paired Mac.</p>)}
        </div>
        {conversation && <>
          <fieldset className="grid gap-1">
            <legend className="mb-1 text-sm font-medium">Coding agents</legend>
            {CONVERSATION_AGENTS.map(agent => <label key={agent} className="flex min-h-9 items-center gap-2 text-sm">
              <input type="checkbox" className="size-4 accent-primary" name="agents" value={agent}
                defaultChecked={Array.isArray(watch?.target.agents) ? watch.target.agents.includes(agent)
                  : suggestion?.agents?.includes(agent) ?? agent !== "t3_code"} />
              {CONVERSATION_AGENT_LABELS[agent]}
              {agent === "t3_code" && <span className="text-xs text-muted-foreground">{availableCheckout
                ? availableCheckout.t3 ? "Local snapshot" : "Snapshot unavailable on this Mac" : "Local snapshot"}</span>}
            </label>)}
          </fieldset>
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-backfill`}>Backfill</Label>
            <select id={`${id}-backfill`} name="backfillDays" className={fieldClass}
              defaultValue={String(watch?.target.backfillDays ?? suggestion?.backfillDays ?? DEFAULT_CONVERSATION_WINDOW)}>
              {CONVERSATION_WINDOWS.map(days => <option key={days} value={days}>{conversationWindowLabel(days)}</option>)}
            </select>
            <p className="text-xs text-muted-foreground">Everything reads oldest first in small batches over several checks, so the first run learns from the beginning.</p>
          </div>
          <p className="text-sm text-muted-foreground">Your Mac redacts conversation excerpts before sending them to Studio.</p>
        </>}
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
            <select id={`${id}-cadence`} name="cadence" className={fieldClass} defaultValue={watch?.cadence_hours ?? suggestion?.cadenceHours ?? 24}>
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
          <select key={type} id={`${id}-trust`} name="trust" className={fieldClass}
            defaultValue={watch?.source_type === type && watch.trust_auto_apply === true ? "auto" : "ask"}>
            <option value="ask">Ask me first</option>
            <option value="auto">Apply automatically</option>
          </select>
        </div>
        <AnalysisRouteNote route={route} />
        {state.requestId === requestId && state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
        {savedWatch && conversation && <div role="status" className="space-y-2 rounded-md border bg-muted/40 p-3 text-sm">
          <p>Source added. The first check starts soon and reads your history in small batches.</p>
          <p className="text-muted-foreground">Quick test reads only your newest conversation (about 20 turns) so you can judge the proposals now.</p>
          <div className="flex flex-wrap gap-2">
            <form action={quickTest} onSubmit={event => { (event.currentTarget.elements.namedItem("requestId") as HTMLInputElement).value = crypto.randomUUID(); }}>
              <input type="hidden" name="requestId" /><input type="hidden" name="watchId" value={savedWatch} />
              <Button type="submit" variant="outline" className="min-h-11" disabled={quickPending}><FlaskConical aria-hidden className="mr-2 size-4" />{quickPending ? "Starting…" : "Quick test"}</Button>
            </form>
            <Button type="button" variant="ghost" className="min-h-11" onClick={() => setOpen(false)}>Done</Button>
          </div>
          {quick.success && <p>{quick.success} <Link className="text-primary underline" href={`/studio/knowledge/updates?subject=${subjectId}`}>Open Updates</Link></p>}
          {quick.error && <p role="alert" className="text-destructive">{quick.error}</p>}
        </div>}
        <DialogFooter><Button type="submit" disabled={pending || Boolean(savedWatch && conversation) || conversation && !availableCheckout}>{pending ? "Saving…" : "Save source"}</Button></DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}

export function SourceButtons({ locationId, subjectId, watch, labels, checkouts, checkoutState, route }: Identity & {
  watch: KnowledgeWatch; labels: Labels; checkouts?: Checkout[]; checkoutState?: KnowledgeCheckoutState; route?: AnalysisRouteSummary | null;
}) {
  const [state, action, pending] = useActionState(changeSourceAction.bind(null, locationId, subjectId, watch.id, watch.enabled ? "pause" : "enable"), {});
  const [approvalState, changeApproval, changingApproval] = useActionState(
    changeSourceAction.bind(null, locationId, subjectId, watch.id, watch.trust_auto_apply ? "ask" : "auto"), {},
  );
  const target = watch.target.url ?? watch.target.repoPath;
  const [runState, run, running] = useActionState(changeSourceAction.bind(null, locationId, subjectId, watch.id, "run"), {});
  const [quickState, quickRun, quickRunning] = useActionState(changeSourceAction.bind(null, locationId, subjectId, watch.id, "quick_test"), {});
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
          <Switch type="submit" checked={watch.trust_auto_apply === true} disabled={changingApproval} aria-label={watch.trust_auto_apply ? `Switch ${target} to ask me first` : `Switch ${target} to apply automatically`} />
          {watch.trust_auto_apply ? "Apply automatically" : "Ask me first"}
        </label>
      </form>
      <form action={action} onSubmit={event => request(event.currentTarget)} className="mr-2">
        <input type="hidden" name="requestId" />
        <label className="inline-flex min-h-9 items-center gap-2 text-sm">
          <Switch type="submit" checked={watch.enabled} disabled={pending} aria-label={watch.enabled ? `Pause ${watch.target.url ?? watch.target.repoPath}` : `Resume ${watch.target.url ?? watch.target.repoPath}`} />
          {watch.enabled ? "Enabled" : "Paused"}
        </label>
      </form>
      <form action={run} onSubmit={event => request(event.currentTarget)}>
        <input type="hidden" name="requestId" />
        <Button type="submit" size="sm" variant="outline" disabled={!watch.enabled || running}>{running ? "Queueing…" : "Run now"}</Button>
      </form>
      {watch.source_type === "agent_conversations" && <form action={quickRun} onSubmit={event => request(event.currentTarget)}>
        <input type="hidden" name="requestId" />
        <Button type="submit" size="sm" variant="outline" className="min-h-9" disabled={!watch.enabled || quickRunning || watch.quick_test_pending}
          title="Read the newest conversation (about 20 turns) now, without moving the backfill">
          <FlaskConical aria-hidden className="mr-1.5 size-4" />{quickRunning || watch.quick_test_pending ? "Quick test running…" : "Quick test"}</Button>
      </form>}
      <SourceDialog locationId={locationId} subjectId={subjectId} labels={labels} watch={watch} checkouts={checkouts} checkoutState={checkoutState} route={route} />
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
    {(approvalState.error || state.error || runState.error || quickState.error) && <p role="alert" className="text-sm text-destructive">{approvalState.error || state.error || runState.error || quickState.error}</p>}
    {quickState.success && <p role="status" className="text-sm text-muted-foreground">{quickState.success} <Link className="text-primary underline" href={`/studio/knowledge/updates?subject=${subjectId}`}>Open Updates</Link></p>}
    {watch.source_type === "agent_conversations" && <AnalysisRouteNote route={route} />}
    {runState.success && <p role="status" className="text-sm text-muted-foreground">{runState.success}</p>}
  </div>;
}
