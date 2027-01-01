"use client";

import {createContext, useContext, useEffect, useRef, useState, type ReactNode} from "react";
import type {ChatSnapshot} from "@/lib/build/owner-chat-api";
import {completedPush, labels, missingChildEvidence, routeLabel, type Workflow} from "@/lib/build/chat-task";
import {followUpSource, workLink} from "@/lib/build/thread-identity";
import type {ChatSummary, useOwnerChatSession} from "./owner-chat-session";
import {DeploymentContext,labels as releaseLabels} from "./deployments";
import {TaskReport} from "./owner-chat-tasks";

type Thread = NonNullable<ChatSnapshot["thread"]>;
type Session = Pick<ReturnType<typeof useOwnerChatSession>,"read"|"threads"|"busy"|"interrupted"|"snapshot">;
export const WorkTaskReader = createContext<{
  session: Session;
  selected?: string;
  select: (id?:string)=>void;
  controls: (task:ChatSummary)=>ReactNode;
} | null>(null);
export const WorkSources = createContext<ReadonlyMap<string, {app:Edition|"project";title:string}>>(new Map());
type Edition = "estio"|"substo";
type WorkTaskTarget = {id:string;app:Edition};

function outcome(turn: Thread["turns"][number], w: Workflow) {
  if (w.cancelled) return "Cancelled";
  if (turn.status === "uncertain") return "Delivery unconfirmed";
  if (turn.status === "blocked") return "Blocked";
  if (turn.status === "queued") return "Queued";
  if (turn.status === "sending") return w.inquiry ? "Waiting for input" : "In progress";
  if (w.declined && w.stage==="plan") return "Declined";
  if (missingChildEvidence(w)) return "Subagent unconfirmed";
  if (w.result?.question) return "Question";
  if (!w.result) return "No report";
  if (!w.result.ok) return "Failed";
  return {plan:"Proposed", implement:"Reported complete", verify:"Passed", push:"Pushed", ship:"Requested"}[w.stage];
}

type TaskStatus = ChatSnapshot["threads"][number]["task"];

export function taskOverview(turns: Thread["turns"], task?: TaskStatus) {
  const turn = turns.at(-1);
  const w = turn?.workflow;
  if (!turn || !w) return;
  // Approvals, checks and release commands also create non-automatic turns.
  const conversation = turns.filter((t,i)=>i===0 || !t.workflow ||
    (t.workflow.stage==="plan" && !t.workflow.automatic));
  const result = w.cancelled || w.interrupt==="stopped" ? (w.cancelled ? "Cancelled" : "Stopped by you")
    : turn.status==="uncertain" ? "T3 did not confirm delivery. Do not resend this request."
    : turn.status==="blocked" ? "This step stopped before delivery."
    : turn.status==="answered" && w.result ? w.result.question ??
      (w.result.ok ? outcome(turn,w)+" · "+w.result.what : "This step failed. "+w.result.what+"\n"+w.result.why)
    : outcome(turn,w);
  const next = task?.state==="done" ? task.label
    : turn.status==="uncertain" ? "Check delivery before taking further action."
    : task?.label ?? "Refresh task history to check the latest status.";
  return {conversation, result, next, stage:labels[w.stage]};
}

// Mount only for the open task. Never advance a workflow or replace an unsent chat draft.
export function WorkTask({id, app}: WorkTaskTarget) {
  const context = useContext(WorkTaskReader);
  const sources = useContext(WorkSources);
  const deployments = useContext(DeploymentContext);
  const session = context?.session;
  const select = context?.select;
  const task = session?.threads[id];
  const summary = task?.summary;
  // WorkPipeline can remount on a new timestamp. Reuse the receipt that
  // caused that update, but always read again after leaving and returning.
  const [loaded,setLoaded] = useState<boolean | undefined>(()=>
    context?.selected===id && session?.snapshot?.thread?.id===id ? true : undefined);
  const request = useRef<AbortController | null>(null);
  useEffect(()=>{
    select?.(id);
    return ()=>{ request.current?.abort(); request.current=null; select?.(undefined); };
  },[select,id,app]);
  useEffect(()=>{
    if (!session || session.busy || loaded!==undefined || request.current) return;
    const controller = new AbortController();
    request.current=controller;
    void session.read(id,chat=>{
      if (!controller.signal.aborted) setLoaded(!!chat);
    },{app,signal:controller.signal}).finally(()=>{
      if (request.current===controller) request.current=null;
    });
  },[session,loaded,id,app]);
  if (!context || !session) return null;
  const detail = loaded===undefined ? undefined :
    loaded && summary?.app===app && summary.task && task?.turns.at(-1)?.workflow && session.interrupted!==id ? task : null;
  const steps = detail?.turns.flatMap(t=>t.workflow ? [{turn:t,w:t.workflow}] : []) ?? [];
  const last = steps[steps.length-1]?.w;
  const mode = last?.options.mode==="auto" ? "Autonomous"
    : steps[0]?.w.options.mode==="auto" ? "Owner review · Started in Autonomous" : "Review plan";
  // Keep the same button mounted while hiding all stale detail during a read.
  const header = <div className="flex flex-wrap justify-between gap-2 text-form-muted">
    {detail ? <span>{app==="estio"?"Estio":"Substo"} · {mode}</span>
      : detail===undefined ? <p role="status">Loading task history…</p> : <p role="alert">Couldn’t load task history.</p>}
    <button className="text-form-accent underline" type="button"
      aria-disabled={detail===undefined || !!session.busy} onClick={()=>{
        if(detail!==undefined && !session.busy) setLoaded(undefined);
      }}>Refresh task history</button>
  </div>;
  if (!detail || !summary) return <section>{header}</section>;

  const {turns,publication} = detail;
  const overview = taskOverview(turns,summary.task);
  if (!overview) return <section>{header}</section>;
  const sourceId = followUpSource(turns[0]);
  const source = sourceId ? sources.get(sourceId) : undefined;
  const followUps = overview.conversation.length-1;
  const implementation = steps.findLast(s=>s.w.stage==="implement" && s.turn.status==="answered" && s.w.result?.ok);
  const pushed = completedPush(turns);
  // An abbreviated match is a display hint only. The server verifies the complete revision.
  const matches = last.stage==="ship" ? deployments?.rows.filter(row=>last.head?.startsWith(row.sha)) : undefined;
  const release = matches?.length===1 ? matches[0] : undefined;
  const checks = steps.filter(s=>s.w.stage==="verify");
  // A later plan or edit invalidates the previous verification summary.
  const latest = steps.findLast(s=>s.w.stage!=="push" && s.w.stage!=="ship");
  const currentCheck = latest?.w.stage==="verify" && latest.w.head && latest.w.head===last.head;
  return <section aria-label="Task history" className="space-y-3">
    {header}
    {sourceId && source && (source.app==="project" || source.app===app) && <p>
      Source T3 thread · <a className="text-form-accent underline" href={workLink(sourceId)}>{source.title}</a>
    </p>}
    <div className="space-y-2 rounded-xl bg-form-soft p-3">
      <h3 className="font-semibold">Goal</h3>
      <p className="whitespace-pre-wrap">{turns[0].question}</p>
      <p>Stage · {overview.stage} · {followUps} {followUps===1?"follow-up":"follow-ups"}</p>
      <h3 className="font-semibold">Current result</h3>
      <p className="whitespace-pre-wrap">{overview.result}</p>
      {implementation && implementation.w!==last && <details>
        <summary className="cursor-pointer">Last reported change</summary>
        <p className="whitespace-pre-wrap">{implementation.w.result?.what}</p>
      </details>}
      <p><strong>Next step</strong> · {overview.next}</p>
      {release && deployments && <p>Matching revision · Release #{release.id} · {releaseLabels[release.state]}
        {Math.abs(Date.now()-deployments.observed)>60000 && " · Last known status"}</p>}
      {publication ? <p>Published in <code>{publication.revision.slice(0,12)}</code> · {publication.included==="yes"
        ? "In the current release" : publication.included==="no" ? "Outside the current release" : "Current release unconfirmed"}</p>
        : pushed ? <p>Pushed <code>{pushed.head.slice(0,12)}</code> · Publication unconfirmed</p>
        : last.stage==="ship" && <p>Publication unconfirmed</p>}
    </div>
    {context.controls(summary)}
    <details>
      <summary className="cursor-pointer font-semibold">Conversation</summary>
      <ol className="divide-y divide-form-line">
        {overview.conversation.map(turn=><li key={turn.id} className="space-y-2 py-2 whitespace-pre-wrap">
          <p><strong>You</strong> · {turn.question}</p>
          {turn.answer && <p><strong>DearBuild</strong> · {turn.answer}</p>}
        </li>)}
      </ol>
    </details>
    <h3 className="font-semibold">Task history · {steps.length} {steps.length===1?"step":"steps"}</h3>
    {checks.length>1 && <p className="text-form-muted">{checks.length} verification attempts
      {currentCheck && " · Latest "+outcome(latest.turn,latest.w).toLowerCase()}</p>}
    <ol className="divide-y divide-form-line">
      {steps.map(({turn,w})=><li key={turn.id} className="py-2">
        <details>
          <summary className="cursor-pointer">
            <span className="font-medium">{labels[w.stage]} · {outcome(turn,w)}</span>
            <span className="block text-xs text-form-muted">Requested {routeLabel(w.route)}{w.automatic?" · Automatic":""}
              {w.head && <> · <code>{w.head.slice(0,12)}</code></>}</span>
          </summary>
          <div className="mt-2 space-y-2">
            <time className="text-xs text-form-muted" dateTime={turn.created}>{new Date(turn.created).toLocaleString()}</time>
            {w.result && <TaskReport w={w} outdated={w!==last} change={turn.change} retryFullRequest={turn.retryFullRequest}/>}
          </div>
        </details>
      </li>)}
    </ol>
  </section>;
}
