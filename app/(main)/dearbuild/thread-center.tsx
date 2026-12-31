"use client";
import {rootHeader,launchId} from "@/lib/build/thread-identity";
import {queueState} from "@/lib/build/thread-queue";
import {ProjectContext} from "./project-context";
import {outcomeView} from "@/lib/build/thread-product";
import type {ReactNode} from "react";
import type {WorkRow} from "./work-pipeline";
import {OwnerPanels} from "./owner-panels";
import {useCallback,useEffect,useRef,useState} from "react";
import {syncRequest,syncView,type SyncCommand,type SyncView,type InventoryItem} from "@/lib/build/thread-sync";
import {matchesCompletedRun,type TrackedThread} from "@/lib/build/tracked-threads";
import {useBuildRequests} from "./access-boundary";

type Props={
  savedOnly:boolean; edition?:"estio"|"substo"; tracked:TrackedThread[]; busy:boolean;
  tasks:WorkRow[]; toolbar:ReactNode; importThread:(value:string)=>Promise<boolean|undefined>; details:(t:TrackedThread,newer:boolean,settled:boolean,auto:boolean|null|undefined,actions:ReactNode,eligible:boolean,paused:boolean,inputNeeded:boolean)=>ReactNode;
  refresh:()=>void; resume:(id:string,summary:{title:string;app:"estio"|"substo";updated:string})=>void;
};
const button="rounded-full bg-form-soft px-3 py-2 text-sm font-medium disabled:opacity-50";
type Confirm={item:InventoryItem;revision:string;replacement?:string;threadRevision?:string};
function historyStatus(history:NonNullable<SyncView["backfill"]>) {
  if (!history.enabled && !history.scanned && !history.failed && !history.imported && !history.pending) return "";
  const states = [
    !history.enabled && "Paused",
    history.failed && `${history.failed} failed`,
    history.pending && `${history.pending} pending`,
  ].filter(Boolean);
  return " · " + (states.length ? states.join(" · ") : history.complete ? "First scan complete" : "Scanning");
}
export function ThreadCenter({savedOnly,edition,tracked,busy,tasks,toolbar,details,importThread,refresh,resume}:Props){
  const {denyAccess,isDenied}=useBuildRequests();
  const [data,setData]=useState<SyncView>();
  const [confirmation,setConfirmation]=useState<Confirm>();
  const [error,setError]=useState("");
  const [loading,setLoading]=useState(false);
  const controller=useRef<AbortController|null>(null);
  const onFresh=useRef(refresh);
  useEffect(()=>{onFresh.current=refresh;},[refresh]);
  const request=useCallback(async(command:SyncCommand)=>{
    if(controller.current || isDenied() || (savedOnly && command.kind!=="read")) return;
    const c=new AbortController();
    controller.current=c;
    setLoading(true);
    setError("");
    try{
      const response=await fetch("/api/build/owner-chat",{method:"POST",mode:"same-origin",cache:"no-store",
        redirect:"error",headers:{[rootHeader]:"v2","Content-Type":"application/json"},
        signal:AbortSignal.any([c.signal,AbortSignal.timeout(12000)]),
        body:JSON.stringify(syncRequest.parse({action:"threads",command}))});
      if(response.status===401 || response.status===403) {denyAccess();return;}
      if(!response.ok) throw Error();
      const result=syncView.parse(await response.json());
      if(c.signal.aborted || isDenied()) return;
      setData(result);
      if(!savedOnly && !result.pending && (command.kind==="read" || command.kind==="scan")) onFresh.current();
    }catch{
      if(!c.signal.aborted && !isDenied()) {
        setError("Could not verify the latest status. Refresh T3 before taking action.");
        setData(undefined);
      }
    }finally{
      if(controller.current===c) {controller.current=null;setLoading(false);}
    }
  },[denyAccess,isDenied,savedOnly]);
  useEffect(()=>{
    setConfirmation(undefined);
    void request({kind:savedOnly?"read":"scan"});
    return ()=>{controller.current?.abort();controller.current=null;};
  },[request,savedOnly]);
  useEffect(()=>{
    if(savedOnly || loading || confirmation) return;
    if(error){
      // A transient read failure must not stop sync until a manual reload.
      // Read only. Never replay a settlement or reopen instruction.
      const retry=setTimeout(()=>{if(document.visibilityState==="visible") void request({kind:"read"});},15000);
      const resume=()=>{if(document.visibilityState==="visible") void request({kind:"read"});};
      document.addEventListener("visibilitychange",resume);
      return ()=>{clearTimeout(retry);document.removeEventListener("visibilitychange",resume);};
    }
    if(!data) return;
    const check=()=>{if(document.visibilityState==="visible") void request({kind:data.pending?"read":"scan"});};
    const timer=setInterval(check,data.pending?3000:60000);
    document.addEventListener("visibilitychange",check);
    return ()=>{clearInterval(timer);document.removeEventListener("visibilitychange",check);};
  },[request,data,loading,confirmation,error,savedOnly]);

  const linked=data?.apps.filter(a=>!edition || a.app===edition)??[];
  const items=data?.items??[];

  const locked=!!(busy || loading || data?.pending);
  function canSettle(item:InventoryItem,row:TrackedThread){
    const s=row.snapshot;
    return !!s && !!data && !savedOnly && !item.settled && item.state==="finished" && !s.settled &&
      item.updated===s.updated && item.title===s.title && !row.requested && s.status==="completed" &&
      !(s.pending||s.waiting||s.background||s.pinned||s.snoozed) && data.result!=="unavailable";
  }
  function controls(item:InventoryItem,mode:"ask"|"task"|"uncertain"|"closed"|"external",app:string,row?:TrackedThread){
    if(!data || savedOnly) return;
    const selected=confirmation?.item.id===item.id && confirmation.item.source===item.source ? confirmation:undefined;
    const replacements=linked.filter(t=>t.app===app && t.published && t.id!==item.id);
    const needsProof=mode==="uncertain";
    if(needsProof && data.result==="unavailable") return;
    const independent=launchId.safeParse(item.id).success;
    const reason=!independent || item.settled ? "" :
      item.state==="protected"?"Unpin or unsnooze this thread in T3 Code first.":
      item.state!=="finished"?"Settlement requires a finished run with no pending work.":
      !row || !canSettle(item,row)?"Wait for the latest thread check and outcome processing before settlement.":"";
    const allow=(!independent || (!item.settled && !reason)) && item.state==="finished" && (item.settled || mode!=="task") && (!needsProof || !item.settled && !!replacements.length);
    return <>
      {mode!=="external" && <span className="text-sm text-form-muted">{item.settled?"Settled in T3":({
        finished:"Run finished",busy:"In progress",waiting:"Input needed",protected:"Protected in T3",failed:"Run failed"
      })[item.state]}</span>}
      {reason && <p>{reason}</p>}
      {needsProof && item.state==="finished" && !item.settled && !replacements.length &&
        <p>No published replacement is available in this edition. Do not resend the plan.</p>}
      {allow && !selected && <button className={mode==="external"?"min-h-10 rounded-full bg-form-accent px-4 py-2 font-medium text-white disabled:opacity-50":button} disabled={locked || !!confirmation}
        onClick={()=>setConfirmation({item,revision:data.revision,threadRevision:row?.revision})}>
        {item.settled?"Reopen in T3":needsProof?"Link published replacement":(mode==="closed"||independent)?"Settle in T3":"Close and settle"}
      </button>}
      {selected && <div role="group" aria-label="Confirm thread change" className="w-full space-y-2 rounded-xl bg-form-soft p-3 text-sm">
        {needsProof && <label className="block">Which published change completed this request?
          <select className="mt-1 block w-full min-w-0 rounded-lg bg-form-surface p-2" value={selected.replacement??""}
            onChange={e=>setConfirmation({...selected,replacement:e.target.value})}>
            <option value="">Select a published change</option>
            {replacements.map(t=><option key={t.id} value={t.published}>{t.published!.slice(0,9)} · {t.title}</option>)}
          </select>
        </label>}
        {independent && <p>Settle “{item.title}” in T3 Code? The Mac checks for unfinished work. This hides the thread from active lists. Search still finds it. This does not import history, approve or publish changes.</p>}
        <p>{item.settled?"Reopen the T3 conversation. A closed implementation stays closed. No prompt will be sent.":
          needsProof?"The original delivery stays unconfirmed. Close this plan permanently without sending it again. Keep the chat and branch.":
          "Keep the conversation and branch. T3 can retire an idle checkout after verified publication."}</p>
        <div className="flex flex-wrap gap-2">
          <button className={button} onClick={()=>setConfirmation(undefined)}>Cancel</button>
          <button className="rounded-full bg-form-accent px-3 py-2 text-white disabled:opacity-50"
            disabled={locked || !allow || (independent && selected.threadRevision!==row?.revision) || (needsProof && !selected.replacement)}
            onClick={()=>{
              setConfirmation(undefined);
              if(independent){
                if(allow && selected.threadRevision && row?.revision===selected.threadRevision)
                  void request({kind:"settle-launch",id:item.id,version:selected.item.version,revision:selected.revision,threadRevision:selected.threadRevision});
                return;
              }
              void request({kind:item.settled?"reopen":"settle",id:item.id,version:selected.item.version,
                revision:selected.revision,...(selected.replacement?{replacement:selected.replacement}:{})});
            }}>{item.settled?"Confirm reopen":"Confirm settlement"}</button>
        </div>
      </div>}
    </>;
  }
  const savedNotice=<div className="flex flex-wrap items-center gap-2 text-sm">
    <span role="status">{error?"Could not load all saved T3 status.":"Showing saved T3 status. Live updates are unavailable."}</span>
    <button className="underline" disabled={loading || busy} onClick={()=>{refresh();void request({kind:"read"});}}>Check connection</button>
    <span className="text-xs text-form-muted">Check the connection to refresh saved results.</span>
  </div>;
  const rows=new Map(tasks.map(row=>[row.id,row]));
  const review=tasks.find(t=>t.exitDeliveryReview);
  const reviewStatus=review && (savedOnly ? savedNotice : error ? <span role="alert">{error}</span> :
    !data ? <span role="status">Loading delivery status…</span> :
    data.pending ? <span role="status">Checking T3…</span> :
    data.result==="review" ? <span role="alert">T3 did not confirm the change. Check the thread before trying again.</span> :
    !items.some(i=>i.source==="app" && i.id===review.id) || data.result==="unavailable" ?
      <span role="status">No confirmed T3 status. Keep this plan open and check again later.</span> : null);
  if(review) rows.set(review.id,{...review,content:<>{review.content}{reviewStatus}</>});
  for(const a of linked){
    const item=items.find(t=>t.source==="app" && t.id===a.id);
    const task=rows.get(a.id);
    if(!item) continue;
    const at=task && Date.parse(task.at)>Date.parse(item.updated)?task.at:item.updated;
    const closed=a.kind==="closed" || !!a.published || (a.kind==="ask"&&item?.settled);
    const status=a.replacement?"Replaced by "+a.replacement.slice(0,9):task?.status??(a.published?"Published":
      closed?"Closed":a.kind==="uncertain"?"Delivery uncertain · Do not resend":a.kind==="ask"?"Ask only":"Coding task");
    rows.set(a.id,{id:a.id,title:a.title,at,detail:task?.detail || a.kind==="ask",settled:item.settled,source:"DearBuild",status,exitDeliveryReview:task?.exitDeliveryReview,
      taskApp:task?.taskApp ?? (a.kind==="ask" ? undefined : a.app),
      lane:task?.lane??(closed?"results":a.kind==="uncertain"||item?.state==="waiting"?"attention":"progress"),
      content:<div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-form-muted">{a.app==="estio"?"Estio":"Substo"} · {a.id.slice(0,8)}</span>
        {task?.content??<button className={button} disabled={!!confirmation} onClick={()=>resume(a.id,{app:a.app,title:a.title,updated:at})}>
          {closed || a.kind==="uncertain" || item?.settled?"View chat":"Resume"}</button>}
        {/* A finished T3 run can belong to a previous step of an active task. */}
        {task && a.kind==="task" && !item.settled && item.state==="finished" ? null : controls(item,a.kind,a.app)}
      </div>});
  }
  let settledCount=0,withOutcomes=0;
  for(const row of tracked){
    if(edition && row.app!=="project" && row.app!==edition) continue;
    const listed=items.find(t=>t.source==="external" && t.id===row.threadId);
    const s=row.snapshot;
    const item=listed && (!s || Date.parse(listed.updated)>=Date.parse(s.updated))?listed:undefined;
    const settled=item?.settled??s?.settled;
    // A snapshot's waiting flag also locks active runs and child work.
    // Inventory distinguishes those from an actual request for input.
    const waiting=item?item.state==="waiting":s?.status==="waiting" && !!s.pending;
    const finished=item?item.state==="finished":s?.status==="completed";
    const failed=item?.state==="failed"||row.outcome==="blocked";
    const done=settled||row.outcome==="done";
    const review=waiting||row.outcome==="review"||finished;
    const newer=!!(item&&s&&Date.parse(item.updated)>Date.parse(s.updated));
    const k=row.knowledge;
    const ready=!row.progress && !newer && !row.requested && !row.analysis && matchesCompletedRun(s,k);
    const available=k?.outcomes?.filter(o=>outcomeView(row,o,edition)==="here").length??0;
    const settledKnowledge=!settled?undefined:row.analysis==="failed"?"failed":!ready?"waiting":
      available?"outcomes":k?.outcomes?.length?"outside":"summary";
    if(settledKnowledge) settledCount++;
    if(settledKnowledge==="outcomes") withOutcomes++;
    const findings=available ? available+(available===1?" outcome":" outcomes") : k?.outcomes?.length?"Outside edition":
      k?.decisions.length ? k.decisions.length+(k.decisions.length===1?" decision":" decisions") : "Summary only";
    const queue=queueState(row,data,newer);
    const summary=queue==="incomplete"?"More messages to analyze":queue==="processing"?"Analyzing":queue==="paused"?"Analysis paused":queue==="failed"?"Check analysis":
      ready?findings+(k?.partial?" · Partial evidence":""):finished?(launchId.safeParse(row.threadId).success && !(data?.launchAnalysis??!!k)?"Analyze outcomes":"Outcomes pending"):undefined;
    rows.set("t3:"+row.threadId,{id:row.threadId,source:"T3 Code",title:newer?item!.title:s?.title??item?.title??row.threadId,
      at:item?.updated??s?.updated??row.requested??row.checked??new Date(0).toISOString(),
      lane:waiting?"attention":done?"results":failed?"blockers":review?"attention":"progress",
      status:waiting?"Input needed":settled?"Settled":queue==="active"?"Working":failed?"Blocked":
        queue==="processing" || queue==="waiting"?"Processing":queue==="incomplete"||queue==="failed"?"Needs attention":done?"Done":review?"Review result":
        item?.state==="protected"?"Protected":s?"In progress":"Checking T3",
      detail:true,summary,settled,settledKnowledge,queue,
      report:ready ? k?.outcomes?.find(o=>outcomeView(row,o,edition)==="here")?.summary : undefined,
      search:[row.note,k?.intent.text,...(k?.decisions.flatMap(d=>[d.text,d.reason])??[]),
        ...(k?.outcomes?.flatMap(o=>[o.area,o.feature,o.topic,o.summary,...o.pages])??[])].join(" "),
      content:details(row,newer,!!settled,data?.launchAnalysis,
        savedOnly ? savedNotice : <div className="flex flex-wrap items-center gap-2">
          {item&&s&&controls(item,"external",row.app,row)}
          {s&&!item&&!settled&&data&&!data.pending&&launchId.safeParse(row.threadId).success &&
            <p>Refresh T3 to check whether you can settle this thread.</p>}
          {error&&<span role="alert">{error}</span>}
          <button disabled={locked||!!confirmation} className="min-h-10 text-form-accent underline" onClick={()=>{refresh();void request({kind:"scan"});}}>Refresh T3</button>
          <span role="status">{data?.pending?"Checking T3…":data?.result==="verified"?"T3 confirmed the change.":
            data?.result==="review"?"Change unconfirmed. Check T3 before trying again.":""}</span>
        </div>,!!item && canSettle(item,row) && !data?.pending,!!row.historical && !data?.backfill?.enabled,waiting)});
  }
  return <OwnerPanels view="work" app={edition} pipeline={{rows:[...rows.values()],t3:savedOnly?undefined:{
    importThread,busy,refresh:()=>{
      // Reload saved outcomes even if the Mac is already scanning.
      refresh();
      void request({kind:data?.pending?"read":"scan"});
    },locked:busy||loading||!!confirmation
  },leave:()=>setConfirmation(undefined),toolbar:<>
    {toolbar}
    {savedOnly ? <>{savedNotice}<ProjectContext savedOnly/></> : <>
    {error && <span role="alert">{error}</span>}
    <span role="status">{data?.pending?"Checking T3…":data?.result==="verified"?"T3 confirmed the change.":
      data?.result==="review"?"Change unconfirmed. Check T3 before trying again.":
      data?.result==="unavailable"?"The Mac did not confirm the status. Refresh T3.":data?.checked?"Synced "+new Date(data.checked).toLocaleTimeString():""}</span>
    {data && data.launchAnalysis!==undefined && <details className="min-w-0 text-sm">
      <summary className="cursor-pointer underline">Agent thread outcomes · {data.launchAnalysis?"Automatic":data.launchAnalysis===false?"Paused":"Per thread"}</summary>
      <div className="my-2 max-w-lg space-y-2 rounded-xl border border-form-line p-3">
        <p>Include all independent agent threads in this project. The Mac sends selected messages from completed runs to Sol using your subscription. Redaction is partial.</p>
        <p>Settled history has a separate control. Pausing stops new automatic analyses after current work finishes. Private message imports stay separate.</p>
        <button type="button" className={button} disabled={loading||!!confirmation}
          onClick={()=>void request({kind:"launch-analysis",enabled:!data.launchAnalysis,revision:data.revision})}>
          {data.launchAnalysis?"Pause automatic outcomes":"Enable automatic outcomes"}
        </button>
      </div>
    </details>}
    <ProjectContext/>
    {data?.backfill && <details className="min-w-0 text-sm">
      <summary className="cursor-pointer underline">Settled thread history{historyStatus(data.backfill)}</summary>
      <div className="my-2 max-w-lg space-y-2 rounded-xl border border-form-line p-3">
        <div role="status" className="space-y-1">
          <p>First scan · {data.backfill.scanned} project {data.backfill.scanned===1 ? "entry" : "entries"} checked</p>
          <p>History · {data.backfill.imported} linked {data.backfill.imported===1 ? "thread" : "threads"}</p>
          <p>Updates · {data.backfill.pending} pending · {data.backfill.failed} failed</p>
        </div>
        {settledCount>0 && <div className="space-y-1 border-t border-form-line pt-2">
          <p className="font-medium">Feature outcomes in {withOutcomes} of {settledCount} settled T3 {settledCount===1?"thread":"threads"}</p>
          <p>Counts include threads linked before the scan. Only outcomes that match the thread and edition count. Use the source filter to see each group.</p>
        </div>}
        <p>DearBuild links eligible settled project conversations started by you or an agent. It skips pinned threads, subagents and tasks already in DearBuild.</p>
        {data.backfill.complete && data.backfill.enabled && <p>The Mac keeps checking for changes. The first scan count stays fixed.</p>}
        <p>Agent thread outcomes follow your project setting. The Mac sends selected messages to Sol through your ChatGPT subscription. Redaction is partial. This uses model allowance.</p>
        <p>Threads stay settled. Pausing stops new historical jobs after current work finishes.</p>
        <button type="button" className={button} disabled={loading||!!confirmation||(!data.backfill.enabled&&locked)}
          onClick={()=>void request({kind:"backfill",enabled:!data.backfill!.enabled,revision:data.revision})}>
          {data.backfill.enabled?"Pause history analysis":data.backfill.scanned?"Resume history analysis":"Analyze settled threads"}
        </button>
      </div>
    </details>}
    </>}
  </>}}/>;
}
