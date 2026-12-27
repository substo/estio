"use client";

import {createContext, useContext, useEffect, useState} from "react";
import type {ChatRequest, ChatSnapshot} from "@/lib/build/owner-chat-api";
import {completedPush, labels, missingChildEvidence, routeLabel, type Workflow} from "@/lib/build/chat-task";
import {TaskReport} from "./owner-chat-tasks";

type Thread = NonNullable<ChatSnapshot["thread"]>;
type ReadTask = (input: Extract<ChatRequest,{action:"read"}>, signal: AbortSignal) => Promise<ChatSnapshot>;
export const WorkTaskReader = createContext<ReadTask | null>(null);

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

// Mount only for the open task. Never advance a workflow or replace an unsent chat draft.
export function WorkTask({id, app}: {id:string; app:"estio"|"substo"}) {
  const read = useContext(WorkTaskReader);
  const [detail, setDetail] = useState<Thread | null>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!read) return;
    const controller = new AbortController();
    const {signal} = controller;
    void read({action:"read", threadId:id},signal).then(({thread,threads})=>{
      if (signal.aborted) return;
      const summary=threads.find(t=>t.id===id);
      setDetail(thread?.id===id && summary?.app===app && thread.turns.some(t=>t.workflow)
        ? thread : null);
    },()=>{ if (!signal.aborted) setDetail(null); });
    return ()=>controller.abort();
  },[read,id,app,attempt]);
  if (!read) return null;
  const steps = detail?.turns.flatMap(t=>t.workflow ? [{turn:t,w:t.workflow}] : []) ?? [];
  const last = steps[steps.length-1]?.w;
  const mode = last?.options.mode==="auto" ? "Autonomous"
    : steps[0]?.w.options.mode==="auto" ? "Owner review · Started in Autonomous" : "Review plan";
  // Keep the same button mounted while hiding all stale detail during a read.
  const header = <div className="flex flex-wrap justify-between gap-2 text-form-muted">
    {detail ? <span>{app==="estio"?"Estio":"Substo"} · {mode}</span>
      : detail===undefined ? <p role="status">Loading task history…</p> : <p role="alert">Couldn’t load task history.</p>}
    {(detail!==undefined || attempt>0) && <button className="text-form-accent underline" type="button"
      aria-disabled={detail===undefined} onClick={()=>{
        if(detail!==undefined){setDetail(undefined);retry(n=>n+1);}
      }}>Refresh task history</button>}
  </div>;
  if (!detail) return <section>{header}</section>;

  const {turns,publication} = detail;
  const implementation = steps.findLast(s=>s.w.stage==="implement" && s.turn.status==="answered" && s.w.result?.ok);
  const pushed = completedPush(turns);
  const checks = steps.filter(s=>s.w.stage==="verify");
  // A later plan or edit invalidates the previous verification summary.
  const latest = steps.findLast(s=>s.w.stage!=="push" && s.w.stage!=="ship");
  const currentCheck = latest?.w.stage==="verify" && latest.w.head && latest.w.head===last.head;
  return <section aria-label="Task history" className="space-y-3">
    {header}
    <div className="space-y-2 rounded-xl bg-form-soft p-3">
      <h3 className="font-semibold">{implementation ? "Last reported change" : "Original request"}</h3>
      <p className="whitespace-pre-wrap">{implementation?.w.result?.what ?? turns[0].question}</p>
      {publication ? <p>Published in <code>{publication.revision.slice(0,12)}</code> · {publication.included==="yes"
        ? "In the current release" : publication.included==="no" ? "Outside the current release" : "Current release unconfirmed"}</p>
        : pushed ? <p>Pushed <code>{pushed.head.slice(0,12)}</code> · Publication unconfirmed</p>
        : last.stage==="ship" && <p>Publication unconfirmed</p>}
      {implementation && <details><summary className="cursor-pointer">Original request</summary>
        <p className="whitespace-pre-wrap">{turns[0].question}</p></details>}
    </div>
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
