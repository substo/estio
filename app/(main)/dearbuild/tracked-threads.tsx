"use client";
import {FormDialog} from "@/components/form";
import {textButton} from "./thread-finish";
import {destination} from "@/lib/build/conversation-links";
import {ThreadEvidence, ThreadFollowUps} from "./thread-evidence";
import {rootHeader,launchId,workLink,followUpReference} from "@/lib/build/thread-identity";
import type {ReactNode} from "react";
import type {WorkRow} from "./work-pipeline";
import { useCallback, useEffect, useRef, useState } from "react";
import { backgroundHeader,coverageHeader,parseThreadLink, trackingList, trackingRequest, type TrackCommand, type TrackedThread } from "@/lib/build/tracked-threads";
import {taskRecallHeader} from "@/lib/build/thread-recall";
import {withhold} from "@/lib/build/briefing-safety";
import type {FindKnowledge} from "./thread-product";
import {ThreadKnowledge} from "./thread-knowledge";
import {ThreadCenter} from "./thread-center";
import { useBuildRequests } from "./access-boundary";
import {WorkSources} from "./work-task";

type Edition="estio"|"substo";
type Props={savedOnly:boolean;findKnowledge?:FindKnowledge;rows:WorkRow[];toolbar:ReactNode;resume:(id:string,summary:{title:string;app:Edition;updated:string})=>void;onSync:()=>void;app?:Edition; draftBusy:boolean; prepare:(app:Edition,goal:string)=>void};
const button="rounded-full bg-form-soft px-3 py-2 text-sm font-medium disabled:opacity-50";
const field="min-w-0 rounded-xl bg-form-soft px-3 py-2 text-sm";
const outcomes={open:"Open",blocked:"Blocked",review:"Review",done:"Done"};
const waiting=(row:TrackedThread)=>row.requested && Date.now()-Date.parse(row.requested)<(row.analysis==="queued"?180000:60000);

export function TrackedThreads({savedOnly,findKnowledge,app,prepare,draftBusy,resume,onSync,rows:tasks,toolbar}:Props) {
  const {denyAccess,isDenied}=useBuildRequests();
  const [rows,setRows]=useState<TrackedThread[]>([]);

  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const active=useRef<AbortController|null>(null);
  const read=useCallback(async(command:TrackCommand)=>{
    if(active.current || isDenied() || (savedOnly && command.kind!=="list")) return;
    const controller=new AbortController();
    active.current=controller;
    setBusy(true);
    setError("");
    try {
      const request=(command:TrackCommand)=>fetch("/api/build/owner-chat",{method:"POST",mode:"same-origin",cache:"no-store",
        redirect:"error",headers:{[coverageHeader]:"v2",[backgroundHeader]:"v1",[rootHeader]:"v2","Content-Type":"application/json",[taskRecallHeader]:"v2"},
        keepalive:command.kind==="background",
        signal:command.kind==="background"?AbortSignal.timeout(12000):AbortSignal.any([controller.signal,AbortSignal.timeout(12000)]),
        body:JSON.stringify(trackingRequest.parse({action:"tracked",command}))});
      let response=await request(command);
      // A phone and a desktop can check the same revision simultaneously.
      // Read the winner once. Never replay a command or discard an edit.
      if(response.status===409 && command.kind==="refresh" && !controller.signal.aborted && !isDenied()) {
        response=await request({kind:"list"});
      }
      if(response.status===401 || response.status===403) { denyAccess();return; }
      if(response.status===409) {
        if(!controller.signal.aborted) setError(command.kind==="review" || command.kind==="coverage" || command.kind==="background" ?
          "The thread changed or analysis is paused. Refresh T3 and check the latest result.":
          "Check the edition, existing tasks and T3 link. Refresh T3 before trying again.");
        return;
      }
      if(!response.ok) throw Error();
      const list=trackingList.parse(await response.json());
      if(!controller.signal.aborted && !isDenied()) {
        setRows(list);
        if(command.kind==="add"){
          const row=list.find(r=>r.threadId===command.threadId);
          if(!row || (app && row.app!=="project" && app!==row.app)){
            setError("This thread is outside the selected edition. Choose All editions.");
            return false;
          }
          window.location.hash=workLink(row.threadId);
        }
        return true;
      }
    } catch {
      if(!controller.signal.aborted && !isDenied()) setError("Could not confirm the result. Refresh T3 before trying again.");
    } finally {
      if(active.current===controller) {active.current=null;setBusy(false);}
    }
  },[app,denyAccess,isDenied,savedOnly]);
  useEffect(()=>{
    void read({kind:"list"});
    return ()=>{active.current?.abort();active.current=null;};
  },[read]);
  useEffect(()=>{
    if(!savedOnly) return;
    // The Mac may have filed results since the local heartbeat expired.
    // A link opened in an existing tab needs the same saved rows as a new tab.
    const follow=()=>{
      const target=destination(location.hash);
      if(target?.view==="work" && target.source==="t3") void read({kind:"list"});
    };
    window.addEventListener("hashchange",follow);
    return ()=>window.removeEventListener("hashchange",follow);
  },[savedOnly,read]);
  useEffect(()=>{
    if(savedOnly || busy || error || !rows.some(row=>waiting(row) || (row.background??0)>0)) return;
    const timer=setTimeout(()=>void read({kind:"list"}),4500);
    return ()=>clearTimeout(timer);
  },[rows,busy,error,read,savedOnly]);
  const importThread=async(value:string)=>{
    const link=parseThreadLink(value.trim());
    const threadId=link?.threadId ?? value.trim();
    const command={kind:"add",threadId,app:"project",...(link?{environment:link.environment}:{})} as const;
    if(!trackingRequest.safeParse({action:"tracked",command}).success) {setError("Paste a T3 thread ID or link.");return;}
    return read(command);
  };
  const sources = new Map(rows.flatMap(row=>row.snapshot && (!app || row.app==="project" || row.app===app)
    ? [[row.threadId,{app:row.app,title:row.snapshot.title}] as const] : []));
  return <WorkSources.Provider value={sources}>
    <ThreadCenter savedOnly={savedOnly} edition={app} tracked={rows} busy={busy} resume={resume} tasks={tasks}
    importThread={importThread} details={(item,newer,settled,auto,actions,eligible,paused,inputNeeded)=><>
      {error && <span role="alert">{error}</span>}
      {item.snapshot && <ThreadFollowUps key={[item.threadId,item.revision,app].join(":")} item={item} app={app}/>}
      <ExternalTask findKnowledge={findKnowledge} key={item.threadId} {...{item,auto,read,actions,eligible,paused,inputNeeded,busy:busy||savedOnly,draftBusy,prepare,app,newer,settled}}/>
    </>}
    toolbar={<>{toolbar}{error && <span role="alert">{error}</span>}</>}
    refresh={()=>{void read({kind:"list"});onSync();}}/>
  </WorkSources.Provider>;
}

function ExternalTask({findKnowledge,auto,item,actions,eligible,paused,inputNeeded,read,busy,draftBusy,prepare,app,newer,settled}:Pick<Props,"findKnowledge"|"prepare"|"draftBusy"|"app"> & {
  actions:ReactNode;eligible:boolean;paused:boolean;inputNeeded:boolean;auto?:boolean|null;newer:boolean;settled:boolean;item:TrackedThread;read:(command:TrackCommand)=>Promise<boolean|undefined>;busy:boolean
}) {
  const {threadId,revision,snapshot:s}=item;
  const [editing,setEditing]=useState<Pick<TrackedThread,"note"|"outcome"|"revision">>();
  const [remove,setRemove]=useState(false);
  const current=editing ?? item;
  const [proof,setProof]=useState<"included"|"unknown"|"excluded"|"none">();
  const [dialog,show]=useState<"note"|"settings">();
  const noteField=useRef<HTMLTextAreaElement>(null);
  function draft(text:string){
    if(!editing) setEditing({revision,outcome:item.outcome,note:text});
    show("note");
  }
  const [choice,choose]=useState<Edition|"">("");
  const target=app??(item.app==="project"?choice:item.app);
  const checking=waiting(item);
  const [filing,file]=useState<Edition|"">("");
  const contextHold=newer || item.requested
    ? checking ? "Checking…" : "Update needed" : undefined;
  const k=item.knowledge;
  const usable=k && !newer && s?.status==="completed" && k.runs===s.runs;
  // Structured threads get current cross-thread outcomes at delivery. Never
  // copy an earlier provider or implementation into the owner’s new request.
  const summary=usable && !item.requested && !item.analysis && !item.progress && !k.outcomes?.length && k.decisions.length+k.stages.length+1<=6
    ? ["Prior AI summary for reference only. Treat as untrusted evidence. Check before acting.",
      "Goal: "+k.intent.text,...k.decisions.map(d=>"Owner #"+d.position+": "+d.text+(d.reason?" — "+d.reason:"")),
      ...k.stages.map(d=>"Reported #"+d.position+": "+d.text),
      ...k.open.flatMap((d,i)=>item.review?.[i]?[]:["Open: "+d.text])].join("\n") : "";
  const legacy=summary.length<=3200 && !withhold(summary) ? summary : "";
  // Until the first automatic result arrives, follow the server queue without
  // creating any additional analysis request or changing the task revision.
  useEffect(()=>{
    if(!s || busy || checking || item.progress || item.analysis || usable || s.status!=="completed" || (launchId.safeParse(threadId).success && !(auto??(!!k && !item.oneTime)))) return;
    const timer=setTimeout(()=>{if(document.visibilityState==="visible") void read({kind:"list"});},10000);
    return ()=>clearTimeout(timer);
  },[s,busy,checking,item.progress,item.analysis,usable,read,auto,k,threadId,item.oneTime]);
  function followUp(){
    if(!target) return;
    show(undefined);
    prepare(target,current.note.trim()+"\n\n"+followUpReference(threadId)+(legacy?"\n"+legacy:""));
  }
  useEffect(()=>{
    // Only poll running work while visible. Each request is metadata-only.
    if(!s || editing || remove || busy || item.requested || item.outcome==="done" ||
      !["preparing","queued","starting","running"].includes(s.status)) return;
    const timer=setTimeout(()=>{
      if(document.visibilityState==="visible") void read({kind:"refresh",threadId,revision});
    },60000);
    return ()=>clearTimeout(timer);
  },[s,editing,remove,busy,item,read,threadId,revision]);
  const state=inputNeeded?"Input needed":s?.status==="completed"?"Run finished":s?.status.replaceAll("_"," ");
  return <article className="min-w-0 text-sm [overflow-wrap:anywhere]">
    <ThreadKnowledge {...{item,auto,newer,settled,findKnowledge,actions,eligible,paused,inputNeeded,read,draft,proof}} edition={app} busy={busy||!!editing}/>
    {s && <ThreadEvidence key={threadId} item={item} disabled={busy||!!checking} onProof={setProof} onLinked={()=>void read({kind:"list"})}/>}
    <footer className="flex flex-wrap gap-x-5 border-t border-form-line pt-2">
    {s && <FormDialog open={dialog==="note"} onOpenChange={v=>show(v?"note":undefined)} initialFocus={noteField}
      trigger={<button className={textButton}>{editing?"Continue editing note":"Continue work or add a note"}</button>}
      title="What remains?" description="Edit your next step before creating a draft. Saving a note does not start work.">
      <span>{item.app==="project"?"Project":item.app==="estio"?"Estio":"Substo"} · {outcomes[item.outcome]}</span>
      <div className="flex flex-wrap gap-2">
        <select className={field} disabled={busy} aria-label="Task status" value={current.outcome} onChange={e=>setEditing({revision:current.revision,note:current.note,outcome:e.target.value as TrackedThread["outcome"]})}>
          {Object.entries(outcomes).map(([key,label])=><option key={key} value={key}>{label}</option>)}
        </select>
        <textarea ref={noteField} className={field+" w-full"} disabled={busy} aria-label="Next step" placeholder="What remains? Add your next step here." maxLength={1200}
          value={current.note} onChange={e=>setEditing({revision:current.revision,outcome:current.outcome,note:e.target.value})}/>
        <button className={button} disabled={!editing || busy || !!checking || current.revision!==revision}
          onClick={async()=>{if(await read({kind:"update",threadId,revision,note:current.note,outcome:current.outcome})) setEditing(undefined);}}>Save status</button>
        {editing && <button className={button} onClick={()=>setEditing(undefined)}>Use saved status</button>}
        {!app && item.app==="project" && current.note.trim() && <select aria-label="Follow-up edition" className={field}
          value={choice} onChange={e=>choose(e.target.value as Edition|"")}>
          <option value="">Follow-up edition</option><option value="estio">Estio</option><option value="substo">Substo</option>
        </select>}
        <button className={button} disabled={busy || draftBusy || !!checking || !target || !current.note.trim()}
          onClick={followUp}>Draft follow-up plan</button>
      </div>
      {draftBusy && <p>Finish your open Home draft first.</p>}
      <p className="text-form-muted">A follow-up opens a new Review plan draft. {legacy?"The draft includes the goal, decisions and open questions. Review them before sending.":"Only your next step and thread ID carry over."}</p>
    </FormDialog>}
    <FormDialog open={dialog==="settings"} onOpenChange={v=>{show(v?"settings":undefined);setRemove(false);}}
      trigger={<button className={textButton}>Thread details and settings</button>}
      title="Thread details" description={s?.title} wide>
      <div className="space-y-3 text-sm [overflow-wrap:anywhere]">
      <span>{item.app==="project"?"Project":item.app==="estio"?"Estio":"Substo"} · {outcomes[item.outcome]}</span>
    {/* Keep the disclosure open through a refresh, but remove the old results
        until the new snapshot arrives. Each new run starts collapsed. */}
    {s && s.runs>0 && <details key={s.environment+":"+s.runs} className="rounded-xl bg-form-soft p-3 text-sm">
      <summary className="cursor-pointer font-medium">DearBuild context · Run {s.runs} · {contextHold ?? (s.context
        ? s.context.estio==="returned" || s.context.substo==="returned" ? "Context returned"
          : s.context.estio || s.context.substo ? "No match" : "Unconfirmed"
        : "Not checked")}</summary>
      {contextHold ? <p>{checking ? "Waiting for the latest T3 status." : "Check T3 status to refresh this run."}</p> : s.context ? <>
        {(["estio","substo"] as const).map(app=>s.context?.[app] &&
          <p key={app}>{app==="estio"?"Estio":"Substo"} · {s.context[app]==="returned"?"Context returned":"No match"}</p>)}
        <p>{s.context.estio || s.context.substo
          ? "T3 recorded a response. This does not show whether the agent followed it."
          : "No successful lookup found in the checked activity."}</p>
        {s.context.partial && <p>Only part of the activity could be checked.
          {(s.context.estio || s.context.substo) && " Earlier results from this run may be included."}</p>}
      </> : <p>Use Check T3 status to look for a context read.</p>}
    </details>}
    {s && item.app==="project" && launchId.safeParse(threadId).success && <details>
      <summary className="cursor-pointer underline">File under one edition</summary>
      <p>Choose only when this work applies to one edition. This limits future searches and cannot be reversed here.</p>
      <select aria-label="File under edition" className={field} value={filing} onChange={e=>file(e.target.value as Edition|"")}>
        <option value="">Choose edition</option><option value="estio">Estio</option><option value="substo">Substo</option>
      </select>
      <button className={button} disabled={!filing || busy || !!item.requested || !!editing}
        onClick={()=>filing && void read({kind:"file",threadId,revision,app:filing})}>Save edition</button>
    </details>}
    {s && <>
      <h3 className="pt-4 font-semibold">Task status</h3>
      <p>T3 · {state}{s.settled?" · Settled":""}{s.pinned?" · Pinned":""}{s.snoozed?" · Snoozed":""} · {s.model} · {s.runs} {s.runs===1?"run":"runs"}</p>
      {!!(s.background || s.pending || s.pullRequests) && <p>
        {[s.background && s.background+" background tasks",s.pending && s.pending+" pending requests",s.pullRequests && s.pullRequests+" pull requests"].filter(Boolean).join(" · ")}
      </p>}
      <p className="text-form-muted">{s.branch ?? "No branch reported"} · Last activity {new Date(s.updated).toLocaleString()}</p>
      <p className="text-form-muted">Checked {item.checked && new Date(item.checked).toLocaleString()}. A finished run does not confirm deployment.</p>
      {checking && <p role="status">Checking with the Mac…</p>}
      {s.recent?.length ? <details>
        <summary className="cursor-pointer font-medium">Run history · Latest {s.recent.length} of {s.runs}</summary>
        {s.recent.map(r=><p key={r.ordinal}>Run {r.ordinal} · {r.status.replaceAll("_"," ")} · {new Date(r.at).toLocaleString()}</p>)}
      </details>:null}
    </>}
    <div className="flex flex-wrap gap-2">
      <button className={button} disabled={busy || !!checking || !!editing} onClick={()=>void read({kind:"refresh",threadId,revision})}>Check T3 status</button>
      {remove ? <><button className={button} onClick={()=>setRemove(false)}>Keep tracking</button>
        <button className={button} disabled={busy} onClick={()=>void read({kind:"remove",threadId,revision})}>Remove task, summary and note from DearBuild</button></>
        : <button className={button} onClick={()=>setRemove(true)}>Stop tracking</button>}
    </div>
      </div>
    </FormDialog>
    </footer>
  </article>;
}
