"use client";
import {useCallback,useEffect,useRef,useState} from "react";
import {syncRequest,syncView,type SyncCommand,type SyncView,type InventoryItem} from "@/lib/build/thread-sync";
import type {TrackedThread} from "@/lib/build/tracked-threads";
import {useBuildRequests} from "./access-boundary";

type Props={
  edition?:TrackedThread["app"]; tracked:TrackedThread[]; busy:boolean;
  track:(id:string)=>void; refresh:()=>void; resume:(id:string)=>void;
};
const button="rounded-full bg-form-soft px-3 py-2 text-sm font-medium disabled:opacity-50";
type Confirm={item:InventoryItem;revision:string;replacement?:string};
export function ThreadCenter({edition,tracked,busy,track,refresh,resume}:Props){
  const {denyAccess,isDenied}=useBuildRequests();
  const [data,setData]=useState<SyncView>();
  const [confirmation,setConfirmation]=useState<Confirm>();
  const [error,setError]=useState("");
  const [loading,setLoading]=useState(false);
  const controller=useRef<AbortController|null>(null);
  const onFresh=useRef(refresh);
  useEffect(()=>{onFresh.current=refresh;},[refresh]);
  const request=useCallback(async(command:SyncCommand)=>{
    if(controller.current || isDenied()) return;
    const c=new AbortController();
    controller.current=c;
    setLoading(true);
    setError("");
    try{
      const response=await fetch("/api/build/owner-chat",{method:"POST",mode:"same-origin",cache:"no-store",
        redirect:"error",headers:{"Content-Type":"application/json"},
        signal:AbortSignal.any([c.signal,AbortSignal.timeout(12000)]),
        body:JSON.stringify(syncRequest.parse({action:"threads",command}))});
      if(response.status===401 || response.status===403) {denyAccess();return;}
      if(!response.ok) throw Error();
      const result=syncView.parse(await response.json());
      if(c.signal.aborted || isDenied()) return;
      setData(result);
      if(!result.pending && command.kind==="read") onFresh.current();
    }catch{
      if(!c.signal.aborted && !isDenied()) {
        setError("Could not verify the latest status. Refresh T3 before taking action.");
        setData(undefined);
      }
    }finally{
      if(controller.current===c) {controller.current=null;setLoading(false);}
    }
  },[denyAccess,isDenied]);
  useEffect(()=>{
    void request({kind:"scan"});
    return ()=>{controller.current?.abort();controller.current=null;};
  },[request]);
  useEffect(()=>{
    if(loading || !data || confirmation || error) return;
    const check=()=>{if(document.visibilityState==="visible") void request({kind:data.pending?"read":"scan"});};
    const timer=setInterval(check,data.pending?3000:60000);
    document.addEventListener("visibilitychange",check);
    return ()=>{clearInterval(timer);document.removeEventListener("visibilitychange",check);};
  },[request,data,loading,confirmation,error]);

  const linked=data?.apps.filter(a=>!edition || a.app===edition)??[];
  const items=data?.items??[];
  const available=items.filter(t=>t.source==="external" && !tracked.some(r=>r.threadId===t.id));
  const locked=!!(busy || loading || data?.pending);
  function controls(item:InventoryItem,mode:"ask"|"task"|"uncertain"|"closed"|"external",app:string){
    if(!data) return;
    const selected=confirmation?.item.id===item.id && confirmation.item.source===item.source ? confirmation:undefined;
    const replacements=linked.filter(t=>t.app===app && t.published && t.id!==item.id);
    const needsProof=mode==="uncertain";
    const allow=item.state==="finished" && (item.settled || mode!=="task") && (!needsProof || !item.settled && !!replacements.length);
    return <>
      <span className="text-sm text-form-muted">{item.settled?"Settled in T3":({
        finished:"Run finished",busy:"In progress",waiting:"Input needed",protected:"Protected in T3",failed:"Run failed"
      })[item.state]}</span>
      {allow && !selected && <button className={button} disabled={locked || !!confirmation}
        onClick={()=>setConfirmation({item,revision:data.revision})}>
        {item.settled?"Reopen in T3":needsProof?"Link published replacement":mode==="closed"?"Settle in T3":"Close and settle"}
      </button>}
      {selected && <div role="group" aria-label="Confirm thread change" className="w-full space-y-2 rounded-xl bg-form-soft p-3 text-sm">
        {needsProof && <label className="block">Which published change completed this request?
          <select className="mt-1 block w-full min-w-0 rounded-lg bg-form-surface p-2" value={selected.replacement??""}
            onChange={e=>setConfirmation({...selected,replacement:e.target.value})}>
            <option value="">Select a published change</option>
            {replacements.map(t=><option key={t.id} value={t.published}>{t.published!.slice(0,9)} · {t.title}</option>)}
          </select>
        </label>}
        <p>{item.settled?"Reopen the T3 conversation. A closed implementation stays closed. No prompt will be sent.":
          needsProof?"The original delivery stays unconfirmed. Close this plan permanently without sending it again. Keep the chat and branch.":
          "Keep the conversation and branch. T3 can retire an idle checkout after verified publication."}</p>
        <div className="flex flex-wrap gap-2">
          <button className={button} onClick={()=>setConfirmation(undefined)}>Cancel</button>
          <button className="rounded-full bg-form-accent px-3 py-2 text-white disabled:opacity-50"
            disabled={locked || (needsProof && !selected.replacement)}
            onClick={()=>{
              setConfirmation(undefined);
              void request({kind:item.settled?"reopen":"settle",id:item.id,version:selected.item.version,
                revision:selected.revision,...(selected.replacement?{replacement:selected.replacement}:{})});
            }}>{item.settled?"Confirm reopen":"Confirm settlement"}</button>
        </div>
      </div>}
    </>;
  }
  return <section aria-label="T3 conversations" className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <strong>Conversations</strong>
      <button className={button} disabled={locked||!!confirmation} onClick={()=>void request({kind:"scan"})}>Refresh T3</button>
    </div>
    {error && <p role="alert">{error}</p>}
    <p role="status" className="text-sm text-form-muted">{data?.pending?"Checking T3…":
      data?.result==="verified"?"T3 confirmed the change.":data?.result==="review"?"Change unconfirmed. Check T3 before trying again.":
      data?.result==="unavailable"?"The Mac did not confirm the status. Refresh T3.":data?.checked?"Checked "+new Date(data.checked).toLocaleString():""}</p>
    {linked.map(a=>{
      const item=items.find(t=>t.source==="app" && t.id===a.id);
      return <article key={a.id} className="space-y-1 border-t border-form-line pt-3">
        <h4 className="text-sm font-semibold [overflow-wrap:anywhere]">{a.title}</h4>
        <p className="text-sm text-form-muted">{a.app==="estio"?"Estio":"Substo"} · {a.replacement?"Closed · Replaced by "+a.replacement.slice(0,9):
          a.published?"Published · "+a.published.slice(0,9):({ask:"Ask only",task:"Coding task",closed:"Closed",uncertain:"Delivery uncertain · Do not resend"})[a.kind]}</p>
        <div className="flex flex-wrap items-center gap-2">
          <button className={button} disabled={!!confirmation} onClick={()=>resume(a.id)}>
            {a.kind==="closed" || a.kind==="uncertain" || item?.settled?"View chat":"Resume"}</button>
          {item && controls(item,a.kind,a.app)}
        </div>
      </article>;
    })}
    {tracked.filter(row=>!edition || row.app===edition).map(row=>{
      const item=items.find(t=>t.source==="external" && t.id===row.threadId);
      return item && row.snapshot && <div className="flex flex-wrap items-center gap-2 border-t border-form-line pt-2" key={row.threadId}>
        <strong className="text-sm [overflow-wrap:anywhere]">{item.title}</strong>
        {controls(item,"external",row.app)}
      </div>;
    })}
    {available.length>0 && <details>
      <summary className="cursor-pointer text-sm font-semibold">Recent T3 conversations ({available.length})</summary>
      <p className="text-sm text-form-muted">Track a conversation in {edition==="substo"?"Substo":"Estio"}. Messages stay in T3.</p>
      {available.map(t=><div key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-1 text-sm">
        <span className="[overflow-wrap:anywhere]">{t.title}</span>
        <button className={button} disabled={locked||!!confirmation} onClick={()=>track(t.id)}>Track in {edition==="substo"?"Substo":"Estio"}</button>
      </div>)}
    </details>}
  </section>;
}
