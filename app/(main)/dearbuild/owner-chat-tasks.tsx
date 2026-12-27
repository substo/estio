"use client";

import { useState, type ReactNode } from "react";
import { OwnerScopeReview } from "./owner-scope-review";
import { modelRoles, useRevisionModels } from "./owner-revision-models";
import { FormButton } from "@/components/form";
import { TaskProduct } from "./owner-task-product";
import type { LookupProduct, LookupEdition } from "./owner-lookup-read";
import { needsProduct, type ChatSnapshot, type ContextChange } from "@/lib/build/owner-chat-api";
import { secondReviewRequest, plannedRoutes, handoffRequest, executionChecks, verificationRequest, taskLaunchTitle, failedReleaseHead, unconfirmedPushHead, unconfirmedReleaseHead, pushCheck, releaseCheck, taskBranch, missingChildEvidence, requiresSubagents, advance, conversationLimit, turnsNeeded, labels, nextCommand, revisionRequest, requiredRoutes, routeLabel, type Command, type Preferences, type Route, type Workflow } from "@/lib/build/chat-task";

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
    {(Object.keys(modelRoles) as (keyof Preferences)[]).map(k =>
      <Model key={k} title={modelRoles[k]} choices={choices} value={models[k]} select={v => set({ ...models, [k]: v })} />)}
  </div>;
}

export function TaskSettings({ auto, push, setPush, directOnly }: { directOnly?: boolean; auto: boolean; push: boolean; setPush: (v: boolean) => void }) {
  return <div className="w-full space-y-2 text-sm text-form-muted">
    {auto ? <>
      <p>AI chooses {directOnly ? "the steps and models" : "the steps, models and subagents"}, then edits, commits and verifies. Deployment needs separate approval.</p>
      <label className="flex items-center gap-2 text-form-ink"><input type="checkbox" checked={push}
        onChange={e => setPush(e.target.checked)} />Push the task branch after verification</label>
    </> : <p>AI will propose {directOnly ? "the steps and models" : "the steps, models and any subagents"}. Review the plan here before edits start.</p>}
    {directOnly && <p>T3 will work directly. Subagents are unavailable.</p>}
  </div>;
}

const stages = {
  plan:"Planning", implement:"Implementation", verify:"Verification", push:"Branch push",
  ship:"Release request", review:"Needs review", earlierRevision:"From earlier revisions",
};
function ChangeNotice({change,w}: {change?:ContextChange; w:Workflow}) {
  return <div role="alert" className="space-y-1 rounded-xl bg-form-soft p-3">
    <strong>{change?.kind === "tasks" ? "Related Ask AI tasks changed."
      : change?.kind === "commits" ? "Release evidence changed for earlier commits."
      : change?.kind === "build" ? "Linked Build work changed."
      : change?.kind === "guidance" ? "Product guidance or its supporting evidence changed."
      : "Product guidance or related work changed."}</strong>
    {change?.kind === "tasks" && <>
      <p className="text-form-muted">When planned → Last check</p>
      {(Object.keys(stages) as (keyof typeof stages)[]).map(key => {
        const from = change.before?.[key] ?? 0, to = change.now?.[key] ?? 0;
        return from === to ? null : <p key={key}>{stages[key]} · {from} → {to}</p>;
      })}
    </>}
    {change?.kind === "commits" && <>
      <p className="text-form-muted">When planned → Last check</p>
      {(["included","excluded","unknown"] as const).map(key => {
        const from = change.before?.[key] ?? 0, to = change.now?.[key] ?? 0;
        const label = {included:"In release", excluded:"Previously published and now outside", unknown:"Unknown"}[key];
        return from === to ? null : <p key={key}>{label} · {from} → {to}</p>;
      })}
    </>}
    {w.stage==="push" ? <p>Deployment is on hold. Check the current work before starting a new task.</p>
      : revisionRequest(w) && <p>Review an updated plan before continuing.</p>}
  </div>;
}

export function TaskReport({ w, change, outdated, comparison, retryFullRequest }: { comparison?: ReactNode; w: Workflow; change?:ContextChange; outdated?:boolean; retryFullRequest?:boolean }) {
  const result = w.result;
  return <div className="space-y-2 text-sm">
    <p className="font-semibold">{labels[w.stage]} · {routeLabel(w.route)}{w.automatic && " · Automatic"}</p>
    {result && <>
      <details className="text-form-muted">
        <summary className="cursor-pointer">{w.modelReported ? "T3 reported the requested model" : "Requested model only"}</summary>
        <p>{w.modelReported ? "The completed run reports the same model as this step." :
          "This task record has no confirmation of the model that ran."} The reasoning level shows the requested setting.</p>
      </details>
      {missingChildEvidence(w) && <p role="alert">T3 could not confirm a fresh subagent working alone with the planned model settings. Further steps stopped. Request a revised plan.</p>}
      {w.delegation==="confirmed" && <p className="text-form-muted">{w.stage==="verify"?"Fresh reviewer":"Subagent"} · T3 confirmed the model</p>}
      {w.declined && <strong>{w.stage==="push" && result.ok ? "Finished after push. This task did not request deployment." :
        !result.ok && (w.stage==="implement" || w.stage==="verify") ?
        "Task closed. The failed result stays in Chats." : w.stage==="verify" ? "Finished locally. No push was requested." : !result.ok ? "Request closed. The conversation stays in Chats." :
        w.revising ? "Revised plan declined. Earlier work stays in this chat." : "Plan declined. No changes started."}</strong>}
      {!w.declined && (result.question ? <div className="rounded-xl bg-form-soft p-3"><strong>{outdated ? "Earlier question" : "AI needs your answer"}</strong>
        <p>{result.question}</p></div> : !result.ok && <strong>{outdated?"Earlier attempt":"Stopped for review"}</strong>)}
      {!w.declined && (w.guidanceChanged ? !outdated && <ChangeNotice w={w} change={change} />
        : retryFullRequest ? !outdated && <p role="alert">Product search could not match this long request. You can now recheck the full text in this chat.</p>
        : w.guidance?.review ? !outdated && <p role="alert">{w.guidance.match==="explicit"
          ? "This task is on hold. Check the approved rules and their sources before replanning."
          : "Check product guidance before continuing. Clarify the feature in a revised plan."}</p>
        : w.stage === "plan" && w.guidance?.label && <p className="text-form-muted">
          {w.guidance.match === "advisory" ? "Suggested feature" : "Selected feature"} · {w.guidance.label} · {w.guidance.count} approved
        </p>)}
      {comparison}
      {w.stage==="plan" && w.guidance?.difference && <p role="alert">The Library check differs from approved guidance. Review the evidence before approving edits. Automatic push is off.</p>}
      {w.paused && !w.declined && !outdated && <p role="status">{w.interrupt==="finished" && "The run finished before the stop was confirmed. "}Paused. Request a revised plan to continue.</p>}
      <p>{result.what}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <dt className="text-form-muted">Why</dt><dd>{result.why}</dd>
        <dt className="text-form-muted">How</dt><dd>{result.how}</dd>
        <dt className="text-form-muted">{w.stage==="plan" && result.ok ? "Planned checks" : "Checks"}</dt><dd>{result.checks}</dd>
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
export function TaskAction({ chooseIn, products, w, choices, profile, disabled, submit, decline, thread, stopped, releaseNotice, directOnly }: {
  profile?:ChatSnapshot["preferences"];
  directOnly?:boolean;
  releaseNotice?:string;
  thread: Thread; stopped?: boolean;
  chooseIn?: LookupEdition; products?: LookupProduct[];
  w: Workflow; choices: Route[]; disabled: boolean; submit: (command: Command, correction?: string, choice?: LookupProduct) => void; decline: (head: string) => void;
}) {
  const [editing, edit] = useState(false);
  const [note, setNote] = useState("");
  const {request,available,showRecovery,control,resetModels}=useRevisionModels(w,choices,profile,stopped);
  const renewal=thread.turns.at(-1)?.canReapprove;
  const next = renewal ? handoffRequest(w) : stopped ? undefined : nextCommand(w);
  const hasRoom = (command: Command) => thread.turns.length + turnsNeeded(advance(command, w, false, stopped || renewal)) <= conversationLimit;
  const limit = <p role="status">This chat has too few turns left to finish that plan. Start a new task from Home.</p>;
  const latest=thread.turns.at(-1);
  const unsent = stopped && latest?.canReplan && latest.status==="blocked";
  const plannedChecks = w.stage==="verify" && (unsent || (w.result?.ok===false && latest?.status==="answered"))
    ? executionChecks(thread.turns.slice(0,-1), w,latest.question) : undefined;
  const retry = plannedChecks && !(directOnly && w.options.independent) ? verificationRequest(w,unsent) : undefined;
  const action = stopped ? null : next && !hasRoom(next) ? limit : <NextAction {...{w, choices, disabled, submit, decline, thread, directOnly}} />;
  const review = plannedChecks && <details className="text-sm [overflow-wrap:anywhere]">
    <summary className="cursor-pointer">Compare with planned checks</summary>
    <p className="whitespace-pre-wrap pt-1">{plannedChecks}</p>
  </details>;
  const checkAgain = retry && hasRoom(retry) && <div className="space-y-2 text-sm">
    <p>{unsent ? "Run the planned checks" : "Repeat the checks"} on <code>{retry.head.slice(0,12)}</code> with {routeLabel(retry.route)}.
      {" "}{w.options.independent && "A fresh reviewer will run them. "}No edits. Push needs separate approval.</p>
    <FormButton size="sm" disabled={disabled || !choices.includes(retry.route)}
      onClick={() => submit(retry)}>{unsent ? "Run planned checks" : "Verify again"}</FormButton>
    {!choices.includes(retry.route) && <p role="status">The verification model is unavailable.</p>}
  </div>;
  const unconfirmed = thread.turns.at(-1)?.status === "uncertain";
  const missingPush = unconfirmed && w.stage === "push";
  const failed = w.stage === "ship" && w.result?.ok === false;
  if (missingPush && !unconfirmedPushHead(thread.turns))
    return <p role="status">Push unconfirmed. The task history cannot identify a verified commit. Do not repeat the push.</p>;
  if ((unconfirmed && !missingPush && !unconfirmedReleaseHead(thread.turns)) || (failed && !failedReleaseHead(thread.turns)))
    return <p role="status">The approval history is incomplete. Check the original task before requesting another release.</p>;
  const separate = thread.publication && (w.stage === "push" || thread.turns.at(-1)?.status === "blocked");
  if (missingPush || separate || failed || (w.stage === "ship" && (w.result?.ok || unconfirmed))) {
    const record = thread.publication;
    return <section aria-live="polite" aria-label="Release status" className="space-y-1 rounded-xl bg-form-soft p-3 text-sm [overflow-wrap:anywhere]">
      {missingPush && <>
        <h4 className="font-semibold">Push unconfirmed</h4>
        <p>Do not repeat the push. This task did not request deployment.</p>
        <p>{record ? "A separate release included" : "Verified commit"} <code>{w.head?.slice(0,12)}</code>.
          {record && " This does not confirm the push."}</p>
      </>}
      {separate && !missingPush && <p>This commit was published outside this task. Check the change before planning any further work.</p>}
      {failed && <>
        <h4 className="font-semibold">Release handoff failed</h4>
        <p>T3 reported a failure. DearBuild will not repeat the request.</p>
      </>}
      {unconfirmed && !missingPush && <>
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
        {record.inclusion && <p>Commit {record.inclusion.kind} in {record.inclusion.revision.slice(0,12)} · {" "}
          <time dateTime={record.inclusion.at}>{new Date(record.inclusion.at).toLocaleString()}</time></p>}
        <p>{record.included === "yes" ? "This commit is in the current release history." :
          record.included === "no" ? "This commit is outside the current release history." :
            "Current release history is incomplete."}</p>
        <p className="text-form-muted">Publication confirms the commit. The user outcome needs a separate check.</p>
      </> : <>
        {!unconfirmed && !failed && <h4 className="font-semibold">Release requested</h4>}
        <p>No matching publication is visible yet.</p>
        <p>{releaseNotice ?? "Refresh this task to check again."}</p>
      </>}
    </section>;
  }
  if (directOnly && w.options.independent && request)
    return <>{action}{review}{!next && <p role="status">Reconnect the fresh reviewer to continue this task.</p>}</>;
  if (!request) return action;
  if (!hasRoom(request)) return <>{action}{review}{checkAgain}{(!next || hasRoom(next)) && limit}</>;
  const unsentWork = unsent && (w.stage === "implement" || w.stage === "verify");
  const heldEdit = latest?.status === "answered" && w.stage === "implement" && w.result?.ok === false &&
    !w.result.question && !w.guidance?.review && !w.guidanceChanged && !w.paused;
  if (!editing) return <div className="space-y-2">
    {action}
    {review}
    {checkAgain}
    {showRecovery && control}
    {(unsentWork || heldEdit) && <>
      <p className="text-sm">Keep the original request and check any completed work. Review the new plan before edits. Automatic push stays off.</p>
      <FormButton variant="primary" size="sm" disabled={disabled || !available} onClick={() =>
        submit(request,heldEdit
          ? "Inspect the full local diff first. Plan only the remaining work for my original request. Wait for my approval."
          : "Review the completed work and plan the remaining steps for my original request. Wait for my approval.")}>
        Request a new plan
      </FormButton>
    </>}
    {chooseIn && latest?.retryFullRequest && <>
      <p className="text-sm">AI will read the original request again. Review the new plan before edits. Automatic push stays off.</p>
      <FormButton variant="primary" size="sm" disabled={disabled || !available}
        onClick={() => submit(request,latest.question)}>Replan with full request</FormButton>
    </>}
    {chooseIn && products?.length && latest?.status === "answered" && needsProduct(w) &&
      thread.turns.every(t=>t.workflow?.stage==="plan") ?
      <TaskProduct products={products} app={chooseIn} disabled={disabled || !available} question={w.result?.question}
        answer={note} editAnswer={setNote} submit={(choice,message)=>submit(request,message,choice)} /> : null}
    {latest?.scopeReview && <OwnerScopeReview key={latest.scopeReview.version} turn={latest} request={request}
      disabled={disabled || !available} submit={submit} />}
    {latest?.status === "answered" && w.stage === "plan" && w.result?.ok === false &&
      !w.result.question && !w.guidance?.review && !w.guidanceChanged && !w.paused && <>
      <p>Keep this request and check the new plan before edits. Automatic push stays off.</p>
      <FormButton variant="primary" size="sm" disabled={disabled || !available} onClick={() =>
        submit(request,"Plan my original request again. Include the steps, model choices and verification. Wait for my approval.")}>
        Request a new plan
      </FormButton>
    </>}
    {w.stage === "plan" && w.guidanceChanged && (!w.guidance?.review || w.guidance.match==="explicit") && w.result?.ok && !w.result.question && <>
      <p>Keep the original request and check current guidance and work. No edits start until you approve the new plan.</p>
      <FormButton variant="primary" size="sm" disabled={disabled || !available} onClick={() =>
        submit(request,"Update the plan for my original request using the latest guidance and related work.")}>Update plan</FormButton>
    </>}
    <FormButton size="sm" onClick={() => edit(true)}>{unsentWork ? "Add instructions" : stopped ? "Replan stopped step" : w.result?.question ? "Answer question" : w.result?.ok ? "Request changes" : "Explain and replan"}</FormButton>
  </div>;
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
    {control}
    <div className="flex flex-wrap gap-2">
      <FormButton variant="primary" type="submit" size="sm" disabled={disabled || !available || !note.trim()}>{w.result?.question ? "Answer and replan" : "Revise plan"}</FormButton>
      <FormButton type="button" size="sm" onClick={() => {resetModels(); edit(false);}}>Cancel</FormButton>
    </div>
  </form>;
}

function HandoffSummary({ thread, proof, deploying }: {
  thread: Thread; proof: NonNullable<ReturnType<typeof releaseCheck>>; deploying:boolean;
}) {
  const earlier = thread.turns.slice(0,-proof.edits.length-(proof.retries ?? 0)-(deploying ? 2 : 1)).flatMap(({status,workflow:w},i) =>
    status==="answered" && w?.stage==="implement" && w.result && w.head && w.base===proof.base &&
      (w.result.ok || (thread.turns[i-1]?.workflow?.head && thread.turns[i-1].workflow?.head !== w.head))
      ? [{head:w.head,what:w.result.what}] : []);
  return <section aria-label={deploying ? "Release review" : "Push review"} className="min-w-0 space-y-2 [overflow-wrap:anywhere]">
    <h4 className="font-semibold">{deploying ? "Ready to request deployment" : "Ready to push"}</h4>
    <ul className="list-disc space-y-1 pl-4">{proof.edits.map((edit,i) => <li key={i}>{edit.what}</li>)}</ul>
    {!!earlier.length && <details>
      <summary className="cursor-pointer">Earlier edits in this task ({earlier.length})</summary>
      <p>Later edits may have changed these results.</p>
      <ul className="list-disc space-y-1 pl-4">{earlier.map((edit,i) =>
        <li key={i}>{edit.what} · <code>{edit.head.slice(0,12)}</code></li>)}</ul>
    </details>}
    {proof.planned && <div>
      <p className="font-semibold">Planned checks</p>
      <p className="whitespace-pre-wrap">{proof.planned}</p>
    </div>}
    <p><strong>{proof.fresh ? "Fresh reviewer" : "Verification"} · {routeLabel(proof.route)}</strong></p>
    <p className="whitespace-pre-wrap">{proof.checks}</p>
    {proof.reviews && <details>
      <summary className="cursor-pointer">Earlier passing checks on this commit ({proof.reviews.length})</summary>
      <ul className="list-disc space-y-1 pl-4">{proof.reviews.map((review,i) =>
        <li key={i}>{routeLabel(review.route)} · {review.checks}</li>)}</ul>
    </details>}
    {proof.failures && <details>
      <summary className="cursor-pointer">Earlier failed checks on this commit ({proof.failures.length})</summary>
      <ul className="list-disc space-y-1 pl-4">{proof.failures.map((failed,i) =>
        <li key={i}>{failed.what} {failed.checks}</li>)}</ul>
    </details>}
    {!deploying ? <>
      <p>Push <code>{proof.head.slice(0,12)}</code> to the task branch on GitHub. Deployment needs separate approval.</p>
      <details>
        <summary className="cursor-pointer">Branch and commit</summary>
        <p>Branch <code>{taskBranch(thread.id)}</code></p>
        <p>Commit <code>{proof.head}</code></p>
        <p>Base <code>{proof.base}</code></p>
      </details>
    </> : <details>
      <summary className="cursor-pointer">Release steps and risk</summary>
      <div className="space-y-2 pt-2">
        <p>Task branch <code>{taskBranch(thread.id)}</code> from <code>{proof.base}</code>.</p>
        <p>The release keeper checks the exact task commit and integrates it into <code>release/studio-go-live</code>. Other changes may require another approval.</p>
        <code className="block whitespace-pre-wrap">PRISMA_SCHEMA_SYNC_MODE=migrate-only ./deploy-local-build.sh</code>
        <p>The script backs up production, builds, uploads and applies pending migrations. Migrations can lock tables. It switches Caddy traffic and checks or restarts PM2 services.</p>
        <p>A request can stop before publication. Check Recent changes for the serving release. A failed deployment requires a new approval.</p>
      </div>
    </details>}
  </section>;
}

function SecondReview({w,choices,disabled,submit}: {
  w:Workflow; choices:Route[]; disabled:boolean; submit:(command:Command)=>void;
}) {
  const [picked, pick] = useState<Route>();
  const eligible = choices.filter(r => w.candidates?.includes(r));
  const selected = picked ?? w.route;
  const request = secondReviewRequest(w,selected);
  if (!request) return null;
  return <details>
    <summary className="cursor-pointer">Get a second opinion before push</summary>
    <fieldset disabled={disabled} className="mt-2 grid min-w-0 gap-2">
      <p>A fresh reviewer will check the same commit against the plan. No edits. Push waits for a pass and your approval.</p>
      <Model title="Second reviewer" choices={eligible} value={selected} select={pick}/>
      <FormButton size="sm" disabled={!eligible.includes(selected)}
        onClick={() => submit(request)}>Request second review</FormButton>
    </fieldset>
  </details>;
}

function NextAction({ w, choices, disabled, submit, decline, thread, directOnly }: {
  directOnly?:boolean;
  thread: Thread;
  w: Workflow; choices: Route[]; disabled: boolean; submit: (command: Command) => void; decline: (head: string) => void;
}) {
  const renewal=thread.turns.at(-1)?.canReapprove;
  const next:Command|undefined = renewal ? handoffRequest(w) : nextCommand(w);
  const [picked, pick] = useState<Route>();
  const [selection, selectRoutes] = useState<Route[]>();
  const [approved, approve] = useState(false);
  if (!next || next.stage === "plan") return w.stage === "ship" && w.result?.ok
    ? <p role="status">Release requested. Check Recent changes for publication evidence.</p> : null;
  const model = picked ?? ("route" in next ? next.route : w.route);
  const deploying = next.stage === "ship";
  const proof = deploying ? releaseCheck(thread.turns) : next.stage === "push" ? pushCheck(thread.turns) : undefined;
  if (proof && w.modelPlan && !proof.planned)
    return <p role="status">The plan does not match the verified steps. Refresh the conversation before continuing.</p>;
  if (next.stage === "push" && (!proof || proof.head !== next.head))
    return <p role="status">Implementation and verification records do not match. Push is unavailable.</p>;
  if (deploying && (!proof || proof.head !== next.head))
    return <p role="status">This chat lacks matching implementation, verification or push results. Deployment is unavailable.</p>;
  const approvePlan = next.stage === "implement" && !!next.approve;
  const proposal = next.stage === "implement" && next.approve && w.options.execution === "adaptive" &&
    w.candidates && !w.options.push ? plannedRoutes(next.approve) : undefined;
  const eligible = choices.filter(r => w.candidates?.includes(r));
  const changed = proposal && selection?.some((r,i) => r !== proposal[i]) ? selection : undefined;
  const command: Command = next.stage === "implement" && changed
    ? {...next,route:changed[0],useRoutes:changed}
    : "route" in next ? {...next,route:model} : next;
  const upcoming = advance(command, w, false, renewal);
  const needsAgent = directOnly && requiresSubagents(upcoming);
  const available = requiredRoutes(upcoming).every(r => choices.includes(r));
  const label = changed ? "Approve plan with selected models" : approvePlan ? "Approve plan and models" : next.stage === "implement" ? (w.stage === "plan" ? "Approve plan and implement" : "Implement next step")
    : next.stage === "verify" ? "Verify changes" : deploying ? "Request deployment" : "Push task branch";
  return <div className="space-y-3 rounded-xl bg-form-soft p-3 text-sm">
    {!w.modelPlan && "route" in next && <Model title={next.stage === "implement" ? "Implementation model" : "Review model"}
      choices={choices} value={model} select={pick} />}
    {proposal && <details>
      <summary className="cursor-pointer">Change models for this plan</summary>
      <fieldset disabled={disabled} className="mt-2 grid min-w-0 gap-3">
        <p>These choices apply once. Your defaults and the planned steps stay the same.</p>
        {proposal.map((route,i) => <Model key={i} choices={eligible} value={selection?.[i] ?? route}
          title={w.steps[i] ? "Step " + (i+1) + " · " + w.steps[i].title : "Verification model"}
          select={value => selectRoutes((selection ?? proposal).map((current,j) => i === j ? value : current))} />)}
        {changed && <FormButton size="sm" onClick={() => selectRoutes(undefined)}>Restore proposed models</FormButton>}
      </fieldset>
    </details>}
    {changed && <ul aria-label="Model changes" aria-live="polite">
      {changed.map((r,i) => r !== proposal?.[i] && <li key={i}>
        {w.steps[i] ? "Step " + (i+1) : "Verification"} · {routeLabel(r)}
      </li>)}
    </ul>}
    {approvePlan && <p>Approve all listed steps, local commits and verification. Push and deployment each need separate approval.</p>}
    {!approvePlan && next.stage === "implement" && <p>Run tests and commit the approved step locally.</p>}
    {next.stage === "verify" && <p>Review the complete change with {routeLabel(model)} in this conversation.</p>}
    {renewal && <p>Review the same commit again. The earlier approval has expired.</p>}
    {proof && <HandoffSummary thread={thread} proof={proof} deploying={deploying} />}
    {next.stage === "push" && proof?.planned && !renewal && !directOnly && choices.length > 0 && !thread.publication &&
      thread.turns.length + 3 <= conversationLimit &&
      <SecondReview {...{w,choices,disabled,submit}}/>}
    {deploying && <label className="flex items-start gap-2"><input type="checkbox" checked={approved}
      onChange={e => approve(e.target.checked)} />
      <span className="min-w-0 [overflow-wrap:anywhere]">I approve one guarded production release request for <code>{next.head}</code>.</span>
    </label>}
    {needsAgent && <p role="status">{w.options.independent
      ? "This task requires a fresh reviewer. Check the T3 connection before continuing."
      : "This plan needs a subagent. Reconnect T3 or request a plan without subagents."}</p>}
    {!available && <p role="status">Check the Mac and model availability before continuing.</p>}
    <div className="flex flex-wrap gap-2">
      <FormButton variant="primary" size="sm" disabled={disabled || !available || needsAgent || deploying && !approved}
        onClick={() => submit(command)}>{label}</FormButton>
      {approvePlan && <FormButton size="sm" disabled={disabled} onClick={() => decline(next.head)}>Decline plan</FormButton>}
    </div>
  </div>;
}
