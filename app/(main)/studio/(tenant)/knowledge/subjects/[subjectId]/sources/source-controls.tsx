"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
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
import { CODE_BACKFILLS, CODE_DEFAULT_REF, DEFAULT_CODE_BACKFILL, codeBackfillLabel } from "@/lib/studio/knowledge-code-policy";
import { CONVERSATION_AGENTS, CONVERSATION_AGENT_LABELS, isLocalProjectType, LOCAL_PROJECT, LOCAL_PROJECT_DESCRIPTION, LOCAL_PROJECT_LABEL, LOCAL_PROJECT_PART_HINTS, localProjectName, CONVERSATION_WINDOWS, DEFAULT_CONVERSATION_WINDOW, conversationWindowLabel, type ConversationSourceProposal } from "@/lib/studio/knowledge-conversations-policy";
import type { KnowledgeCheckoutState } from "@/lib/studio/knowledge-watches";
import type { AnalysisRouteSummary } from "@/lib/studio/knowledge-analysis-route-policy";
import type { KnowledgeWatch, KnowledgeWatchSource } from "@/lib/studio/knowledge-base";
import { changeCheckoutAction, changeSourceAction, saveSourceAction } from "./actions";

type Labels = Record<KnowledgeWatchSource, string>;
type SourceChoice = KnowledgeWatchSource | typeof LOCAL_PROJECT;
type Checkout = { path: string; t3: boolean };
type Identity = { locationId: string; subjectId: string };
const fieldClass = "h-10 w-full min-w-0 max-w-full truncate rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Which AI analyses this source, in plain words, with a link to change it. A clear warning when none is ready. */
export function AnalysisRouteNote({ route }: { route?: AnalysisRouteSummary | null }) {
  if (!route) return null;
  return <p role={route.ready ? undefined : "alert"} className={`text-sm leading-6 [overflow-wrap:anywhere] ${route.ready ? "text-muted-foreground" : "text-destructive"}`}>
    {!route.ready && <AlertTriangle aria-hidden className="mr-1 inline-block size-4 align-text-bottom" />}
    {route.text}{" "}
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
  return <div className="min-w-0 space-y-3 rounded-md border p-3" aria-label="Project access on this Mac" role="group">
    {state.candidates.length === 0
      ? <p className="text-sm text-muted-foreground">Your Mac has not found other Git projects yet. It looks in Projects, Developer, code, src and your home folder, and in recent Claude Code and Codex sessions.</p>
      : <ul className="space-y-2">{state.candidates.map(item => <li key={item.path} className="flex items-center justify-between gap-2">
        <div className="min-w-0"><p className="text-sm font-medium [overflow-wrap:anywhere]">{item.name}</p><p title={item.path} className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{item.path}</p><p className="text-xs text-muted-foreground">Active {ago(item.lastActiveAt)}</p></div>
        <Button type="button" size="sm" variant="outline" className="min-h-11 shrink-0 sm:min-h-9" disabled={busy !== null || waiting !== null} onClick={() => void change({ allow: item.path })}>
          {busy === item.path || waiting === item.path ? "Allowing…" : "Allow"}</Button>
      </li>)}</ul>}
    {state.checkouts.length > 0 && <ul className="space-y-1 border-t pt-2" aria-label="Allowed projects">{state.checkouts.map(item => <li key={item.path} className="flex items-center justify-between gap-2">
      <span title={item.path} className="min-w-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{item.path}</span>
      <Button type="button" size="icon" variant="ghost" className="size-11 shrink-0 sm:size-8" aria-label={`Remove ${item.path} from allowed projects`} title="Remove from allowed projects"
        disabled={busy !== null || waiting !== null} onClick={() => void change({ remove: item.path })}><Trash2 aria-hidden className="size-4" /></Button>
    </li>)}</ul>}
    {message && <p role={message.error ? "alert" : "status"} className={`text-sm ${message.error ? "text-destructive" : "text-muted-foreground"}`}>{message.text}</p>}
  </div>;
}

const icons = { youtube_channel: Youtube, web_page: Globe2, web_section: ListTree, rss: Rss, youtube_comments: MessageSquare, repository_docs: Github, agent_conversations: MessagesSquare, code_changes: Github };
export function SourceTypeIcon({ type }: { type: KnowledgeWatchSource }) {
  const Icon = icons[type];
  return <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />;
}

export function SourceDialog({ locationId, subjectId, labels, watch, checkouts: legacyCheckouts = [], checkoutState, route, suggestion, onSourceAdded }: Identity & {
  labels: Labels; watch?: KnowledgeWatch; checkouts?: Checkout[]; suggestion?: ConversationSourceProposal;
  checkoutState?: KnowledgeCheckoutState; route?: AnalysisRouteSummary | null; onSourceAdded?: (id: string) => void;
}) {
  const router = useRouter();
  const checkouts: Checkout[] = checkoutState?.checkouts ?? legacyCheckouts;
  const [open, setOpen] = useState(false);
  const [requestId, setRequestId] = useState("");
  const initialType: SourceChoice = watch?.source_type ?? (suggestion ? LOCAL_PROJECT : "web_page");
  const [type, setType] = useState<SourceChoice>(initialType);
  // New Local projects offer both parts, on by default. Editing changes one existing part.
  const [includeCode, setIncludeCode] = useState(true);
  const [includeChats, setIncludeChats] = useState(true);
  const [checkout, setCheckout] = useState("");
  const [targetValue, setTargetValue] = useState("");
  const savedBackfill = watch?.target.backfill ?? DEFAULT_CODE_BACKFILL;
  const initialBackfill = CODE_BACKFILLS.some(value => value === savedBackfill) ? String(savedBackfill) : "custom";
  const [backfillMode, setBackfillMode] = useState(initialBackfill);
  const localProject = type === LOCAL_PROJECT;
  const conversation = type === "agent_conversations" || (localProject && includeChats);
  const code = type === "code_changes" || (localProject && includeCode);
  const requiresCheckout = conversation || code || localProject;
  const editingPart = Boolean(watch && isLocalProjectType(watch.source_type));
  const availableCheckout = checkouts.find(item => item.path === checkout);
  const [state, action, pending] = useActionState(saveSourceAction.bind(null, locationId, subjectId, watch?.id ?? null), {});
  const id = useId();
  const savedWatch = state.requestId === requestId && state.success ? state.watchId : undefined;
  const repo = type === "repository_docs";
  const fixedAuthority = repo ? "Expert · unverified by code" : requiresCheckout ? "Internal" : type === "youtube_comments" ? "Community" : undefined;
  const targetLabel = repo || requiresCheckout ? "Checkout on your Mac"
    : type === "youtube_channel" ? "Approved YouTube channel ID or URL"
    : type === "youtube_comments" ? "YouTube video or approved channel URL"
    : type === "rss" ? "Feed URL" : type === "web_section" ? "Start URL or sitemap URL" : "Page URL";
  const error = state.requestId === requestId ? state.error : undefined;

  useEffect(() => {
    if (savedWatch) setOpen(false);
  }, [savedWatch]);

  function selectType(next: SourceChoice) {
    setType(next);
    setTargetValue(watch?.source_type === next ? watch.target.repoPath ?? watch.target.url ?? "" : "");
  }

  return <Dialog open={open} onOpenChange={next => {
    if (!next && pending) return;
    if (next) {
      setRequestId(crypto.randomUUID());
      selectType(initialType);
      setIncludeCode(true);
      setIncludeChats(true);
      setBackfillMode(initialBackfill);
      setCheckout(watch?.target.repoPath ?? (checkouts.some(item => item.path === suggestion?.repoPath)
        ? suggestion?.repoPath ?? "" : checkouts.length === 1 ? checkouts[0].path : ""));
    }
    setOpen(next);
  }}>
    <DialogTrigger asChild>
      {watch
        ? <Button type="button" size="sm" variant="ghost" aria-label={`Edit ${watch.target.url ?? watch.target.repoPath}`}>Edit</Button>
        : <Button type="button" size="sm"><Plus aria-hidden className="size-4" /> {suggestion ? "Set up local project" : "Add source"}</Button>}
    </DialogTrigger>
    <DialogContent
      className="flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] min-w-0 flex-col gap-0 overflow-hidden rounded-lg p-0 motion-reduce:animate-none"
      onCloseAutoFocus={event => {
        if (!savedWatch || watch) return;
        event.preventDefault();
        if (onSourceAdded) onSourceAdded(savedWatch);
        else router.push(`/studio/knowledge/subjects/${subjectId}/sources?added=${encodeURIComponent(savedWatch)}`);
      }}>
      <DialogHeader className="shrink-0 px-4 pb-4 pr-11 pt-5 text-left sm:pl-6">
        <DialogTitle>{watch ? (editingPart ? `Edit ${LOCAL_PROJECT_LABEL} · ${labels[watch.source_type]}` : "Edit source") : "Add source"}</DialogTitle>
        <DialogDescription>Studio saves new evidence to the Library for this subject.</DialogDescription>
      </DialogHeader>
      <form onSubmit={event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        startTransition(() => action(form));
      }} className="flex min-h-0 min-w-0 flex-col">
        <input type="hidden" name="requestId" value={requestId} />
        <div className="min-w-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden overscroll-contain px-4 py-2 sm:px-6">
          <div className="grid min-w-0 grid-cols-1 gap-1.5">
            {editingPart
              ? <><input type="hidden" name="sourceType" value={type} />
                <p className="text-sm"><span className="font-medium">{labels[type as KnowledgeWatchSource]}</span> <span className="text-muted-foreground">· part of a {LOCAL_PROJECT_LABEL.toLowerCase()}</span></p></>
              : <>
                <Label htmlFor={`${id}-type`}>Source type</Label>
                <select id={`${id}-type`} name="sourceType" className={fieldClass} value={type} aria-describedby={localProject ? `${id}-type-help` : undefined}
                  onChange={event => selectType(event.target.value as SourceChoice)}>
                  {Object.entries(labels).filter(([value]) => !isLocalProjectType(value)).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
                  <option value={LOCAL_PROJECT}>{LOCAL_PROJECT_LABEL}</option>
                </select>
                {localProject && <p id={`${id}-type-help`} className="text-xs text-muted-foreground">{LOCAL_PROJECT_DESCRIPTION}</p>}
              </>}
          </div>
          <div className="grid min-w-0 grid-cols-1 gap-1.5">
            <Label htmlFor={`${id}-target`}>{targetLabel}</Label>
            {requiresCheckout ? <>
              <select id={`${id}-target`} name="target" className={fieldClass} required title={checkout || undefined}
                aria-describedby={checkout ? `${id}-path` : undefined} value={checkout} onChange={event => setCheckout(event.target.value)}>
                <option value="">{checkouts.length ? "Choose an allowed project" : "No allowed projects yet"}</option>
                {checkouts.map(item => <option key={item.path} value={item.path} title={item.path}>
                  {item.path.split("/").filter(Boolean).at(-1) || item.path}
                </option>)}
              </select>
              {checkout && <p id={`${id}-path`} title={checkout} className="line-clamp-2 text-xs text-muted-foreground [overflow-wrap:anywhere]">{checkout}</p>}
            </> : <Input id={`${id}-target`} name="target" key={type} required maxLength={repo ? 1024 : 2048}
              className="min-w-0 max-w-full" title={targetValue || undefined} list={repo && checkouts.length ? `${id}-projects` : undefined}
              value={targetValue} onChange={event => setTargetValue(event.target.value)} />}
            {repo && checkouts.length > 0 && <datalist id={`${id}-projects`}>
              {checkouts.map(item => <option key={item.path} value={item.path} />)}
            </datalist>}
            {(requiresCheckout || repo) && (checkoutState
              ? <details className="min-w-0">
                <summary className="min-h-10 cursor-pointer py-2 text-sm font-medium text-primary">Allow another project</summary>
                <CheckoutPicker locationId={locationId} state={checkoutState} onAllowed={requiresCheckout ? setCheckout : setTargetValue} />
              </details>
              : requiresCheckout && !checkouts.length && <p className="text-sm text-muted-foreground">Allow a checkout in the Studio repository configuration on your paired Mac.</p>)}
          </div>
          {localProject && <fieldset className="min-w-0">
            <legend className="text-sm font-medium">Read from this project</legend>
            {([["includeCode", "code_changes", includeCode, setIncludeCode], ["includeChats", "agent_conversations", includeChats, setIncludeChats]] as const).map(([name, part, on, set]) =>
              <label key={name} className="flex min-h-11 items-start gap-2 py-1 text-sm">
                <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-primary" name={name} checked={on} onChange={event => set(event.target.checked)} />
                <span><span className="font-medium">{labels[part]}</span><br /><span className="text-xs text-muted-foreground">{LOCAL_PROJECT_PART_HINTS[part]}</span></span>
              </label>)}
            {!includeCode && !includeChats && <p role="alert" className="text-xs text-destructive">Choose at least one.</p>}
          </fieldset>}
          {code && <>
            <div className="grid min-w-0 grid-cols-1 gap-1.5">
              <Label htmlFor={`${id}-ref`}>Branch ref</Label>
              <Input id={`${id}-ref`} name="ref" required maxLength={100} defaultValue={String(watch?.target.ref ?? CODE_DEFAULT_REF)} />
              <p className="text-xs text-muted-foreground">Your Mac reads the branch’s committed code.</p>
            </div>
            <div className="grid min-w-0 grid-cols-1 gap-1.5">
              <Label htmlFor={`${id}-code-backfill`}>Backfill</Label>
              <select id={`${id}-code-backfill`} name="backfill" className={fieldClass}
                value={backfillMode} onChange={event => setBackfillMode(event.target.value)}>
                {CODE_BACKFILLS.map(value => <option key={value} value={value}>{codeBackfillLabel(value)}</option>)}
                <option value="custom">Custom commit count</option>
              </select>
              {backfillMode === "custom" && <>
                <Label htmlFor={`${id}-code-commit-limit`}>Number of recent commits</Label>
                <Input id={`${id}-code-commit-limit`} name="commitLimit" type="number" min={1} max={5000} required
                  defaultValue={initialBackfill === "custom" ? Number(savedBackfill) : DEFAULT_CODE_BACKFILL} />
              </>}
            </div>
          </>}
          {conversation && <>
            <fieldset className="min-w-0">
              <legend className="text-sm font-medium">AI coding agents</legend>
              <div className="flex flex-wrap gap-x-4">
                {CONVERSATION_AGENTS.map(agent => <label key={agent} className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="checkbox" className="size-4 shrink-0 accent-primary" name="agents" value={agent}
                    defaultChecked={Array.isArray(watch?.target.agents) ? watch.target.agents.includes(agent)
                      : suggestion?.agents?.includes(agent) ?? true} />
                  {CONVERSATION_AGENT_LABELS[agent]}
                </label>)}
              </div>
              {availableCheckout && !availableCheckout.t3 && <p className="text-xs text-destructive">T3 Code’s database is unreadable on this Mac.</p>}
              <p className="text-xs text-muted-foreground">Your Mac redacts excerpts before sending them to Studio.</p>
            </fieldset>
            <div className="grid min-w-0 grid-cols-1 gap-1.5">
              <Label htmlFor={`${id}-backfill`}>Backfill</Label>
              <select id={`${id}-backfill`} name="backfillDays" className={fieldClass} aria-describedby={`${id}-backfill-help`}
                defaultValue={String(watch?.target.backfillDays ?? suggestion?.backfillDays ?? DEFAULT_CONVERSATION_WINDOW)}>
                {CONVERSATION_WINDOWS.map(days => <option key={days} value={days}>{conversationWindowLabel(days)}</option>)}
              </select>
              <p id={`${id}-backfill-help`} className="text-xs text-muted-foreground">History is read oldest first, in batches.</p>
            </div>
          </>}
          {type === "web_section" && <div className="grid min-w-0 grid-cols-1 gap-1.5">
            <Label htmlFor={`${id}-prefix`}>Include path prefix (optional)</Label>
            <Input id={`${id}-prefix`} name="pathPrefix" placeholder="/docs" maxLength={500}
              defaultValue={watch?.source_type === type ? String(watch.target.includePathPrefix ?? "") : ""} />
          </div>}
          {repo && <div className="grid min-w-0 grid-cols-1 gap-1.5">
            <Label htmlFor={`${id}-globs`}>Markdown globs (one per line)</Label>
            <Textarea id={`${id}-globs`} name="globs" rows={2} maxLength={2000}
              defaultValue={(watch?.target.includeGlobs ?? ["documentation/**/*.md", "README.md"]).join("\n")} />
            <p className="text-xs text-muted-foreground">The paired Mac must allow this checkout.</p>
          </div>}
          <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="grid min-w-0 grid-cols-1 gap-1.5">
              <Label htmlFor={`${id}-cadence`}>Check every</Label>
              <select id={`${id}-cadence`} name="cadence" className={fieldClass} defaultValue={watch?.cadence_hours ?? suggestion?.cadenceHours ?? 24}>
                <option value="6">6 hours</option><option value="24">24 hours</option><option value="168">7 days</option>
              </select>
            </div>
            <div className="grid min-w-0 grid-cols-1 gap-1.5">
              <Label htmlFor={`${id}-trust`}>Approval mode</Label>
              <select key={type} id={`${id}-trust`} name="trust" className={fieldClass}
                defaultValue={watch?.source_type === type && watch.trust_auto_apply === true ? "auto" : "ask"}>
                <option value="ask">Ask me first</option>
                <option value="auto">Apply automatically</option>
              </select>
            </div>
          </div>
          {fixedAuthority ? <p className="text-sm text-muted-foreground">Authority <span className="font-medium text-foreground">{fixedAuthority}</span></p>
            : <div className="grid min-w-0 grid-cols-1 gap-1.5">
              <Label htmlFor={`${id}-authority`}>Authority</Label>
              <select id={`${id}-authority`} name="authority" className={fieldClass} key={type}
                defaultValue={watch?.source_type === type ? watch.authority : "expert"}>
                <option value="expert">Expert</option><option value="community">Community</option>
                {type !== "youtube_channel" && <option value="official">Official</option>}<option value="internal">Internal</option>
              </select>
            </div>}
          <AnalysisRouteNote route={route} />
        </div>
        <DialogFooter className="shrink-0 gap-2 border-t bg-background px-4 py-3 sm:items-center sm:px-6">
          {error && <p role="alert" className="min-w-0 flex-1 text-sm text-destructive [overflow-wrap:anywhere]">{error}</p>}
          <Button type="submit" className="min-h-11 shrink-0" disabled={pending || Boolean(savedWatch) || (requiresCheckout && !availableCheckout) || (localProject && !includeCode && !includeChats)}>
            {pending ? "Saving…" : "Save source"}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}

export function SourceButtons({ locationId, subjectId, watch, labels, checkouts, checkoutState, route }: Identity & {
  watch: KnowledgeWatch; labels: Labels; checkouts?: Checkout[]; checkoutState?: KnowledgeCheckoutState; route?: AnalysisRouteSummary | null;
}) {
  const [state, action, pending] = useActionState(changeSourceAction.bind(null, locationId, subjectId, watch.id, watch.enabled ? "pause" : "enable"), {});
  const [approvalState, changeApproval, changingApproval] = useActionState(
    changeSourceAction.bind(null, locationId, subjectId, watch.id, "approval"), {},
  );
  const [runState, run, running] = useActionState(changeSourceAction.bind(null, locationId, subjectId, watch.id, "run"), {});
  const [quickState, quickRun, quickRunning] = useActionState(changeSourceAction.bind(null, locationId, subjectId, watch.id, "quick_test"), {});
  const [deleteState, remove, deleting] = useActionState(changeSourceAction.bind(null, locationId, subjectId, watch.id, "delete"), {});
  const conversation = watch.source_type === "agent_conversations";
  const code = watch.source_type === "code_changes";
  const quickTest = conversation || code;
  const canReview = (watch.proposal_count ?? 0) > 0;
  const checkActive = Boolean(watch.check_status);
  useEffect(() => {
    if (quickState.success) toast.success(quickState.success);
  }, [quickState]);
  useEffect(() => {
    if (runState.success) toast.success(runState.success);
  }, [runState]);

  // Refresh request IDs for separate user actions. React reuses them if an identical submission is in flight.
  function request(form: HTMLFormElement | null) {
    const input = form?.elements.namedItem("requestId") as HTMLInputElement | null;
    if (input) input.value = crypto.randomUUID();
  }
  return <div className="min-w-0 space-y-3">
    {quickTest && !watch.quick_test_pending && <form action={quickRun} onSubmit={event => request(event.currentTarget)}>
      <input type="hidden" name="requestId" />
      <Button type="submit" size="sm" className="min-h-10" disabled={!watch.enabled || quickRunning || checkActive}
        aria-describedby={`quick-test-${watch.id}`}>
        <FlaskConical aria-hidden className="size-4" />{quickRunning ? "Queueing quick test…" : "Run quick test"}
      </Button>
      <p id={`quick-test-${watch.id}`} className="mt-1 text-xs text-muted-foreground">
        {checkActive ? "Available when the current check finishes." : code ? "Analyse the latest 20 commits." : "Read the newest whole conversation without moving the backfill."}
      </p>
    </form>}
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <form action={changeApproval} className="grid min-w-0 basis-full gap-1">
        <input type="hidden" name="requestId" />
        <Label htmlFor={`approval-${watch.id}`}>Approval</Label>
        <select id={`approval-${watch.id}`} name="approval" className={fieldClass}
          value={watch.trust_auto_apply ? "auto" : "ask"} disabled={changingApproval}
          onChange={event => {
            const form = event.currentTarget.form;
            if (!form) return;
            request(form);
            const values = new FormData(form);
            values.set("approval", event.currentTarget.value);
            startTransition(() => changeApproval(values));
          }}>
          <option value="ask">Ask me first</option>
          <option value="auto">Apply automatically</option>
        </select>
      </form>
      <form action={action} onSubmit={event => request(event.currentTarget)} className="mr-2">
        <input type="hidden" name="requestId" />
        <label className="inline-flex min-h-9 items-center gap-2 text-sm">
          <Switch type="submit" checked={watch.enabled} disabled={pending} aria-label="Source enabled" />
          {watch.enabled ? "Enabled" : "Paused"}
        </label>
      </form>
      <form action={run} onSubmit={event => request(event.currentTarget)}>
        <input type="hidden" name="requestId" />
        <Button type="submit" size="sm" disabled={!watch.enabled || running || quickRunning || checkActive} variant={quickTest || canReview ? "outline" : "default"}>{running ? "Queueing…" : "Run now"}</Button>
      </form>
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
    {(approvalState.error || state.error || runState.error || quickState.error) && <p role="alert" className="text-sm text-destructive [overflow-wrap:anywhere]">{approvalState.error || state.error || runState.error || quickState.error}</p>}
    {quickTest && <AnalysisRouteNote route={route} />}
  </div>;
}
