"use client";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { isResearchKey } from "@/lib/build/watch-finding";
import { DearBuildNavigation } from "./navigation";
import { CircleCheck, CircleHelp, Eye, FilePenLine, GitMerge, Lightbulb, MessageCircle, Pause, Rocket, Settings2, TriangleAlert, type LucideIcon } from "lucide-react";
import type { WorkspaceNode } from "@/lib/build/workspace-view";
import type { OwnerLookup } from "@/lib/build/owner-lookup-api";
import { difficulty, type Profile } from "@/lib/build/contract";
import { modelGuidance, unknownGuidance } from "@/lib/build/model-guidance";
import { loop } from "@/lib/build/factory-guide";
import { TalkEntry, TalkSheet, type PastTalk, type Talk, type TalkDraft, type TalkView } from "./talk";
import { talkIdOfJob } from "@/lib/build/conversations";
import { Playbook } from "./playbook";
import { btn, solid, field, label } from "./ui";
import { ConfirmButton } from "./confirm";
import { FormButton, FormPage, FormScope } from "@/components/form";
import { ago, canMerge, cp, OpenConversation, WorkflowControls, type Checkpoint, type Job } from "./progress";
import { IdentityProvider, type IdentityRefresh } from "./identity-session";
import { AppMap, ProductList } from "./product";
import { PendingDecisions } from "./pending-decisions";
import { PendingReview, useProductMemory, type ProductMemorySession } from "./product-memory";
import { useRouteComment } from "./review-note-delivery";
import { SavedComments } from "./saved-comments";
import type { GuidanceCapability } from "./review-note-guidance";
import { useProductNavigation } from "./product-navigation";
import { productMap } from "@/lib/build/features";
import type { Release } from "@/lib/build/release";
import type { PlaybookEdits } from "@/lib/build/playbook";
import type { MemoryEntry } from "@/lib/build/memory";
import type { Usage } from "@/lib/build/contract";
import { deriveWorkspaceStatus, heartbeatMaxAge, inventoryMaxAge, pendingBlockers, type WorkspaceStatus } from "./status";
import { DearBuildAccess, UnexpectedBuildStatus, useBuildRequests } from "./access-boundary";
import { OwnerLookupView } from "./owner-lookup";
import { parseLookup } from "./owner-lookup-read";
import { isSubjectConflict, reviewSubjectText, type TalkSelection } from "./talk-selection";
import { publicationSummaryFor } from "@/lib/build/publication-summary-api";
import type { PublicationSummaryReader } from "./publication-summary";

type Worker = { daily?: { enabled: boolean; profileId: string; lastRunDate?: string; gap?: { app:string; page:string; feature:string; source:string } }; quotaBuckets?: Record<string, { observedAt: string; reset: string }>; catalog?: CatalogModel[]; catalogAt?: string; autoApprove?: { mode: "off" | "record" | "on" }; head?: string; id?: string; lastSeenAt?: string; scannedAt?: string; playbook?: PlaybookEdits; usage?: Usage; memory?: MemoryEntry[]; docs?: { at?: string; files: { path: string; size: number }[] } };
type Data = { control: { paused: boolean; revision: number; profiles: Profile[]; worker: Worker } | null; release?: Release | null; nodes: WorkspaceNode[]; edges: { id?: string; fromId: string; toId: string; kind: string }[]; jobs: Job[]; talks?: Talk[]; pastTalks?: PastTalk[]; publicationComparison?: true; conditionalRouting?: true };
type Send = (command: unknown) => Promise<boolean>;
type CatalogModel = { provider: string; model: string; name: string };
type Tier = "off" | "routine" | "hard";

// Profiles are generated from catalog choices, never typed. One quota bucket per provider subscription.
const makeProfile = (m: CatalogModel, tier: "routine" | "hard", write: boolean): Profile => ({ id: `${m.provider}.${m.model}`, enabled: true, provider: m.provider, account: "default", billing: "subscription", model: m.model, options: {}, quotaBucket: m.provider, taskTypes: write ? ["inspect", "implementation", "review"] : ["inspect", "review"], tools: write ? ["git-read", "code-write"] : ["git-read"], dataScope: "estio-repository", quality: difficulty[tier], concurrency: 1, maxAttempts: 2, fallbacks: [] });
// Missing lists must keep their identity between workspace reads.
const emptyTalks: Talk[] = [];
const blockedStates = ["blocked-lease-expired", "waiting-for-capacity", "blocked-configuration", "blocked-stale-approval"];

const queueLabels = {
  loading: "Checking execution queue…",
  enabled: "Execution queue enabled",
  paused: "Execution queue paused",
  unavailable: "Execution queue unavailable",
  unconfirmed: "Execution queue status unconfirmed",
};

/** DearBuild: talk, what needs you, the product with its status, and the app by section. Settings sit behind one button. */
type WorkspaceProps = { libraryFeedback?: boolean; pageFeatures?: boolean; atlas?: boolean; libraryLinks?: boolean; productRules?: boolean; pilotSetup?: boolean; children?: ReactNode; guidance?: GuidanceCapability };

export default function BuildWorkspace(props: WorkspaceProps) {
  const [normal, setNormal] = useState(false);
  return <DearBuildAccess current="Workspace" showNavigation={normal}>
    <WorkspaceEntry {...props} confirmNormal={setNormal} />
  </DearBuildAccess>;
}

function isNormalSnapshot(value: unknown): value is Data {
  if (!value || typeof value !== "object" || "mode" in value || "products" in value) return false;
  const data = value as Partial<Data>;
  return Array.isArray(data.jobs) && Array.isArray(data.nodes) && Array.isArray(data.edges);
}

function WorkspaceEntry({ confirmNormal, ...props }: WorkspaceProps & { confirmNormal: (normal: boolean) => void }) {
  const { readWorkspace, invalidateWorkspace, isDenied } = useBuildRequests();
  const [entry, setEntry] = useState<{ normal: Data } | { lookup: OwnerLookup }>();
  const [failed, setFailed] = useState(false);
  const pending = useRef(false);
  const load = useCallback(async () => {
    if (pending.current || isDenied()) return;
    pending.current = true;
    setFailed(false);
    try {
      const value = await readWorkspace();
      if (isDenied()) return;
      if (isNormalSnapshot(value)) {
        confirmNormal(true);
        setEntry({ normal: value });
      } else {
        const lookup = parseLookup(value);
        if (lookup) setEntry({ lookup });
        else invalidateWorkspace();
      }
    } catch (error) {
      if (isDenied()) return;
      if (error instanceof SyntaxError || error instanceof UnexpectedBuildStatus) invalidateWorkspace();
      else setFailed(true);
    } finally {
      pending.current = false;
    }
  }, [confirmNormal, invalidateWorkspace, isDenied, readWorkspace]);
  useEffect(() => { void load(); }, [load]);

  if (entry && "normal" in entry) return <Workspace {...props} initial={entry.normal} />;
  if (entry) return <OwnerLookupView libraryFeedback={props.libraryFeedback} pageFeatures={props.pageFeatures} initial={entry.lookup} atlas={props.atlas} pilotSetup={props.pilotSetup} libraryLinks={props.libraryLinks} productRules={props.productRules} review={props.children} guidance={props.guidance} />;
  return <FormScope frame className="min-h-dvh">
    <FormPage width="page" frame={false} className="grid-cols-1">
      <h1 className="fm-title fm-title--compact">DearBuild</h1>
      <p role="status">{failed ? "Couldn’t load DearBuild." : "Loading DearBuild…"}</p>
      {failed && <FormButton size="sm" onClick={() => void load()}>Retry refresh</FormButton>}
    </FormPage>
  </FormScope>;
}

function talksNeedingReview(data: Data) {
  const revisions = new Map(data.nodes.map(node => [node.id, node.revision]));
  // The server can read the map and the conversation at different times.
  return [...(data.talks ?? []), ...(data.pastTalks ?? [])].filter(t => {
    const subject = t.plan?.subject;
    return t.plan?.subjectReview || (subject && (revisions.get(subject.id) ?? 0) > subject.revision);
  }).map(t => t.id);
}

function Workspace({ children, guidance, initial }: WorkspaceProps & { initial: Data }) {
  const { readWorkspace, invalidateWorkspace, command, isDenied, productMemory } = useBuildRequests();
  const routeComment = useRouteComment();
  const [snapshot, setSnapshot] = useState(() => ({
    version: 1, data: initial, receivedAt: Date.now(), failed: false,
    publicationGrant: initial.publicationComparison === true ? 1 : undefined,
  }));
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const [settings, setSettings] = useState(false), [talkView, setTalkViewState] = useState<TalkView>(null);
  const currentTalkView = useRef<TalkView>(null);
  const setTalkView = useCallback((view: TalkView) => {
    currentTalkView.current = view;
    setTalkViewState(view);
  }, []);
  const isCurrentTalkView = useCallback((view: TalkView) => currentTalkView.current === view, []);
  const [reviewDraft, setReviewDraft] = useState<TalkDraft | null>(null);
  const [subjectReviews, setSubjectReviews] = useState<ReadonlySet<string>>(() => new Set(talksNeedingReview(initial)));
  const requireSubjectReview = useCallback((ids: string[]) => {
    setSubjectReviews(previous => ids.every(id => previous.has(id)) ? previous : new Set([...previous, ...ids]));
  }, []);
  const [queueChanging, setQueueChanging] = useState(false);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const requests = useRef({ started: 1, applied: 1, data: initial, publicationGrant: snapshot.publicationGrant });
  const currentSnapshot = () => requests.current.data;
  const currentProductNode = (id: string) => currentSnapshot()?.nodes.find(node => node.id === id);
  const load = useCallback(async (review?: IdentityRefresh) => {
    if (isDenied()) return;
    // The regular poll, Talk and a command refresh can overlap. An older response cannot replace a newer result.
    const request = ++requests.current.started;
    try {
      const data = await readWorkspace();
      if (isDenied()) return;
      if (!isNormalSnapshot(data)) {
        invalidateWorkspace();
        return;
      }
      if (request <= requests.current.applied || (review && !review.current())) return;
      requests.current.applied = request;
      requests.current.data = data;
      // Keep one grant through continuous availability. Record withdrawal before React renders the snapshot.
      const publicationGrant = data.publicationComparison === true ? requests.current.publicationGrant ?? request : undefined;
      requests.current.publicationGrant = publicationGrant;
      setSnapshot({ version: request, data, receivedAt: Date.now(), failed: false, publicationGrant });
      requireSubjectReview(talksNeedingReview(data));
      review?.receive(data);
      return data.nodes;
    } catch (error) {
      if (isDenied()) return;
      if (error instanceof SyntaxError || error instanceof UnexpectedBuildStatus) {
        invalidateWorkspace();
        return;
      }
      if (request <= requests.current.applied || (review && !review.current())) return;
      requests.current.applied = request;
      requests.current.publicationGrant = undefined;
      setSnapshot(previous => ({ ...previous, version: request, failed: true, publicationGrant: undefined }));
    }
  }, [invalidateWorkspace, isDenied, readWorkspace, requireSubjectReview]);
  useEffect(() => { const timer = setInterval(() => void load(), 15000); return () => clearInterval(timer); }, [load]);
  const send: Send = async input => {
    if (isDenied()) return false;
    const operation = input as { action?: string; id?: string };
    const job = data?.jobs.find(j => j.id === operation.id);
    if (operation.action === "approve" && job && jobNeedsSubjectReview(job)) return false;
    setBusy(true);
    setError("");
    try {
      await command(input);
      await load();
      return !isDenied();
    } catch (e) {
      if (!isDenied()) {
        const talkId = job && talkIdOfJob(job);
        if (talkId && isSubjectConflict(e)) requireSubjectReview([talkId]);
        setError(e instanceof TypeError ? "Couldn't reach the server. Check your connection and try again." : e instanceof Error ? e.message : String(e));
      }
      return false;
    } finally {
      if (!isDenied()) setBusy(false);
    }
  };
  const { data, receivedAt, failed, publicationGrant } = snapshot;
  const readPublicationSummary = useCallback<PublicationSummaryReader>(async (edition, signal) => {
    const ensureCurrent = () => {
      signal.throwIfAborted();
      if (publicationGrant === undefined || publicationGrant !== requests.current.publicationGrant) {
        throw new Error("Publication comparison is unavailable");
      }
    };
    if (isDenied()) return { kind: "denied" };
    ensureCurrent();
    try {
      // Keep late denials under the Workspace boundary after the dialog closes or loses its grant.
      const value = await productMemory({ action: "publication-summary", edition });
      ensureCurrent();
      return { kind: "summary", value: publicationSummaryFor(edition).parse(value) };
    } catch (error) {
      if (isDenied()) return { kind: "denied" };
      throw error;
    }
  }, [isDenied, productMemory, publicationGrant]);
  const w = data?.control?.worker;
  const [clock, setClock] = useState(0);
  const status = deriveWorkspaceStatus(data?.control ?? null, failed ? { state: "failed" }
    : receivedAt === null ? { state: "loading" } : { state: "loaded", receivedAt, now: clock });
  const heartbeatExpiry = status.heartbeat.state === "recent" ? status.heartbeat.at + heartbeatMaxAge : Infinity;
  const inventoryExpiry = status.inventory.state === "recent" ? status.inventory.at + inventoryMaxAge : Infinity;
  const nextExpiry = Math.min(heartbeatExpiry, inventoryExpiry);
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return;
    const timer = setTimeout(() => setClock(Math.max(nextExpiry, Date.now())), Math.max(0, nextExpiry - Date.now()));
    return () => clearTimeout(timer);
  }, [nextExpiry]);
  const paused = status.queue === "paused";
  const queueKnown = paused || status.queue === "enabled";
  const changeQueue = async () => {
    if (!queueKnown || queueChanging || busy) return;
    setQueueChanging(true);
    // Even a failed write may have reached the server. Read back the state before showing it again.
    if (!await send({ action: "pause", paused: !paused })) await load();
    if (!isDenied()) setQueueChanging(false);
  };
  const planBlocker = status.queue === "unavailable" ? "The execution queue is unavailable. Check Settings."
    : !queueKnown || queueChanging ? "Wait for DearBuild to confirm the queue status."
    : status.heartbeat.state !== "recent" ? "DearBuild has no recent contact from the Mac worker. Review Settings before starting this plan."
    : null;
  const models = data?.control?.profiles.filter(p => p.enabled) ?? [];
  const openDraft = (draft: TalkDraft, returning = false) => setTalkView({ mode: "new", draft, n: Date.now(), returning });
  const ask = (text: string, selection?: TalkSelection) => {
    const saved = selection ? reviewDraft : null;
    if (saved) setReviewDraft(null);
    openDraft({ text: saved?.text ?? text, selection, profileId: saved?.profileId, rejected: saved?.rejected, position: saved?.position });
  };
  const product = useMemo(() => data && ({ map: productMap(data), jobs: data.jobs, nodes: data.nodes }), [data]);
  const navigation = useProductNavigation(product, snapshot.version, failed, !!talkView);
  const reviewInProduct = (id: string, draft?: TalkDraft) => {
    if (draft) setReviewDraft(draft);
    setTalkView(null);
    void load();
    navigation.follow({ kind: "subject", id }, requests.current.started);
  };
  const talkModels = models.filter(p => p.taskTypes.includes("review")).map(p => ({ id: p.id, name: w?.catalog?.find(c => c.provider === p.provider && c.model === p.model)?.name ?? p.model }));
  const memory = useProductMemory(load, currentProductNode, {
    reviews: subjectReviews,
    requireReview: requireSubjectReview,
    open(view) {
      setTalkView(view);
      return () => { if (isCurrentTalkView(view)) setTalkView(null); };
    },
  });
  // Work ↔ conversation: a task started from a conversation links back to it.
  const allTalks = useMemo(() => new Map([...(data?.pastTalks ?? []), ...(data?.talks ?? [])].map(t => [t.id, t])), [data?.talks, data?.pastTalks]);
  const talkOf = (j: Job) => { const id = talkIdOfJob(j), t = id ? allTalks.get(id) : undefined; return t ? { id: t.id, title: t.title } : null; };
  const jobNeedsSubjectReview = (job: Job) => subjectReviews.has(talkIdOfJob(job) ?? "");
  const nodes = useMemo(() => new Map((data?.nodes ?? []).map(node => [node.id, node])), [data?.nodes]);
  return <FormScope frame className="min-h-dvh">
    <FormPage width="page" frame={false} className="grid-cols-1">
      <DearBuildNavigation current="Workspace" />
      <header className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span id="dearbuild-queue-status" role="status" className="text-sm text-muted-foreground">{queueChanging ? "Updating execution queue…" : queueLabels[status.queue]}</span>
          {queueKnown && <FormButton size="sm" aria-describedby="dearbuild-queue-status" aria-disabled={queueChanging || busy} onClick={() => void changeQueue()}>
            {paused ? "Resume queue" : "Pause queue"}
          </FormButton>}
        </div>
        {children}
        <SavedComments session={memory} guidance={guidance}
          clarification={!snapshot.failed && snapshot.data.conditionalRouting === true ? routeComment : undefined} />
        <FormButton ref={settingsButton} size="sm" className="ml-auto" onClick={() => setSettings(!settings)} aria-expanded={settings}
          aria-controls={settings ? "dearbuild-settings" : undefined} icon={<Settings2 aria-hidden className="h-4 w-4" />}>Settings</FormButton>
      </header>
      {failed && <div className="flex flex-wrap items-center gap-2 rounded-lg bg-form-soft p-3">
        <p role="status" className="text-sm text-muted-foreground">{data ? "Couldn’t refresh DearBuild. The workspace shows the last loaded data." : "Couldn’t load DearBuild."}</p>
        <FormButton size="sm" onClick={() => void load()}>Retry refresh</FormButton>
      </div>}
      {error && <p role="alert" className="rounded-lg bg-form-soft p-3 text-sm text-form-danger">{error}</p>}
      {settings && <Settings data={data} status={status} busy={busy || failed} send={send} close={() => { setSettings(false); settingsButton.current?.focus(); }} />}
      {data && <TalkEntry talks={data.talks ?? []} past={data.pastTalks?.length ?? 0} open={setTalkView} subjectReviews={subjectReviews} />}
      {reviewDraft && <div className="flex flex-wrap items-center gap-2 rounded-lg bg-form-soft p-3">
        <p role="status" className="text-sm">Your draft is saved. Open a confirmed Product record and choose Ask or change something to attach it.</p>
        <button id="dearbuild-return-to-draft" className={btn} onClick={() => { openDraft(reviewDraft, true); setReviewDraft(null); }}>Return to draft</button>
      </div>}
      {data && <TalkSheet view={talkView} setView={setTalkView} isCurrentView={isCurrentTalkView} talks={data.talks ?? emptyTalks} past={data.pastTalks ?? emptyTalks} jobs={data.jobs} paused={paused} reload={load} models={talkModels}
        nodes={nodes} memory={memory} subjectReviews={subjectReviews} requireSubjectReview={requireSubjectReview} reviewInProduct={reviewInProduct}
        reveal={id => { setTalkView(null); navigation.follow({ kind: "job", id }); }}
        blocker={planBlocker ?? (models.some(p => p.tools.includes("code-write")) ? null : "Allow a model that may write code first (Settings).")} />}
      {data && <NeedsYou data={data} memory={memory} failed={failed} busy={busy} send={send} status={status} subjectReviews={subjectReviews} jobNeedsSubjectReview={jobNeedsSubjectReview}
        openSettings={() => { setSettings(true); settingsButton.current?.focus(); }} openTalk={id => setTalkView({ mode: "talk", id })} />}
      {data && product && <IdentityProvider data={data} map={product.map} navigation={navigation} failed={failed}
        talking={!!talkView} refresh={load} currentSnapshot={currentSnapshot} currentNode={currentProductNode} draft={reviewDraft}>
        <ProductList {...product} release={data.release ?? null} profiles={data.control?.profiles ?? []} busy={busy} send={send} ask={ask} navigation={navigation} memory={memory}
          readPublicationSummary={publicationGrant === undefined ? undefined : readPublicationSummary}
          talkOf={talkOf} jobNeedsSubjectReview={jobNeedsSubjectReview} openTalk={id => setTalkView({ mode: "talk", id })} />
        <AppMap map={product.map} nodes={data.nodes} edges={data.edges} busy={busy} send={send} ask={ask} reveal={navigation.followEntry} />
      </IdentityProvider>}
      {data && <Playbook memory={w?.memory ?? []} edits={w?.playbook} docs={w?.docs?.files ?? []} busy={busy} send={send} ask={ask} />}
    </FormPage>
  </FormScope>;
}

/** Reported allowance left: the lowest of the session and weekly windows; details on hover/tap. */
function UsageGauge({ name, usage }: { name: string; usage: Usage[string] }) {
  const stale = Date.now() - Date.parse(usage.at) > 30 * 60_000, r = Math.round(usage.remaining);
  const color = stale ? "bg-form-muted" : r > 30 ? "bg-form-accent" : r >= 10 ? "bg-form-notice" : "bg-form-danger";
  const detail = usage.windows.map(w => `${w.label}: ${Math.round(w.remaining)}% left${w.resetsAt ? `, resets ${new Date(w.resetsAt).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}` : ""}`).join("\n");
  return <details className="relative"><summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-full bg-form-soft px-2.5 py-1 text-xs">
    <span className="relative h-2 w-6 overflow-hidden rounded-full bg-background"><span className={`absolute inset-y-0 left-0 ${color}`} style={{ width: `${r}%` }} /></span>{name} {r}%{stale ? " (old)" : ""}</summary>
    <div className="mt-1 space-y-1 rounded-md bg-form-surface p-2 text-xs">{usage.plan && <p className="font-medium">{name} {usage.plan}</p>}<p className="whitespace-pre-line">{detail}</p><p className="text-muted-foreground">Read {ago(usage.at)} on the Mac.</p></div></details>;
}
function Row({ icon: Icon, title, detail, children }: { icon: LucideIcon; title: ReactNode; detail?: ReactNode; children?: ReactNode }) {
  return <div className="flex flex-wrap items-start gap-3 rounded-lg bg-form-soft p-3"><Icon aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-form-muted" />
    <div className="min-w-0 flex-1"><p className="text-sm font-medium">{title}</p>{detail && <div className="text-xs text-muted-foreground">{detail}</div>}</div>
    {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}</div>;
}

/** The workspace count excludes guidance. Only the explicit decision lookup checks for proposals. */
function NeedsYou({ data, memory, failed, busy, send, status, subjectReviews, jobNeedsSubjectReview, openSettings, openTalk }: { data: Data; memory: ProductMemorySession; failed: boolean; busy: boolean; send: Send; status: WorkspaceStatus; subjectReviews: ReadonlySet<string>; jobNeedsSubjectReview: (job: Job) => boolean; openSettings: () => void; openTalk: (id: string) => void }) {
  const rows: ReactNode[] = [];
  const retry = async (j: Job) => {
    if (await send({ action: "resume", id: j.id, revision: j.revision, stoppedEvidence: "Owner confirmed on the DearBuild page that the previous attempt is not running" }))
      await send({ action: "approve", id: j.id, revision: j.revision + 1 });
  };
  const blockers = pendingBlockers(status, data.jobs.map(job => ({ state: job.state, workflow: cp(job).workflow?.state })), data.talks ?? []);
  if (blockers.pausedQueue) rows.push(<Row key="queue" icon={Pause} title="Approved tasks are waiting in the paused queue"
    detail="Review the approved tasks in Product before you resume the queue." />);
  if (blockers.workerContact) rows.push(<Row key="mac" icon={TriangleAlert} title="Pending work has no recent Mac worker contact"
    detail="Review the pending work and approvals before you restart the worker."><FormButton size="sm" onClick={openSettings}>Review worker status</FormButton></Row>);
  // Conversations waiting on the owner: a plan to start, or a question asked in T3.
  for (const t of data.talks ?? []) {
    const plan = t.plan?.items.length ? t.plan : null;
    if (subjectReviews.has(t.id)) rows.push(<Row key={`t-${t.id}`} icon={MessageCircle} title={`Review subject: ${t.title}`} detail={reviewSubjectText}><button className={btn} onClick={() => openTalk(t.id)}>Open</button></Row>);
    else if (plan && plan.started.length < plan.items.length) rows.push(<Row key={`t-${t.id}`} icon={MessageCircle} title={`Plan ready: ${t.title}`} detail={`${plan.items.length} task${plan.items.length === 1 ? "" : "s"} to start.`}><button className={solid} onClick={() => openTalk(t.id)}>Open</button></Row>);
    else if (t.state === "waiting") rows.push(<Row key={`t-${t.id}`} icon={MessageCircle} title={`${t.title} is asking you something`} detail="Answer it in T3, in its Talk thread."><button className={btn} onClick={() => openTalk(t.id)}>Open</button></Row>);
  }
  const needsResult = data.jobs.filter(j => ["failed", "review", ...blockedStates].includes(j.state));
  for (const j of needsResult.filter(j => isResearchKey(j.key))) {
    const expired = j.state === "blocked-lease-expired";
    rows.push(<Row key={j.id} icon={Pause} title={j.spec.title}
      detail={expired ? "Check that the research worker stopped before closing this attempt." : "This research stopped. Closing it will not start another task."}>
      {expired ? <ConfirmButton label="Close stopped research" ask title="Has the research worker stopped?"
        description="Confirm the earlier attempt stopped on the Mac. This closes the attempt without a retry."
        confirmLabel="It stopped, close attempt" disabled={busy}
        onConfirm={() => void send({ action: "resume", id: j.id, revision: j.revision, stoppedEvidence: "Owner confirmed the research worker stopped" })} />
        : <button className={btn} disabled={busy} onClick={() => send({ action: "revoke", id: j.id, revision: j.revision })}>Close research</button>}
    </Row>);
  }
  const ordinary = needsResult.filter(j => !isResearchKey(j.key));
  for (const j of ordinary.filter(j => j.state === "review" && cp(j).result?.needsAnswer))
    rows.push(<Row key={j.id} icon={CircleHelp} title={`${j.spec.title} is asking you something`} detail={`Answer in T3, in the thread "Build: ${j.spec.title}".`} />);
  for (const j of ordinary.filter(j => j.state === "review" && !cp(j).result?.needsAnswer)) rows.push(<Result key={j.id} job={j} busy={busy} send={send} openTalk={openTalk} />);
  for (const j of ordinary.filter(j => j.state === "failed")) rows.push(<Result key={j.id} job={j} busy={busy} send={send} openTalk={openTalk} failed retry={jobNeedsSubjectReview(j) ? undefined : () => void retry(j)} />);
  for (const j of ordinary.filter(j => blockedStates.includes(j.state)))
    rows.push(<Row key={j.id} icon={Pause} title={`${j.spec.title} is stuck`} detail={plainBlock(j)}>{!jobNeedsSubjectReview(j) && <ConfirmButton label="Try again" ask={j.state === "blocked-lease-expired"} title="Is the earlier attempt stopped?" description={`Check that the T3 thread "Build: ${j.spec.title}" has stopped. Two attempts at once would change the same files.`} confirmLabel="It has stopped, try again" disabled={busy} onConfirm={() => void retry(j)} />}<button className={btn} disabled={busy} onClick={() => send({ action: "revoke", id: j.id, revision: j.revision })}>Drop it</button></Row>);
  for (const j of data.jobs.filter(j => j.state === "proposed")) {
    const subjectReview = jobNeedsSubjectReview(j);
    rows.push(<Row key={j.id} icon={Lightbulb} title={`Suggested: ${j.spec.title}`} detail={<>{j.spec.outcome}<br />{subjectReview ? "Review the conversation’s Product record before starting work." : j.spec.reason}</>}>
      {!subjectReview && <button className={solid} disabled={busy} onClick={() => send({ action: "approve", id: j.id, revision: j.revision })}>Start</button>}
      <button className={btn} disabled={busy} onClick={() => send({ action: "revoke", id: j.id, revision: j.revision })}>Not now</button></Row>);
  }
  // A candidate alone cannot establish a need to deploy. Manual approvals remain in Product.
  for (const j of data.jobs.filter(j => j.state === "done" && cp(j).workflow?.state === "blocked"))
    rows.push(<Row key={`flow-${j.id}`} icon={Rocket} title={j.spec.title} detail={<WorkflowControls job={j} busy={busy} send={send} />}><OpenConversation job={j} openTalk={openTalk} /></Row>);
  for (const j of data.jobs.filter(j => cp(j).merge?.state === "failed"))
    rows.push(<Row key={`m-${j.id}`} icon={GitMerge} title={`${j.spec.title} didn't merge`} detail={cp(j).merge!.reason}>{canMerge(j) && <button className={solid} disabled={busy} onClick={() => send({ action: "merge", id: j.id, revision: j.revision })}>Try again</button>}</Row>);
  for (const n of data.nodes.filter(n => n.spec.draft))
    rows.push(<Row key={n.id} icon={FilePenLine} title={`Is this right? ${n.spec.section ?? ""} › ${n.spec.name}`} detail={<>{n.spec.draft!.purpose}{n.spec.draft!.features.length ? ` Features: ${n.spec.draft!.features.map(f => f.name).join(", ")}.` : ""}</>}><button className={solid} disabled={busy} onClick={() => send({ action: "draft", id: n.id, revision: n.revision, decision: "confirm" })}>Yes</button><button className={btn} disabled={busy} onClick={() => send({ action: "draft", id: n.id, revision: n.revision, decision: "discard" })}>No</button></Row>);
  for (const n of data.nodes.filter(n => n.spec.watch?.status === "watching" && n.spec.watch.latest && n.spec.watch.latest !== n.spec.watch.seen))
    rows.push(<Row key={n.id} icon={Eye} title={`${n.spec.name} changed`} detail={n.spec.observed}><a className={btn} href={n.spec.watch!.url} target="_blank" rel="noreferrer">Open</a><button className={btn} disabled={busy} onClick={() => send({ action: "watch-update", id: n.id, seen: true })}>Seen</button></Row>);
  return <section className="space-y-2">
    <h2 className={label}>Needs you{rows.length ? ` · ${rows.length}` : ""}</h2>
    {rows.length ? <div className="space-y-2">{rows}</div> : <p className="rounded-lg bg-form-soft p-3 text-sm text-muted-foreground">
      {status.queue === "unconfirmed" ? "No tasks or conversations needed attention at the last refresh." : "No tasks or conversations need attention."}
    </p>}
    <PendingDecisions session={memory} nodes={data.nodes} failed={failed}
      renderReview={selection => <PendingReview session={memory} selection={selection} />} />
  </section>;
}
function plainBlock(j: Job) {
  return j.state === "waiting-for-capacity" ? "The allowed models hit their usage limit. It continues when a limit resets, or allow another model."
    : j.state === "blocked-lease-expired" ? "The Mac stopped hearing from this task. Check its T3 thread is stopped, then try again."
    : j.state === "blocked-stale-approval" ? "The code or settings changed after you started it, so it needs a fresh start."
    : cp(j).reason ?? "It can't run as configured.";
}
/** A finished task: what it says, where the work is, and accept or redo with a note (same T3 thread). */
function Result({ job, busy, send, failed, retry, openTalk }: { openTalk: (id: string) => void; job: Job; busy: boolean; send: Send; failed?: boolean; retry?: () => void }) {
  const [note, setNote] = useState(""), [redo, setRedo] = useState(false), [more, setMore] = useState(false);
  const c = cp(job), text = c.result?.text ?? c.reason ?? "";
  const locked = !!c.workflow && (["queued", "running"].includes(c.workflow.state) || (c.workflow.state === "blocked" && c.workflow.stopped !== true));
  return <Row icon={failed ? TriangleAlert : CircleCheck} title={failed ? `${job.spec.title}: ${c.evidence?.ok === false ? "verification blocked" : "attempt stopped"}` : `${job.spec.title} is ready`}
    detail={<div className="space-y-1">
      <p>{failed ? c.reason ?? "The task failed." : job.spec.outcome}{c.t3?.branch ? ` · branch ${c.t3.branch}` : ""}</p>
      {!failed && c.result?.decisions && c.result.decisions !== "none" && <div className="rounded-md bg-form-notice-bg p-2 text-form-notice"><p className="font-medium">Decisions it made: check before merging</p><p className="whitespace-pre-wrap">{c.result.decisions}</p></div>}
      {!failed && c.result?.decisions === "none" && <p>It made no decisions beyond the task.</p>}
      {failed && c.evidence?.errors?.length ? <details className="text-xs"><summary className="cursor-pointer">Verification details</summary><ul className="list-disc pl-4">{c.evidence.errors.map((error, i) => <li key={i}>{error}</li>)}</ul></details> : null}
      <WorkflowControls job={job} busy={busy} send={send} />
      {c.review?.length ? <ChangedFiles job={job} files={c.review} /> : null}
      {failed && <p className="text-xs">{c.evidence?.ok === false ? "Verification blocked this result. DearBuild kept the changes. Review the verification details before retrying." : "The attempt stopped. Review the task details before requesting more work."}</p>}
      {text && <><button className="underline" onClick={() => setMore(!more)}>{more ? "Hide report" : "Full report"}</button>{more && <p className="max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-form-surface p-2 text-foreground">{text}</p>}</>}
      {redo && <div className="flex flex-wrap items-end gap-2 pt-1"><textarea autoFocus rows={3} className={`${field} min-w-60 flex-1`} placeholder="Add your comments: what should the agent change?" value={note} maxLength={2000} onChange={e => setNote(e.target.value)} /><button className={solid} disabled={busy || note.trim().length < 3} onClick={async () => { if (await send({ action: "redo", id: job.id, revision: job.revision, note: note.trim() })) { setNote(""); setRedo(false); } }}>Send</button></div>}
    </div>}>
    {!failed && canMerge(job) && <button className={solid} disabled={busy || locked} title="Accept and merge into the release branch" onClick={() => send({ action: "merge", id: job.id, revision: job.revision })}>Accept and merge</button>}
    {!failed && <button className={canMerge(job) ? btn : solid} disabled={busy || locked} onClick={() => send({ action: "accept", id: job.id, revision: job.revision })}>{canMerge(job) ? "Accept, merge later" : "Accept"}</button>}
    <OpenConversation job={job} openTalk={openTalk} />
    {failed && retry && <button className={btn} disabled={busy || locked} onClick={retry}>Restart attempt</button>}
    <button className={btn} disabled={busy || locked} onClick={() => setRedo(!redo)}>Request changes…</button>
  </Row>;
}

/** What the task changed, readable on the page: new files in full, edits as their changes against the task's base. */
function ChangedFiles({ job, files }: { job: Job; files: NonNullable<Checkpoint["review"]> }) {
  const { read, isDenied } = useBuildRequests();
  const [open, setOpen] = useState<string | null>(null), [text, setText] = useState<string | null>(null), [error, setError] = useState("");
  async function show(path: string) {
    if (isDenied()) return;
    if (open === path) { setOpen(null); return; }
    setOpen(path); setText(null); setError("");
    try {
      const value = await read<{ text: string }>(`?job=${encodeURIComponent(job.id)}&file=${encodeURIComponent(path)}`);
      if (!isDenied()) setText(value.text);
    } catch (e) {
      if (!isDenied()) setError(e instanceof TypeError ? "Couldn't reach the server." : e instanceof Error ? e.message : String(e));
    }
  }
  const mark = { added: "New", modified: "Changed", deleted: "Removed" };
  return <div className="space-y-1">
    <p className="font-medium text-foreground">Changed files · {files.length}</p>
    <div className="flex flex-wrap gap-1.5">{files.map(f => <button key={f.path} onClick={() => void show(f.path)} className={`rounded-md px-2 py-0.5 text-left ${open === f.path ? "bg-form-soft-hover" : "bg-form-soft hover:bg-form-soft-hover"}`}><span className="text-muted-foreground">{mark[f.change]}</span> {f.path}</button>)}</div>
    {open && <div className="max-h-[28rem] overflow-auto rounded-md bg-form-surface p-2 font-mono text-xs leading-relaxed text-foreground">
      {error ? <p className="text-form-danger">{error}</p> : text === null ? <p>Loading…</p> : files.find(f => f.path === open)?.change === "added"
        ? <pre className="whitespace-pre-wrap">{text}</pre>
        : text.split("\n").map((line, i) => <div key={i} className={`whitespace-pre-wrap ${line.startsWith("+") ? "bg-form-added-bg" : line.startsWith("-") ? "bg-form-removed-bg" : line.startsWith("@@") ? "text-muted-foreground" : ""}`}>{line || " "}</div>)}
      {files.find(f => f.path === open)?.truncated && <p className="mt-1 text-muted-foreground">Shortened here; the full file is on the branch.</p>}
    </div>}
  </div>;
}

function ReportTime({ at }: { at: number }) {
  const time = new Date(at);
  return <time dateTime={time.toISOString()}>{time.toLocaleString()}</time>;
}

function WorkerStatusDetails({ status }: { status: WorkspaceStatus }) {
  const { queue, heartbeat, inventory } = status;
  const unconfirmed = queue === "loading" ? "Waiting for workspace data."
    : queue === "unavailable" ? "No execution queue settings found." : "Couldn’t confirm from the server.";
  const heartbeatLabel = {
    recent: "Recent contact",
    old: "No recent contact",
    missing: "No contact recorded",
    invalid: "Invalid heartbeat timestamp",
    future: "Heartbeat timestamp is ahead of this browser’s clock",
    unconfirmed,
  }[heartbeat.state];
  const inventoryLabel = {
    recent: "Last saved update",
    old: "Last saved update is 24+ hours old",
    missing: "No inventory saved",
    invalid: "Inventory timestamp or revision is invalid",
    future: "Inventory timestamp is ahead of this browser’s clock",
    unconfirmed,
  }[inventory.state];
  return <>
    <p className="text-sm text-muted-foreground">Pausing blocks new claims and requests a stop at the next task heartbeat. Check T3 to confirm the task stopped. Conversations and approved merge or deploy actions can continue.</p>
    <dl className="grid gap-3 text-sm sm:grid-cols-2">
      <div className="min-w-0">
        <dt className="font-medium">Mac worker heartbeat</dt>
        <dd className="text-muted-foreground">{heartbeatLabel}{("at" in heartbeat) && <> · <ReportTime at={heartbeat.at} /></>}</dd>
        <dd className="text-xs text-muted-foreground">Recent contact shows that the worker reached DearBuild in the last two minutes.</dd>
      </div>
      <div className="min-w-0">
        <dt className="font-medium">Repository inventory</dt>
        <dd className="text-muted-foreground">{inventoryLabel}{("head" in inventory) && <> · <ReportTime at={inventory.at} />
          <br /><code className="break-all text-xs">{inventory.head}</code></>}</dd>
        <dd className="text-xs text-muted-foreground">Unchanged scans keep this time. Inventory updates the app map. Work needs its own approval.</dd>
      </div>
    </dl>
  </>;
}

function Settings({ data, status, busy, send, close }: { data: Data | null; status: WorkspaceStatus; busy: boolean; send: Send; close: () => void }) {
  return <section id="dearbuild-settings" aria-labelledby="dearbuild-settings-heading" className="space-y-4 rounded-lg bg-form-soft p-4">
    <div className="flex items-center justify-between"><h2 id="dearbuild-settings-heading" className="text-lg font-semibold">Settings</h2><FormButton size="sm" onClick={close}>Close settings</FormButton></div>
    <WorkerStatusDetails status={status} />
    {data?.control && <ModelSettings data={data} control={data.control} busy={busy} send={send} />}
    <details><summary className="cursor-pointer text-sm font-medium">How DearBuild works</summary>
      <ol className="mt-2 grid gap-2 sm:grid-cols-3">{loop.map((l, i) => <li key={l.step} className="rounded-md bg-form-surface p-2 text-xs"><span className="text-muted-foreground">{i + 1} · {l.who}</span><span className="block text-sm font-medium">{l.step}</span>{l.text}</li>)}</ol>
      <p className="mt-2 text-xs text-muted-foreground">DearBuild can merge a reviewed result. Deployment needs separate approval. The full explainer is documentation/software-factory.md.</p></details>
  </section>;
}

function EvidenceQuestion({data,busy,send,reviewer}: {data:Data;busy:boolean;send:Send;reviewer:Profile}) {
  const [key,setKey] = useState("");
  const [question,setQuestion] = useState("");
  const byId = new Map(data.nodes.map(item=>[item.id,item]));
  const current = data.control?.worker.daily?.gap;
  const options = data.edges.filter(e=>e.kind==="inspires").flatMap(edge=>{
    const ref = byId.get(edge.fromId), page = byId.get(edge.toId);
    if (page?.spec.kind!=="page" || ref?.spec.watch?.status!=="watching" ||
        !/^https:\/\/github\.com\/[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+$/.test(ref.spec.watch.url)) return [];
    return data.edges.filter(e=>e.kind==="contains" && e.fromId===page.id).flatMap(link=>{
      const feature = byId.get(link.toId);
      if (feature?.spec.kind!=="feature" || !feature.spec.primaryArea) return [];
      return (["estio","substo"] as const).filter(app=>[feature,page].every(n=>n.spec.app==="both" || n.spec.app===app)).map(app=>{
        const gap = {app,page:page.id,feature:feature.id,source:ref.id};
        return {key:JSON.stringify(gap),gap,label:[app==="estio"?"Estio":"Substo",page.spec.name,feature.spec.name,ref.spec.name,feature.id].join(" · ")};
      });
    });
  });
  const selected = options.find(o=>o.key===key);
  if (!options.length && !current) return null;
  return <details className="space-y-2 text-sm">
    <summary className="cursor-pointer font-medium">Research one question</summary>
    {current && <p>Current scope · {options.find(o=>o.key===JSON.stringify(current))?.label ?? "Link unavailable. Review this setting."}</p>}
    <p>Replace daily rotation with one read-only question. The worker checks an approved source against the current release.
      It can run once per day with {reviewer.model}. Build administrators can see the question and results.</p>
    <label className="block">Feature and watched source
      <select className={field+" block w-full min-w-0"} value={selected?.key ?? ""} disabled={busy} onChange={event=>setKey(event.target.value)}>
        <option value="">Select a link</option>
        {options.map(o=><option key={o.key} value={o.key}>{o.label}</option>)}
      </select>
    </label>
    <label className="block">What evidence is missing?
      <input className={field+" block w-full"} maxLength={400} value={question} disabled={busy} onChange={event=>setQuestion(event.target.value)} />
    </label>
    <FormButton size="sm" disabled={busy || !selected || !question.trim()} onClick={async()=>{
      if (selected && await send({action:"daily",enabled:true,profileId:reviewer.id,gap:{...selected.gap,question:question.trim()}})) {
        setKey(""); setQuestion("");
      }
    }}>Use daily review for this question</FormButton>
  </details>;
}

/** Models, autopilot, and daily review. */
function ModelSettings({ data, control, busy, send }: { data: Data; control: NonNullable<Data["control"]>; busy: boolean; send: Send }) {
  const [choices, setChoices] = useState<Record<string, { tier: Tier; write: boolean }> | null>(null);
  const w = control.worker, catalog = w?.catalog ?? [], approved = control.profiles;
  const current = (m: CatalogModel) => { const p = approved.find(x => x.provider === m.provider && x.model === m.model && x.enabled); return { tier: (p ? (p.quality === difficulty.hard ? "hard" : "routine") : "off") as Tier, write: p ? p.tools.includes("code-write") : true }; };
  const pick = choices ?? Object.fromEntries(catalog.map(m => [`${m.provider}.${m.model}`, current(m)]));
  const set = (key: string, v: Partial<{ tier: Tier; write: boolean }>) => setChoices({ ...pick, [key]: { ...pick[key], ...v } });
  // The daily review uses an allowed read-only-capable model the system picks; the owner only switches it on.
  const reviewer = approved.find(p => p.enabled && p.taskTypes.includes("review") && p.quality === difficulty.routine) ?? approved.find(p => p.enabled && p.taskTypes.includes("review"));
  const mode = w?.autoApprove?.mode ?? "off";
  return <>
    <div className="space-y-2"><p className="text-sm font-medium">Models DearBuild may use</p>
      <p className="text-xs text-muted-foreground">DearBuild decides each task&apos;s difficulty and picks an allowed model at that level, falling back to another allowed one at a limit. The list comes from T3 on the Mac; new models appear as Not allowed.</p>
      {!approved.some(p => p.enabled) && <p className="text-sm text-muted-foreground">No models are allowed.</p>}
      {!catalog.length && <p className="text-sm text-muted-foreground">The Mac worker has not reported a model list.</p>}
      <div className="divide-y divide-form-line overflow-hidden rounded-lg bg-form-surface">{catalog.map(m => { const key = `${m.provider}.${m.model}`, g = modelGuidance[m.model], c = pick[key] ?? current(m);
        return <div key={key} className="flex flex-wrap items-center gap-2 p-2.5"><div className="min-w-0 flex-1"><p className="text-sm font-medium">{m.name}</p><p className="text-xs text-muted-foreground">{g?.use ?? unknownGuidance}</p></div>
          <select aria-label={`${m.name} level`} className={field} value={c.tier} onChange={e => set(key, { tier: e.target.value as Tier })}><option value="off">Not allowed</option><option value="routine">Everyday tasks</option><option value="hard">Hard tasks</option></select>
          {c.tier !== "off" && <label className="text-xs"><input type="checkbox" checked={c.write} onChange={e => set(key, { write: e.target.checked })} /> May change code</label>}</div>; })}</div>
      {choices && <div className="flex gap-2"><button className={solid} disabled={busy} onClick={async () => {
        const profiles = catalog.flatMap(m => { const c = pick[`${m.provider}.${m.model}`]; return c && c.tier !== "off" ? [makeProfile(m, c.tier, c.write)] : []; });
        if (await send({ action: "profiles", revision: control.revision, profiles })) setChoices(null); }}>Save models</button><button className={btn} onClick={() => setChoices(null)}>Cancel</button></div>}
      {Object.entries(w?.quotaBuckets ?? {}).map(([bucket, o]) => <div key={bucket} className="flex flex-wrap items-center gap-2 text-sm"><span>{bucket} hit its usage limit {ago(o.observedAt)}.</span><button className={btn} disabled={busy} onClick={() => send({ action: "recheck", bucket, evidence: "Owner confirmed on the DearBuild page that the limit has reset" })}>It has reset</button></div>)}
    </div>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="space-y-1 text-sm"><span className="font-medium">Autopilot</span><select className={`${field} block w-full`} value={mode} disabled={busy} onChange={e => send({ action: "auto-approve", mode: e.target.value })}><option value="off">Off: suggestions wait for you</option><option value="record">Watching: shows what it would start</option><option value="on">On: starts small, safe suggestions (3 a day)</option></select><span className="block text-xs text-muted-foreground">Small means 3 files or fewer, nothing sensitive (database, login, API, deploy).</span></label>
      <label className="space-y-1 text-sm"><span className="font-medium">Daily review</span><select className={`${field} block w-full`} value={w?.daily?.gap ? "gap" : w?.daily?.enabled ? "on" : "off"} disabled={busy || (!reviewer && !w?.daily?.gap)} onChange={e => send({ action: "daily", enabled: e.target.value === "on", profileId: reviewer?.id ?? "none" })}><option value="off">Off</option><option value="on" disabled={!reviewer}>On: looks at one screen a day</option>{w?.daily?.gap && <option value="gap" disabled>One evidence question</option>}</select><span className="block text-xs text-muted-foreground">{w?.daily?.gap ? "Only the selected question can use this daily review. Choose Off to revoke it." : "Describes the screen and suggests up to three improvements. Read-only."}{w?.daily?.lastRunDate ? ` Last ran ${w.daily.lastRunDate}.` : ""}</span></label>
    </div>
    {reviewer && <EvidenceQuestion data={data} busy={busy} send={send} reviewer={reviewer} />}
    {w?.usage && Object.keys(w.usage).length > 0 && <div className="space-y-1">
      <p className="text-sm font-medium">Reported subscription usage</p>
      {Object.entries(w.usage).map(([bucket, usage]) => <UsageGauge key={bucket} name={bucket === "claudeAgent" ? "Claude" : bucket === "codex" ? "Codex" : bucket} usage={usage} />)}
    </div>}
  </>;
}
