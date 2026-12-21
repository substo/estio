"use client";

import { useState } from "react";
import { FormButton } from "@/components/form";
import type { ChatSnapshot } from "@/lib/build/owner-chat-api";
import { taskLaunchTitle, unconfirmedReleaseHead, releaseCheck, taskBranch, missingChildEvidence, advance, conversationLimit, turnsNeeded, labels, nextCommand, revisionRequest, plannedRoutes, routeLabel, type Command, type Preferences, type Route, type Workflow } from "@/lib/build/chat-task";

const names = { plan: "Planning", easy: "Simple changes", standard: "Standard changes", hard: "Complex changes", verify: "Verification" };
function Model({ title, choices, value, select }: { title: string; choices: Route[]; value: Route; select: (v: Route) => void }) {
  return <label className="fm-label min-w-0">
    <span>{title}</span>
    <select className="fm-field !w-full" value={value} onChange={event => select(event.target.value as Route)}>
      {!choices.includes(value) && <option disabled value={value}>{routeLabel(value)} unavailable</option>}
      {choices.map(r => <option key={r} value={r}>{routeLabel(r)}</option>)}
    </select>
  </label>;
}

export function ModelGrid({ models, choices, set }: {models: Preferences; choices: Route[]; set: (m: Preferences) => void}) {
  return <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3">
    {(Object.keys(names) as (keyof Preferences)[]).map(k =>
      <Model key={k} title={names[k]} choices={choices} value={models[k]} select={v => set({ ...models, [k]: v })} />)}
  </div>;
}

export function TaskSettings({ auto, push, setPush }: { auto: boolean; push: boolean; setPush: (v: boolean) => void }) {
  return <div className="w-full space-y-2 text-sm text-form-muted">
    {auto ? <>
      <p>AI chooses the steps, models and subagents, then edits, commits and verifies. Deployment needs separate approval.</p>
      <label className="flex items-center gap-2 text-form-ink"><input type="checkbox" checked={push}
        onChange={e => setPush(e.target.checked)} />Push the task branch after verification</label>
    </> : <p>AI will propose the steps, models and any subagents. Review the plan here before edits start.</p>}
  </div>;
}

export function TaskReport({ w }: { w: Workflow }) {
  const result = w.result;
  return <div className="space-y-2 text-sm">
    <p className="font-semibold">{labels[w.stage]} · {routeLabel(w.route)}{w.automatic && " · Automatic"}</p>
    {result && <>
      {missingChildEvidence(w) && <p role="alert">T3 could not confirm a fresh subagent with the planned model. Further steps stopped. Request a revised plan.</p>}
      {w.delegation==="confirmed" && <p className="text-form-muted">{w.stage==="verify"?"Fresh reviewer":"Subagent"} · T3 confirmed the model</p>}
      {w.declined && <strong>Plan declined. No changes started.</strong>}
      {result.question ? <div className="rounded-xl bg-form-soft p-3"><strong>AI needs your answer</strong>
        <p>{result.question}</p></div> : !result.ok && <strong>Stopped for review</strong>}
      {w.guidanceChanged ? <p role="alert">Product guidance or related work changed. Request a revised plan before continuing.</p>
        : w.guidance?.review ? <p role="alert">Check product guidance before continuing. Clarify the feature in a revised plan.</p>
        : w.stage === "plan" && w.guidance?.label && <p className="text-form-muted">
          {w.guidance.match === "advisory" ? "Suggested feature" : "Selected feature"} · {w.guidance.label} · {w.guidance.count} approved
        </p>}
      {w.stage==="plan" && w.guidance?.difference && <p role="alert">The Library check differs from approved guidance. Review the evidence before approving edits. Automatic push is off.</p>}
      {w.paused && <p role="status">Paused. Request a revised plan to continue.</p>}
      <p>{result.what}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <dt className="text-form-muted">Why</dt><dd>{result.why}</dd>
        <dt className="text-form-muted">How</dt><dd>{result.how}</dd>
        <dt className="text-form-muted">Checks</dt><dd>{result.checks}</dd>
      </dl>
      {w.stage === "plan" && result.ok && <div className="space-y-3 border-t border-form-line pt-3">
        <h4 className="font-semibold">{w.options.mode === "review" ? "Proposed plan and models" : "Implementation plan and models"}</h4>
        <ol className="list-decimal space-y-3 pl-4">
          {w.steps.map((s,i) => {
            const choice = w.modelPlan?.steps[i];
            return <li key={i}>
              <p className="font-medium">{s.title}</p>
              <p>{routeLabel(choice?.route ?? w.options.models[s.difficulty])}
                {(choice ? choice.delegate : w.options.execution === "agents") && " · Subagent"}</p>
              {choice && <p className="text-form-muted">{choice.reason}</p>}
            </li>;
          })}
        </ol>
        <div>
          <p className="font-medium">Verification · {routeLabel(w.modelPlan?.verify.route ?? w.options.models.verify)}{w.options.independent && " · Fresh reviewer"}</p>
          {w.modelPlan && <p className="text-form-muted">{w.modelPlan.verify.reason}</p>}
        </div>
      </div>}
      {w.head && <p className="font-mono text-xs text-form-muted">{w.head.slice(0,12)}</p>}
    </>}
  </div>;
}

type Thread = NonNullable<ChatSnapshot["thread"]>;
export function TaskAction({ w, choices, disabled, submit, decline, thread, stopped, releaseNotice }: {
  releaseNotice?:string;
  thread: Thread; stopped?: boolean;
  w: Workflow; choices: Route[]; disabled: boolean; submit: (command: Command, correction?: string) => void; decline: (head: string) => void;
}) {
  const [editing, edit] = useState(false);
  const [note, setNote] = useState("");
  const request = revisionRequest(w, stopped);
  const next = stopped ? undefined : nextCommand(w);
  const hasRoom = (command: Command) => thread.turns.length + turnsNeeded(advance(command, w, false, stopped)) <= conversationLimit;
  const limit = <p role="status">This chat has too few turns left to finish that plan. Start a new task from Home.</p>;
  const action = stopped ? null : next && !hasRoom(next) ? limit : <NextAction {...{w, choices, disabled, submit, decline, thread}} />;
  const unconfirmed = thread.turns.at(-1)?.status === "uncertain";
  if (unconfirmed && !unconfirmedReleaseHead(thread.turns))
    return <p role="status">The approval history is incomplete. Check the original task before requesting another release.</p>;
  if (w.stage === "ship" && (w.result?.ok || unconfirmed)) {
    const record = thread.publication;
    return <section aria-live="polite" aria-label="Release status" className="space-y-1 rounded-xl bg-form-soft p-3 text-sm [overflow-wrap:anywhere]">
      {unconfirmed && <>
        <h4 className="font-semibold">Release request unconfirmed</h4>
        <p>Do not send the request again. Publication of <code>{w.head?.slice(0,12)}</code> does not confirm delivery of this request.</p>
        {!record && <details>
          <summary className="cursor-pointer">If the release stays unconfirmed</summary>
          <p>Check <strong>{taskLaunchTitle(thread.id)}</strong> in T3 Code for a pending permission or a release result.</p>
        </details>}
      </>}
      {record ? <>
        <h4 className="font-semibold">Published in {record.revision.slice(0, 12)}</h4>
        <p><time dateTime={record.at}>{new Date(record.at).toLocaleString()}</time></p>
        <p>{record.included === "yes" ? "This commit is in the current release history." :
          record.included === "no" ? "This commit is outside the current release history." :
            "Current release history is incomplete."}</p>
        <p className="text-form-muted">Publication confirms the commit. The user outcome needs a separate check.</p>
      </> : <>
        {!unconfirmed && <h4 className="font-semibold">Release requested</h4>}
        <p>No matching publication is visible yet.</p>
        <p>{releaseNotice ?? "Refresh this task to check again."}</p>
      </>}
    </section>;
  }
  if (!request) return action;
  if (!hasRoom(request)) return <>{action}{(!next || hasRoom(next)) && limit}</>;
  if (!editing) return <div className="space-y-2">
    {action}
    <FormButton size="sm" onClick={() => edit(true)}>{stopped ? "Replan stopped step" : w.result?.question ? "Answer question" : w.result?.ok ? "Request changes" : "Explain and replan"}</FormButton>
  </div>;
  const available = choices.includes(w.options.models.plan);
  return <form className="space-y-3 rounded-xl bg-form-soft p-3 text-sm" onSubmit={event => {
    event.preventDefault();
    if (available && !disabled && note.trim()) submit(request, note);
  }}>
    <label className="fm-label">{w.result?.question ? "Your answer" : "What should change?"}
      <textarea className="fm-field mt-1 min-h-24 w-full" value={note} maxLength={8000}
        onChange={event => setNote(event.target.value)} autoFocus />
    </label>
    {w.guidance?.review && w.guidance.match === "none" &&
      <p>Include the feature name in a short answer. Your original request stays in this chat.</p>}
    <p>AI will revise the plan in this chat. Review the new steps and models before any further edits.</p>
    {!available && <p role="status">The original planning model is unavailable.</p>}
    <div className="flex flex-wrap gap-2">
      <FormButton variant="primary" type="submit" size="sm" disabled={disabled || !available || !note.trim()}>{w.result?.question ? "Answer and replan" : "Revise plan"}</FormButton>
      <FormButton type="button" size="sm" onClick={() => edit(false)}>Cancel</FormButton>
    </div>
  </form>;
}

function ReleaseSummary({ thread, proof }: { thread: Thread; proof: NonNullable<ReturnType<typeof releaseCheck>> }) {
  return <section aria-label="Release review" className="min-w-0 space-y-2 [overflow-wrap:anywhere]">
    <h4 className="font-semibold">Ready to request deployment</h4>
    <ul className="list-disc space-y-1 pl-4">{proof.edits.map((edit,i) => <li key={i}>{edit.what}</li>)}</ul>
    <p><strong>{proof.fresh ? "Fresh reviewer" : "Verification"} · {routeLabel(proof.route)}</strong></p>
    <p className="whitespace-pre-wrap">{proof.checks}</p>
    <details>
      <summary className="cursor-pointer">Release steps and risk</summary>
      <div className="space-y-2 pt-2">
        <p>Task branch <code>{taskBranch(thread.id)}</code> from <code>{proof.base}</code>.</p>
        <p>The release keeper checks the exact task commit and integrates it into <code>release/studio-go-live</code>. Other changes may require another approval.</p>
        <code className="block whitespace-pre-wrap">PRISMA_SCHEMA_SYNC_MODE=migrate-only ./deploy-local-build.sh</code>
        <p>The script backs up production, builds, uploads and applies pending migrations. Migrations can lock tables. It switches Caddy traffic and checks or restarts PM2 services.</p>
        <p>A request can stop before publication. Check Recent changes for the serving release. A failed deployment requires a new approval.</p>
      </div>
    </details>
  </section>;
}

function NextAction({ w, choices, disabled, submit, decline, thread }: {
  thread: Thread;
  w: Workflow; choices: Route[]; disabled: boolean; submit: (command: Command) => void; decline: (head: string) => void;
}) {
  const next = nextCommand(w);
  const [picked, pick] = useState<Route>();
  const [approved, approve] = useState(false);
  if (!next || next.stage === "plan") return w.stage === "ship" && w.result?.ok
    ? <p role="status">Release requested. Check Recent changes for publication evidence.</p> : null;
  const model = picked ?? ("route" in next ? next.route : w.route);
  const deploying = next.stage === "ship";
  const proof = deploying ? releaseCheck(thread.turns) : undefined;
  if (deploying && (!proof || proof.head !== next.head))
    return <p role="status">This chat lacks matching implementation, verification or push results. Deployment is unavailable.</p>;
  const approvePlan = next.stage === "implement" && !!next.approve;
  const available = choices.includes(model) && (w.stage !== "plan" || !w.modelPlan ||
    plannedRoutes(w.modelPlan).every(r => choices.includes(r)));
  const label = approvePlan ? "Approve plan and models" : next.stage === "implement" ? (w.stage === "plan" ? "Approve plan and implement" : "Implement next step")
    : next.stage === "verify" ? "Verify changes" : deploying ? "Request deployment" : "Push task branch";
  return <div className="space-y-3 rounded-xl bg-form-soft p-3 text-sm">
    {!w.modelPlan && "route" in next && <Model title={next.stage === "implement" ? "Implementation model" : "Review model"}
      choices={choices} value={model} select={pick} />}
    {approvePlan && <p>Approve all listed steps, local commits and verification. Push and deployment each need separate approval.</p>}
    {!approvePlan && next.stage === "implement" && <p>Run tests and commit the approved step locally.</p>}
    {next.stage === "verify" && <p>Review the complete change with {routeLabel(model)} in this conversation.</p>}
    {proof && <ReleaseSummary thread={thread} proof={proof} />}
    {deploying && <label className="flex items-start gap-2"><input type="checkbox" checked={approved}
      onChange={e => approve(e.target.checked)} />
      <span className="min-w-0 [overflow-wrap:anywhere]">I approve one guarded production release request for <code>{next.head}</code>.</span>
    </label>}
    {!available && <p role="status">Check the Mac and model availability before continuing.</p>}
    <div className="flex flex-wrap gap-2">
      <FormButton variant="primary" size="sm" disabled={disabled || !available || deploying && !approved}
        onClick={() => submit("route" in next ? { ...next, route: model } : next)}>{label}</FormButton>
      {approvePlan && <FormButton size="sm" disabled={disabled} onClick={() => decline(next.head)}>Decline plan</FormButton>}
    </div>
  </div>;
}

export function RecentChanges({ changes, open, partial, refresh, busy, releaseNotice }: {releaseNotice?:string; partial?:boolean; refresh:()=>void; busy:boolean; changes: NonNullable<ChatSnapshot["changes"]>; open: (id: string) => void}) {
  const states = { published: "Published", committed: "Local commit", pushed: "Pushed", requested: "Release requested" };
  return <section className="mb-4 min-w-0 rounded-2xl bg-form-surface p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-semibold">Recent changes</h2>
      <FormButton size="sm" disabled={busy} onClick={refresh}>Refresh changes</FormButton>
    </div>
    {releaseNotice && <p role="status" className="mt-1 text-sm text-form-muted">{releaseNotice}</p>}
    {partial && <p className="mt-1 text-xs text-form-muted">Release history is incomplete. Some tasks show only their last confirmed step.</p>}
    {!changes.length && <p className="mt-2 text-sm text-form-muted">Completed Ask AI changes will appear here.</p>}
    <div className="divide-y divide-form-line">{changes.map(c => <details key={[c.thread,c.revision,c.thread ? "" : c.at].join("-")} className="py-3 text-sm [overflow-wrap:anywhere]">
      <summary className="cursor-pointer"><span className="font-medium">{c.what}</span>
        <span aria-live="polite" className="mt-1 block text-xs text-form-muted">{states[c.state]} · {c.app === "platform" ? "Platform" : c.app === "both" ? "Both editions" : c.app === "estio" ? "Estio" : "Substo"} · {new Date(c.at).toLocaleString()} · {c.revision.slice(0,9)}{c.serving === true && " · In current release"}{c.serving === false && c.thread && " · Outside current release"}</span>
      </summary>
      <dl className="my-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        {c.publishedIn && c.publishedIn !== c.revision && <><dt>Release</dt><dd>{c.publishedIn.slice(0,12)}</dd></>}
        <dt>Why</dt><dd>{c.why}</dd><dt>How</dt><dd>{c.how}</dd><dt>Checks</dt><dd>{c.checks}</dd>
      </dl>
      {c.thread && <FormButton size="sm" onClick={() => c.thread && open(c.thread)}>Open task</FormButton>}
    </details>)}</div>
  </section>;
}
