"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { parseThreadLink, trackingList, trackingRequest, type TrackCommand, type TrackedThread } from "@/lib/build/tracked-threads";
import {ThreadCenter} from "./thread-center";
import { useBuildRequests } from "./access-boundary";

type Edition=TrackedThread["app"];
type Props={resume:(id:string)=>void;onSync:()=>void;app?:Edition; draftBusy:boolean; prepare:(app:Edition,goal:string)=>void};
const button="rounded-full bg-form-soft px-3 py-2 text-sm font-medium disabled:opacity-50";
const field="min-w-0 rounded-xl bg-form-soft px-3 py-2 text-sm";
const outcomes={open:"Open",blocked:"Blocked",review:"Review",done:"Done"};
const waiting=(row:TrackedThread)=>row.requested && Date.now()-Date.parse(row.requested)<60000;

export function TrackedThreads(props:Props) {
  const [open,setOpen]=useState(false);
  return <section className="min-w-0 rounded-2xl border border-form-line bg-form-surface p-4">
    <button className="flex w-full items-center justify-between gap-2 text-left font-semibold" aria-expanded={open}
      onClick={()=>setOpen(!open)}>Tasks from T3 Code <span className="text-sm font-normal text-form-muted">{open?"Close":"Add or manage"}</span></button>
    {open && <ThreadList key={props.app ?? "all"} {...props}/>}
  </section>;
}

function ThreadList({app,prepare,draftBusy,resume,onSync}:Props) {
  const {denyAccess,isDenied}=useBuildRequests();
  const [rows,setRows]=useState<TrackedThread[]>([]);
  const [value,setValue]=useState("");
  const [edition,setEdition]=useState<Edition>(app ?? "estio");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const active=useRef<AbortController|null>(null);
  const read=useCallback(async(command:TrackCommand)=>{
    if(active.current || isDenied()) return;
    const controller=new AbortController();
    active.current=controller;
    setBusy(true);
    setError("");
    try {
      const response=await fetch("/api/build/owner-chat",{method:"POST",mode:"same-origin",cache:"no-store",
        redirect:"error",headers:{"Content-Type":"application/json"},
        signal:AbortSignal.any([controller.signal,AbortSignal.timeout(12000)]),
        body:JSON.stringify(trackingRequest.parse({action:"tracked",command}))});
      if(response.status===401 || response.status===403) { denyAccess();return; }
      if(response.status===409) {
        if(!controller.signal.aborted) setError("Check the edition and existing tasks. Reload the list before trying again.");
        return;
      }
      if(!response.ok) throw Error();
      const list=trackingList.parse(await response.json());
      if(!controller.signal.aborted && !isDenied()) {
        setRows(list);
        if(command.kind==="add") setValue("");
        return true;
      }
    } catch {
      if(!controller.signal.aborted && !isDenied()) setError("Could not confirm the result. Reload the list before trying again.");
    } finally {
      if(active.current===controller) {active.current=null;setBusy(false);}
    }
  },[app,denyAccess,isDenied]);
  useEffect(()=>{
    void read({kind:"list"});
    return ()=>{active.current?.abort();active.current=null;};
  },[read]);
  useEffect(()=>{
    if(busy || error || !rows.some(waiting)) return;
    const timer=setTimeout(()=>void read({kind:"list"}),4500);
    return ()=>clearTimeout(timer);
  },[rows,busy,error,read]);
  const visible=rows.filter(item=>!app || item.app===app);
  return <div className="mt-3 space-y-3">
    <p className="text-sm text-form-muted">Track a conversation you started in this T3 project. The Mac checks its status. Messages stay in T3.</p>
    <form className="flex flex-wrap gap-2" onSubmit={event=>{
      event.preventDefault();
      const threadId=parseThreadLink(value.trim())?.threadId ?? value.trim().toLowerCase();
      const command={kind:"add",threadId,app:edition} as const;
      if(!trackingRequest.safeParse({action:"tracked",command}).success) {setError("Paste a T3 thread ID or link.");return;}
      void read(command);
    }}>
      <input className={field+" flex-auto"} aria-label="T3 thread ID or link" placeholder="Paste T3 thread ID or link" maxLength={1024}
        disabled={busy} value={value} onChange={event=>setValue(event.target.value)}/>
      {!app && <select className={field} aria-label="Thread edition" value={edition} onChange={event=>setEdition(event.target.value as Edition)}>
        <option value="estio">Estio</option><option value="substo">Substo</option></select>}
      <button className={button} disabled={!value.trim() || busy}>Track task</button>
      <button type="button" className={button} disabled={busy} onClick={()=>void read({kind:"list"})}>Reload list</button>
    </form>
    <ThreadCenter key={edition} edition={edition} tracked={rows} busy={busy} resume={resume}
      track={threadId=>void read({kind:"add",threadId,app:edition})}
      refresh={()=>{void read({kind:"list"});onSync();}}/>
    {error && <p role="alert">{error}</p>}
    {!visible.length && !error && <p role="status" className="text-sm">{busy?"Checking…":"No T3 tasks tracked here yet."}</p>}
    {visible.map(item=><ExternalTask key={item.threadId} {...{item,read,busy,draftBusy,prepare}}/>)}
  </div>;
}

function ExternalTask({item,read,busy,draftBusy,prepare}:Pick<Props,"prepare"|"draftBusy"> & {
  item:TrackedThread;read:(command:TrackCommand)=>Promise<boolean|undefined>;busy:boolean
}) {
  const {threadId,revision,snapshot:s}=item;
  const [editing,setEditing]=useState<Pick<TrackedThread,"note"|"outcome"|"revision">>();
  const [remove,setRemove]=useState(false);
  const current=editing ?? item;
  const checking=waiting(item);
  useEffect(()=>{
    // Only poll running work while visible. Each request is metadata-only.
    if(!s || editing || remove || busy || item.requested || item.outcome==="done" ||
      !["preparing","queued","starting","running"].includes(s.status)) return;
    const timer=setTimeout(()=>{
      if(document.visibilityState==="visible") void read({kind:"refresh",threadId,revision});
    },60000);
    return ()=>clearTimeout(timer);
  },[s,editing,remove,busy,item,read,threadId,revision]);
  const state=s?.pending || s?.waiting?"Input needed":s?.status==="completed"?"Run finished":s?.status.replaceAll("_"," ");
  return <article className="space-y-2 border-t border-form-line pt-3 text-sm [overflow-wrap:anywhere]">
    <div className="flex flex-wrap justify-between gap-1">
      <strong>{s?.title ?? threadId}</strong><span>{item.app==="estio"?"Estio":"Substo"} · {outcomes[item.outcome]}</span>
    </div>
    <p role="status">{checking?"Checking with the Mac…":item.requested?"Check timed out. Check the Mac connection.":!s?"Thread unavailable. Check the ID and project.":null}</p>
    {s && <>
      <p>T3 · {state}{s.settled?" · Settled":""}{s.pinned?" · Pinned":""}{s.snoozed?" · Snoozed":""} · {s.model} · {s.runs} {s.runs===1?"run":"runs"}</p>
      {!!(s.background || s.pending || s.pullRequests) && <p>
        {[s.background && s.background+" background tasks",s.pending && s.pending+" pending requests",s.pullRequests && s.pullRequests+" pull requests"].filter(Boolean).join(" · ")}
      </p>}
      <p className="text-form-muted">{s.branch ?? "No branch reported"} · Last activity {new Date(s.updated).toLocaleString()}</p>
      <p className="text-form-muted">Checked {item.checked && new Date(item.checked).toLocaleString()}. A finished run does not confirm deployment.</p>
      <a className="inline-block underline" href={`t3-thread://v2/${s.environment}/${threadId}`}>Open in T3 Code</a>
      <div className="flex flex-wrap gap-2">
        <select className={field} disabled={busy} aria-label="Task status" value={current.outcome} onChange={e=>setEditing({...current,outcome:e.target.value as TrackedThread["outcome"]})}>
          {Object.entries(outcomes).map(([key,label])=><option key={key} value={key}>{label}</option>)}
        </select>
        <textarea className={field+" w-full"} disabled={busy} aria-label="Next step" placeholder="What remains? Add your next step here." maxLength={1200}
          value={current.note} onChange={e=>setEditing({...current,note:e.target.value})}/>
        <button className={button} disabled={!editing || busy || !!checking || current.revision!==revision}
          onClick={async()=>{if(await read({kind:"update",threadId,revision,note:current.note,outcome:current.outcome})) setEditing(undefined);}}>Save status</button>
        {editing && <button className={button} onClick={()=>setEditing(undefined)}>Use saved status</button>}
        <button className={button} disabled={busy || draftBusy || !!checking || !current.note.trim()}
          onClick={()=>prepare(item.app,current.note.trim()+"\n\nRelated T3 thread ID for reference only: "+threadId+". Review the current code before proposing changes. Do not send messages to that thread.")}>Draft follow-up plan</button>
      </div>
      {draftBusy && <p>Finish your open Home draft first.</p>}
      <p className="text-form-muted">A follow-up opens a new Review plan draft. Only your next step and thread ID carry over.</p>
    </>}
    <div className="flex flex-wrap gap-2">
      <button className={button} disabled={busy || !!checking || !!editing} onClick={()=>void read({kind:"refresh",threadId,revision})}>Check T3 status</button>
      {remove ? <><button className={button} onClick={()=>setRemove(false)}>Keep tracking</button>
        <button className={button} disabled={busy} onClick={()=>void read({kind:"remove",threadId,revision})}>Remove task and note from DearBuild</button></>
        : <button className={button} onClick={()=>setRemove(true)}>Stop tracking</button>}
    </div>
  </article>;
}
