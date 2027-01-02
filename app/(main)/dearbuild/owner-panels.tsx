"use client";

import {
  Activity, BookOpen, CheckCircle2, ChevronDown, ClipboardCheck, Database, FileText,
  GitBranch, ListChecks, LockKeyhole, RefreshCw, TriangleAlert,
} from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";
import type {ReleaseRecord} from "@/lib/build/work-release";
import { Deployments, DeploymentContext } from "./deployments";
import { deploymentHeader } from "@/lib/build/deployment-queue";
import {WorkPipeline,type WorkRow,type T3Controls} from "./work-pipeline";
import { FormButton } from "@/components/form";
import { libraryReadHeader } from "@/lib/build/library-owner-check-api";
import { playbookSourcesHeader, researchPanelHeader, type PlaybookRule, parseOwnerPanel, type LibraryDifference, type OwnerPanel, type PanelRequest, type PanelWorkItem } from "@/lib/build/owner-panels-api";
import { releasePreferences } from "@/lib/build/release-preferences";
import { studioNavigationPreference } from "@/lib/build/studio-preferences";
import { ownerGuide } from "@/lib/build/factory-guide";
import { playbookDefaults } from "@/lib/build/playbook";
import { useBuildRequests } from "./access-boundary";
import { heartbeatMaxAge, inventoryMaxAge } from "./status";

const titles = { home: "Home", work: "Work", playbook: "Playbook", settings: "Settings" };
const editions = { estio: "Estio", substo: "Substo", both: "Both editions" };
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

type PilotTools = {
  inventory?: ReactNode;
  source?: (rule: PlaybookRule) => ReactNode;
  feedback?: boolean; history: boolean; filing: boolean; delivery: boolean; review: boolean; guidance: boolean; comparison: boolean; productRules?: boolean; pageFeatures?: boolean;
};
type ReviewDifference = (hint: LibraryDifference) => void;
type PanelProps = PanelRequest & { pipeline?:{releases?:ReleaseRecord[];t3?:T3Controls;rows:WorkRow[];toolbar:ReactNode;leave?:()=>void}; tools?: PilotTools; reviewDifference?: ReviewDifference };

export function OwnerPanels(props: PanelProps) {
  return <PanelReader key={`${props.view}/${props.app ?? "all"}`} {...props} />;
}

function PanelReader({ view, app, tools, reviewDifference, pipeline }: PanelProps) {
  const titleId = useId();
  const includeSources = view === "playbook" && !!tools?.source;
  const includeLibrary = view === "home" && !!reviewDifference;
  const { denyAccess, isDenied } = useBuildRequests();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<OwnerPanel | "failed">();

  useEffect(() => {
    if (isDenied()) return;
    let active = true;
    const params = new URLSearchParams({ view });
    if (app) params.set("app", app);

    async function read() {
      try {
        const response = await fetch(`/api/build/owner-panels?${params}`, {
          ...(includeSources && { headers: { [playbookSourcesHeader]: "v1" } }),
          ...(includeLibrary && { headers: { [libraryReadHeader]: "v1" } }),
          ...(view === "work" && { headers: { [researchPanelHeader]: "v1", [deploymentHeader]: "1" } }),
          cache: "no-store", mode: "same-origin", redirect: "error", signal: AbortSignal.timeout(10_000),
        });
        // A denial from a panel the owner just left must still close the workspace.
        if (response.status === 401 || response.status === 403) {
          denyAccess();
          return;
        }
        if (!active || isDenied()) return;
        if (response.status !== 200) throw new Error("Unexpected panel response");
        const panel = parseOwnerPanel(await response.json(), { view, app });
        if (active && !isDenied()) setState(panel);
      } catch {
        if (active && !isDenied()) setState("failed");
      }
    }

    void read();
    const timer = view === "work" ? window.setInterval(() => {
      if (!document.hidden && active && !isDenied()) void read();
    }, 20_000) : undefined;
    return () => { active = false; window.clearInterval(timer); };
  }, [app, attempt, denyAccess, includeLibrary, includeSources, isDenied, view]);

  function refresh() {
    setState(undefined);
    setAttempt(previous => previous + 1);
  }

  const content = !state ? <p role="status" className="text-sm text-form-muted">
    {view === "home" ? "Checking work that needs you…" : `Loading ${titles[view]}…`}
  </p> : state === "failed" ? <div role="alert" className="rounded-form-block bg-form-surface p-3 text-sm">
    <p>{view === "home" ? "Couldn’t check work that needs you." : `Couldn’t load ${titles[view]}.`}</p>
    {view === "home" && <FormButton className="mt-2" size="sm" onClick={refresh}>Retry</FormButton>}
  </div> : <PanelContent data={state} tools={tools} reviewDifference={reviewDifference} />;

  if (view === "home") return content;
  if (view==="work" && pipeline) {
    const rows=[...pipeline.rows];
    let limited=false;
    if(state && state!=="failed" && state.view==="work"){
      for(const lane of Object.keys(lanes) as (keyof typeof lanes)[]){
        limited ||= state[lane].more;
        state[lane].items.forEach((item,index)=>rows.push({
          id:"build-"+lane+"-"+index,source:"Build",lane,title:item.research?.question??item.title,
          at:item.updatedAt,status:workLabels[item.status],content:<WorkDetails item={item}/>
        }));
      }
    }
    const report=state && state!=="failed" && state.view==="work" ? state.deployments : undefined;
    return <DeploymentContext.Provider value={report}><WorkPipeline deployments={state && state!=="failed" && state.view==="work" &&
      <Deployments report={report} links={pipeline.releases}/>} t3={pipeline.t3} leave={pipeline.leave} rows={rows} toolbar={<>
      {pipeline.toolbar}
      {(!state||state==="failed")&&content}
      {limited&&<span>Showing the latest Build records per status.</span>}
      <button className="underline" disabled={!state} onClick={refresh}>{state==="failed"?"Retry":"Refresh Build"}</button>
    </>}/></DeploymentContext.Provider>;
  }
  return <section aria-labelledby={titleId} className="min-w-0 space-y-4 [overflow-wrap:anywhere]">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 id={titleId} className="fm-title fm-title--compact">{titles[view]}</h2>
      <FormButton size="sm" variant="surface" disabled={!state}
        icon={<RefreshCw className="size-3.5" aria-hidden="true" />} onClick={refresh}>
        {state === "failed" ? "Retry" : "Refresh"}
      </FormButton>
    </div>
    {view === "settings" && <details className="rounded-form-field border border-form-line">
      <summary className="cursor-pointer rounded-form-field px-4 py-3 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-form-accent">
        How DearBuild works
      </summary>
      <dl className="grid gap-4 px-4 pb-4 text-sm md:grid-cols-2">
        {ownerGuide.map(({ title, text }) => <div key={title}>
          <dt className="font-medium">{title}</dt>
          <dd className="mt-1 text-form-muted">{text}</dd>
        </div>)}
      </dl>
    </details>}
    {content}
  </section>;
}

function PanelContent({ data, tools, reviewDifference }: {
  data: OwnerPanel; tools?: PilotTools; reviewDifference?: ReviewDifference;
}) {
  switch (data.view) {
    case "home": {
      const review = data.attention.items.length > 0;
      const blocked = data.blockers.items.length > 0;
      if (!review && !blocked && !(reviewDifference && data.libraryDifferences)) return <p className="text-sm text-form-muted">No other results or blockers to review.</p>;
      return <div className={`grid min-w-0 items-start gap-3 [overflow-wrap:anywhere] ${review && blocked ? "md:grid-cols-2" : ""}`}>
        {reviewDifference && data.libraryDifferences?.map(hint =>
          <div key={hint.edition} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-form-soft p-3 text-sm md:col-span-full">
            <div className="min-w-0">
              <p className="font-medium">Library import differed from an approved rule</p>
              <p className="text-xs text-form-muted">{editions[hint.edition]} · Tested <Timestamp value={hint.checkedAt} /></p>
            </div>
            <FormButton size="sm" variant="surface" onClick={() => reviewDifference(hint)}>
              Check {editions[hint.edition]} result
            </FormButton>
          </div>)}
        {review && <WorkLane lane="attention" data={data.attention} home />}
        {blocked && <WorkLane lane="blockers" data={data.blockers} home />}
      </div>;
    }
    case "work":
      return <div className="grid items-start gap-3 md:grid-cols-2 xl:grid-cols-4">
        <WorkLane lane="attention" data={data.attention} />
        <WorkLane lane="progress" data={data.progress} />
        <WorkLane lane="blockers" data={data.blockers} />
        <WorkLane lane="results" data={data.results} />
      </div>;
    case "playbook":
      return <Playbook data={data} source={tools?.source} />;
    case "settings":
      return <Settings data={data} tools={tools} />;
  }
}

const lanes = {
  attention: { title: "Needs you", icon: ClipboardCheck, empty: "No proposals or results await your review.", theme: "bg-form-tile-blue text-form-accent" },
  progress: { title: "In progress", icon: Activity, empty: "No work is queued or reported in progress.", theme: "bg-form-soft text-form-muted" },
  blockers: { title: "Blockers", icon: TriangleAlert, empty: "No work has a recorded blocker.", theme: "bg-form-notice-bg text-form-notice" },
  results: { title: "Recent results", icon: CheckCircle2, empty: "No finished or closed work is recorded.", theme: "bg-form-added-bg text-form-added-text" },
};

const workLabels: Record<PanelWorkItem["status"], string> = {
  proposed: "Proposal to review",
  review: "Result to review",
  "external-review": "External work · View result",
  approved: "Queued",
  working: "Recorded as running",
  stopping: "Stop requested",
  "external-working": "External work in progress",
  "merge-queued": "Merge queued",
  "merge-running": "Merge recorded as running",
  "deploy-queued": "Deploy queued",
  "deploy-running": "Deploy recorded as running",
  "blocked-configuration": "Configuration blocked",
  "blocked-stale-approval": "Approval is stale",
  "blocked-lease-expired": "Worker lease expired",
  "waiting-for-capacity": "Waiting for capacity",
  failed: "Failed",
  "external-blocked": "External work blocked",
  "external-failed": "External work failed",
  "merge-blocked": "Merge blocked",
  "deploy-blocked": "Deploy blocked",
  done: "Done",
  "external-done": "Reported done",
  merged: "Merged",
  "deploy-done": "Deploy action completed",
  revoked: "Dropped",
};

function Tile({ title, icon: Icon, children, theme = "bg-form-soft text-form-muted" }: {
  title: string; icon: typeof BookOpen; children: ReactNode; theme?: string;
}) {
  const heading = useId();
  return <section aria-labelledby={heading} className="min-w-0 rounded-form-block bg-form-surface p-3.5 sm:p-4">
    <div className="mb-3 flex items-center gap-2.5">
      <span className={`grid size-8 shrink-0 place-items-center rounded-form-chip ${theme}`}>
        <Icon className="size-4" aria-hidden="true" />
      </span>
      <h3 id={heading} className="text-base font-semibold leading-tight tracking-tight">{title}</h3>
    </div>
    {children}
  </section>;
}

function WorkLane({ lane, data, home }: {
  lane: keyof typeof lanes; data: { items: PanelWorkItem[]; more: boolean }; home?: boolean;
}) {
  const { title, icon, empty, theme } = lanes[lane];
  return <Tile title={lane === "attention" && home ? "Work results and proposals" : title} icon={icon} theme={theme}>
    {data.items.length ? <ul className="space-y-2">
      {data.items.map((item, index) => <li key={index}><WorkDetails item={item} /></li>)}
    </ul> : <p className="py-1 text-sm text-form-muted">{empty}</p>}
    {data.more && <p className="mt-3 text-xs text-form-muted">
      {home ? "Open Work to see more items." : `Showing the ${data.items.length} most recently updated items.`}
    </p>}
  </Tile>;
}

const disclosure = "group min-w-0 rounded-form-field bg-form-soft open:bg-form-soft";
const summary = "flex min-h-11 cursor-pointer list-none items-start justify-between gap-2 rounded-form-field p-3 text-sm hover:bg-form-soft-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-form-accent [&::-webkit-details-marker]:hidden";

function DisclosureArrow() {
  return <ChevronDown className="mt-0.5 size-4 shrink-0 text-form-muted group-open:rotate-180" aria-hidden="true" />;
}

function WorkDetails({ item }: { item: PanelWorkItem }) {
  const { story, research } = item;
  if (research) return <details className={disclosure+" [overflow-wrap:anywhere]"}>
    <summary className={summary}>
      <span className="min-w-0">
        <span className="block font-semibold leading-snug">{research.question}</span>
        <span className="mt-1 block text-xs text-form-muted">
          {research.app==="estio" ? "Estio" : "Substo"} · {research.answer ? "Research finding" : "Finding unavailable"}
        </span>
      </span>
      <DisclosureArrow />
    </summary>
    <div className="space-y-3 px-3 pb-3 text-sm text-form-body">
      {research.answer ? <>
        <p>{research.answer.finding}</p>
        <div><p className="font-semibold text-form-ink">What remains unknown</p><p>{research.answer.uncertainty}</p></div>
        <DetailList title="Files cited by the model" items={research.answer.files} />
      </> : <p>The worker returned no usable finding. No change was requested.</p>}
      <div className="space-y-1 text-xs text-form-muted">
        <p>Watched source · <Timestamp value={research.checkedAt} /></p>
        <p>{research.source} · {research.commit}</p>
        <p>Release · <Timestamp value={research.releasedAt} /></p>
        <p>{research.revision} · {research.buildId}</p>
      </div>
      <p className="text-xs text-form-muted">This review cannot confirm live behavior.</p>
    </div>
  </details>;
  return <details className={disclosure}>
    <summary className={summary}>
      <span className="min-w-0">
        <span className="block font-semibold leading-snug">{item.title}</span>
        <span className="mt-1 block text-xs text-form-muted">{workLabels[item.status]}</span>
      </span>
      <DisclosureArrow />
    </summary>
    <div className="space-y-3 px-3 pb-3 text-sm text-form-body">
      {item.status==="external-review" && <p className="text-form-muted">This is a report from another workflow. Open the task in Chats to review an Ask AI plan.</p>}
      {story && <div>
        {story.area && <p className="mb-1 text-xs font-medium text-form-muted">{story.area}</p>}
        <p>{story.concept}</p>
      </div>}
      <div>
        <p className="font-semibold text-form-ink">Expected outcome</p>
        <p className="whitespace-pre-wrap">{item.outcome}</p>
      </div>
      {story && <>
        <DetailList title="What was achieved" items={story.achieved} />
        <DetailList title="How it works" items={story.howItWorks} />
        <DetailList title="Next steps" items={story.next} />
      </>}
      <DetailList title="Acceptance criteria" items={item.acceptance} />
      {item.evidence && <p>Saved evidence check · {item.evidence === "passed" ? "Passed" : "Failed"}</p>}
      <p className="text-xs text-form-muted">Updated <Timestamp value={item.updatedAt} /></p>
    </div>
  </details>;
}

function DetailList({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return <div>
    <p className="font-semibold text-form-ink">{title}</p>
    <ul className="list-disc space-y-1 pl-4">
      {items.map((item, index) => <li key={index} className="whitespace-pre-wrap">{item}</li>)}
    </ul>
  </div>;
}

function Timestamp({ value }: { value: string }) {
  return <time dateTime={value}>{dateFormat.format(new Date(value))}</time>;
}

function Playbook({ source, data: { approved, instructions, repositoryGuidance } }: { source?: PilotTools["source"]; data: Extract<OwnerPanel, { view: "playbook" }> }) {
  return <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
    <Tile title="Approved guidance" icon={ClipboardCheck} theme="bg-form-tile-blue text-form-accent">
      {approved.status === "unavailable" ? <p role="status" className="text-sm text-form-muted">Couldn’t verify the decision history.</p>
        : approved.items.length === 0 ? <p className="text-sm text-form-muted">No approved decisions or goals for this selection.</p>
        : <ul className="space-y-2">
          {approved.items.map((item, index) => <li key={index} className="rounded-form-field bg-form-soft p-3 text-sm">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <p className="font-semibold">{item.name}</p>
              <p className="text-xs text-form-muted">{editions[item.app]} · {item.kind === "decision" ? "Decision" : "Goal"}</p>
            </div>
            <p className="mt-2 whitespace-pre-wrap text-form-body">{item.text}</p>
            <p className="mt-2 text-xs text-form-muted">Approved <Timestamp value={item.acceptedAt} /></p>
            {item.source && source?.(item)}
          </li>)}
        </ul>}
      {approved.status === "truncated" && <p className="mt-3 text-xs text-form-muted">Showing the most recently approved guidance.</p>}
    </Tile>
    <div className="space-y-3">
      <Tile title="Studio preferences" icon={ListChecks}>
        <p className="text-sm font-semibold">Page navigation</p>
        <p className="mt-1 text-xs text-form-muted">Both editions · Project guidance · 20 Dec 2026</p>
        <p className="mt-2 text-sm text-form-body">{studioNavigationPreference}</p>
      </Tile>
      <Tile title="Release preferences" icon={ListChecks}>
        <p className="text-xs text-form-muted">Both editions · Project guidance</p>
        <ul className="mt-2 list-disc space-y-2 pl-4 text-sm text-form-body">
          {releasePreferences.map(item => <li key={item}>{item}</li>)}
        </ul>
      </Tile>
      <Tile title="Agent instructions" icon={BookOpen}>
        <div className="space-y-2">
          {instructions.map(item => <details key={item.name} className={disclosure}>
            <summary className={summary}>
              <span className="min-w-0">
                <span className="block font-semibold">{playbookDefaults[item.name].title}</span>
                <span className="mt-1 block text-xs text-form-muted">{item.source === "saved" ? "Saved instructions" : "Default instructions"}</span>
              </span>
              <DisclosureArrow />
            </summary>
            <p className="whitespace-pre-wrap px-3 pb-3 text-sm text-form-body">{item.text}</p>
          </details>)}
        </div>
      </Tile>
      <Tile title="Reported repository guidance" icon={FileText}>
        {repositoryGuidance.length ? <ul className="space-y-1.5 text-sm text-form-body">
          {repositoryGuidance.map(path => <li key={path}>{path}</li>)}
        </ul> : <p className="text-sm text-form-muted">No repository guidance has been reported.</p>}
      </Tile>
    </div>
  </div>;
}

const savedSwitch = { on: "On", record: "Watching", off: "Off", unavailable: "Unavailable" };
const queueStatus = { enabled: "Enabled", paused: "Paused", unavailable: "Unavailable" };

function Field({ name, children }: { name: string; children: ReactNode }) {
  return <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2 first:pt-0 last:pb-0">
    <dt className="font-medium text-form-muted">{name}</dt>
    <dd className="min-w-0 font-medium text-form-ink">{children}</dd>
  </div>;
}

function reading(value: string | null | undefined, maxAge: number, labels: [string, string]) {
  if (!value) return "Unavailable";
  const age = Date.now() - Date.parse(value);
  return age < 0 ? "Time unconfirmed" : age < maxAge ? labels[0] : labels[1];
}

function Settings({ data, tools }: { data: Extract<OwnerPanel, { view: "settings" }>; tools?: PilotTools }) {
  const { project, permissions } = data;
  return <div className="grid items-start gap-3 md:grid-cols-2">
    <Tile title="Project" icon={GitBranch}>
      <dl className="divide-y divide-form-line text-sm">
        <Field name="Name">{project.name}</Field>
        <Field name="Current selection">{data.app ? editions[data.app] : "All editions"}</Field>
        <Field name="Project editions">{project.editions.map(app => editions[app]).join(", ")}</Field>
        <Field name="Repository">{project.repositories.length ? project.repositories.join(", ") : "No repository recorded"}</Field>
      </dl>
      {tools?.inventory}
      <details className="mt-2 text-sm">
        <summary className="cursor-pointer py-2 font-medium">Independent projects</summary>
        <p>Use the private DearBuild Projects window on the enrolled Mac. Each project has its own access and data.</p>
        <ol className="mt-2 list-decimal space-y-1 pl-5">
          <li>Register an approved repository and check its page map.</li>
          <li>Choose Review reader, then Pair read-only tool.</li>
          <li>Activate connections. Choose Save profile and check access.</li>
        </ol>
      </details>
    </Tile>
    <Tile title="Pilot permissions" icon={LockKeyhole} theme="bg-form-tile-blue text-form-accent">
      <dl className="divide-y divide-form-line text-sm">
        <Field name="Product catalog">Owner · Lookup only</Field>
        <Field name="Pilot setup">{permissions.pilotSetup === "available" ? "Available" : "Off"}</Field>
        <Field name="Confirm features from linked pages">{tools?.pageFeatures ? "Available" : "Off"}</Field>
        <Field name="Write product decisions and goals">{tools?.productRules ? "Available" : "Off"}</Field>
        <Field name="External work reports">{savedSwitch[permissions.externalReports]}</Field>
        <Field name="Direct merge and deployment">{savedSwitch[permissions.workflowActions]}</Field>
        <Field name="Compare source changes">{tools?.comparison ? "Available" : "Off"}</Field>
      </dl>
      <p className="mt-3 text-xs text-form-muted">Ask AI uses a separate Mac relay. A release request still needs approval.</p>
    </Tile>
    <Tile title="Estio Library tools" icon={ClipboardCheck}>
      <dl className="divide-y divide-form-line text-sm">
        <Field name="Leave feedback">{tools?.feedback ? "Available" : "Off"}</Field>
        <Field name="Saved comments">{tools?.history ? "Available" : "Off"}</Field>
        <Field name="Private Review">{tools?.review ? "Available" : "Off"}</Field>
        <Field name="Save comments under a feature">{tools?.filing ? "Available" : "Off"}</Field>
        <Field name="Check delivery">{tools?.delivery ? "Read only" : "Off"}</Field>
        <Field name="Propose and review guidance">{tools?.guidance ? "Available" : "Off"}</Field>
      </dl>
      <p className="mt-3 text-xs text-form-muted">{tools?.feedback ? "Select Leave feedback in Estio Library. Find your private comments in Saved comments, even when the Mac is offline." :
          "Saved comments and Review use separate permissions. Saving a new comment requires a private Review session on your Mac."}</p>
    </Tile>
    <details className={disclosure+" md:col-span-2"}>
      <summary className={summary}>
        <span className="font-medium">Build worker and queue</span>
        <DisclosureArrow />
      </summary>
      <WorkerDetails data={data} />
    </details>
  </div>;
}

function WorkerDetails({ data }: { data: Extract<OwnerPanel, { view: "settings" }> }) {
  const { inventory, worker, permissions } = data;
  return <div className="grid items-start gap-3 p-3 pt-0 md:grid-cols-2">
    <Tile title="Worker and inventory" icon={Database}>
      <dl className="divide-y divide-form-line text-sm">
        <Field name="Mac worker contact">{reading(worker.lastSeenAt, heartbeatMaxAge, ["Recent", "Old"])}</Field>
        {worker.lastSeenAt && <Field name="Last contact"><Timestamp value={worker.lastSeenAt} /></Field>}
        <Field name="Saved inventory">{reading(inventory?.scannedAt, inventoryMaxAge, ["Recent", "Old"])}</Field>
        {inventory && <>
          <Field name="Last saved update"><Timestamp value={inventory.scannedAt} /></Field>
          <Field name="Inventory revision"><code title={inventory.head}>{inventory.head.slice(0, 12)}</code></Field>
        </>}
      </dl>
      <p className="mt-3 text-xs text-form-muted">This worker does not run Ask AI or supply the App architecture map.</p>
    </Tile>
    <Tile title="Execution queue" icon={ListChecks}>
      <dl className="divide-y divide-form-line text-sm">
        <Field name="Saved queue switch">{queueStatus[data.queue]}</Field>
        <Field name="Worker claims in lookup mode">{savedSwitch[permissions.execution]}</Field>
        <Field name="Saved daily review">{savedSwitch[data.dailyReview]}</Field>
        <Field name="Saved Autopilot">{savedSwitch[data.autopilot]}</Field>
      </dl>
      <p className="mt-3 text-xs text-form-muted">Daily review and Autopilot cannot run in lookup mode.</p>
    </Tile>
  </div>;
}
