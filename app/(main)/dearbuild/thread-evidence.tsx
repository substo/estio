"use client";
import {useContext,useEffect,useState} from "react";
import {FormDialog} from "@/components/form";
import {WorkVisibility} from "./thread-product";
import {z} from "zod";
import {externalId,rootHeader,workLink,parseThreadLink} from "@/lib/build/thread-identity";
import {threadDetail} from "@/lib/build/thread-pages";
import {ThreadReleases,releaseProof,type ReleaseProof} from "./thread-releases";
import {linkedPlans,trackingList,type TrackCommand,type TrackedThread} from "@/lib/build/tracked-threads";
import {ConversationLinks} from "./conversation-links";
import {conversationLink,pastedDestination} from "@/lib/build/conversation-links";
import {useBuildRequests} from "./access-boundary";

async function request(command:TrackCommand,signal:AbortSignal,deny:()=>void){
  const res=await fetch("/api/build/owner-chat",{method:"POST",mode:"same-origin",redirect:"error",cache:"no-store",
    headers:{"Content-Type":"application/json",[rootHeader]:"v1"},body:JSON.stringify({action:"tracked",command}),
    signal:AbortSignal.any([signal,AbortSignal.timeout(12000)])});
  if(res.status===401 || res.status===403) deny();
  if(!res.ok) throw Error();
  return res.json();
}
export function ThreadFollowUps({item:{threadId,revision},app}:{item:TrackedThread;app?:"estio"|"substo"}) {
  const {denyAccess,isDenied}=useBuildRequests();
  const [open,setOpen]=useState(false);
  const [result,setResult]=useState<z.infer<typeof linkedPlans>|null>();
  useEffect(()=>{
    if(!open || isDenied()) return;
    const c=new AbortController();
    setResult(undefined);
    void request({kind:"follow-ups",threadId,revision,app},c.signal,denyAccess).then(data=>{
      if(!c.signal.aborted && !isDenied()) setResult(linkedPlans.parse(data));
    }).catch(()=>{if(!c.signal.aborted && !isDenied()) setResult(null);});
    return ()=>c.abort();
  },[open,threadId,revision,app,denyAccess,isDenied]);
  return <details onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary className="cursor-pointer font-medium">Linked follow-up work</summary>
    {open && (result ? <>
      {result.items.length ? <ul>{result.items.map(row=><li key={row.id}>
        <a className="block py-2 text-form-accent underline" href={conversationLink({source:"chat",id:row.id},"work")}>
          {row.app==="estio"?"Estio":"Substo"} · {row.title}
        </a>
      </li>)}</ul> : <p>No linked plans in this view.</p>}
      {result.more && <p>Showing the latest 50 matching requests.</p>}
    </> : <p role="status">{result===null?"Couldn’t load linked plans. Reopen to retry.":"Checking linked plans…"}</p>)}
  </details>;
}
const recent=z.array(z.object({id:externalId,title:z.string(),updated:z.string().datetime({offset:true})})).max(6);
export function RecentThreads({app}:{app?:"estio"|"substo"}){
  const [rows,set]=useState<z.infer<typeof recent>>([]);
  const {denyAccess,isDenied}=useBuildRequests();
  useEffect(()=>{
    const c=new AbortController();
    const load=()=>request({kind:"recent",app},c.signal,denyAccess).then(data=>{
      if(!c.signal.aborted && !isDenied()) set(recent.parse(data));
    }).catch(()=>{if(!c.signal.aborted) set([]);});
    void load();
    const timer=setInterval(()=>{if(document.visibilityState==="visible") void load();},60000);
    return ()=>{clearInterval(timer);c.abort();};
  },[app,denyAccess,isDenied]);
  return <section aria-label="Recent T3 work" className="space-y-1 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-medium">Recent T3 work</h3>
      <a href="#!work" className="py-2 text-form-accent underline">Find or import a thread</a>
    </div>
    {rows.map(t=><a key={t.id} href={workLink(t.id)} className="flex items-center justify-between gap-3 py-1 hover:underline">
      <span className="min-w-0 truncate text-form-accent">{t.title}</span>
      <time className="shrink-0 text-xs text-form-muted" dateTime={t.updated}>{new Date(t.updated).toLocaleDateString()}</time>
    </a>)}
  </section>;
}

export function ThreadEvidence({item,disabled,chat=false,onLinked,onProof}:{item:TrackedThread;disabled:boolean;chat?:boolean;
  onLinked?:()=>void;onProof?:(proof:ReleaseProof)=>void}){
  const {threadId,revision,snapshot}=item;
  const {denyAccess,isDenied}=useBuildRequests();
  const [data,set]=useState<z.infer<typeof threadDetail>>();
  const [checkedRevision,remember]=useState<string>();
  const [error,fail]=useState(false);
  const [cursor,page]=useState(-1);
  const visible=useContext(WorkVisibility);
  const [reading,expand]=useState(false);
  const expanded=chat || (visible && reading);
  const [rechecking,check]=useState(false);
  const [attempt,retry]=useState(0);
  const [sending,send]=useState(false);
  useEffect(()=>{
    const c=new AbortController();
    let timer:ReturnType<typeof setTimeout>;
    async function read(){
      try{
        const result=threadDetail.parse(await request({kind:"detail",threadId,cursor,
          ...(expanded?{}:{summaryOnly:true})},c.signal,denyAccess));
        if(c.signal.aborted || isDenied()) return;
        set(result);remember(revision);fail(false);check(false);
        if(result.state==="pending") timer=setTimeout(read,4000);
      }catch{if(!c.signal.aborted){fail(true);set(undefined);check(false);}}
    }
    void read();
    return ()=>{clearTimeout(timer);c.abort();};
  },[cursor,expanded,threadId,attempt,revision,isDenied,denyAccess]);
  const proof=releaseProof(rechecking || checkedRevision!==revision?undefined:data);
  useEffect(()=>onProof?.(proof),[proof,onProof]);
  async function link(commit:string){
    if(item.app==="project" || chat || disabled || isDenied()) return false;
    try{
      const saved=await request({kind:"link",threadId,revision,app:item.app,links:{commit,rules:[]}},
        AbortSignal.timeout(12000),denyAccess);
      if(isDenied() || saved?.ok!==true) return false;
      check(true);retry(n=>n+1);
      onLinked?.();
      return true;
    }catch{ return false; }
  }
  const stale=!!data?.updated && data.updated!==snapshot?.updated;
  const caption=data && "Message history · "+(data.state==="none"?"No private copy (optional)":data.state==="pending"?"Importing":
    data.state==="failed"?"Import interrupted":stale?"Earlier version":data.omitted?"Partial":"Imported")+
    (data.count>0?" · "+data.count+" messages":"");
  const history=data && <div className="min-w-0 space-y-3 text-sm [overflow-wrap:anywhere]">
      <p>This private copy lets you read messages in Chats. You can analyze and settle work without it.</p>
      <p>The Mac removes code blocks and some sensitive text. Redaction can miss private details. Tool activity and child conversations stay in T3.</p>
      {data.updated && <p>Source updated {new Date(data.updated).toLocaleString()} · {data.omitted} omitted</p>}
      {chat && (data.state!=="complete" || stale) && <a className="block text-form-accent underline" href={workLink(threadId)}>Manage private history in Work</a>}
      {!chat && data.state!=="pending" && (data.state!=="complete" || stale) &&
        <button disabled={disabled||sending} className="font-medium text-form-accent underline" onClick={async()=>{
          send(true);
          try{
            await request({kind:"archive",threadId,revision},AbortSignal.timeout(12000),denyAccess);
            page(-1);retry(n=>n+1);
          }catch{fail(true);}finally{send(false);}
        }}>{sending?"Requesting import…":data.state==="failed"?"Retry import":"Import message history"}</button>}
      {expanded && data.page && <div className="max-h-[55vh] space-y-3 overflow-y-auto" key={cursor}>
        {data.page.messages.map(m=><article key={m.position} className="space-y-1 rounded-xl bg-form-surface p-3">
          <h4 className="font-medium">#{m.position} · {{owner:"Owner",assistant:"Assistant",agent:"Agent message",system:"System"}[m.role]}</h4>
          <p className="whitespace-pre-wrap">{m.text}</p>
        </article>)}
      </div>}
      <div className="flex gap-4">
        {cursor!==-1 && <button className="underline" onClick={()=>page(-1)}>First messages</button>}
        {data.page?.next!=null && <button className="underline" onClick={()=>page(data.page!.next!)}>Next messages</button>}
      </div>
    </div>;
  return <section className="space-y-3" aria-label="Thread evidence">
    {error && <p role="alert">Could not verify thread evidence. <button className="underline" onClick={()=>retry(n=>n+1)}>Reload evidence</button></p>}
    {data && !chat && <ThreadReleases item={item} data={data} disabled={disabled||rechecking} link={link}
      refresh={()=>{check(true);retry(n=>n+1);}}/>}
    {rechecking && <p role="status">Checking release history…</p>}
    {data && (chat ? <>
      <h3 className="font-medium">{caption}</h3>
      {history}
    </> : <div className="flex flex-wrap items-center gap-x-3 border-t border-form-line pt-2 text-sm">
      <FormDialog open={expanded} onOpenChange={open=>{
        expand(open);
        if(!open){page(-1);set(prev=>prev?{...prev,page:null}:prev);}
      }} title="Private message history" description={data.state==="none"?"Optional copy for Chats":caption}
        trigger={<button type="button" className="min-h-10 text-left font-medium text-form-accent hover:underline">{caption}</button>}>
        {history}
      </FormDialog>
      {data.state==="none" && <span className="text-form-muted">Not required for analysis or settlement.</span>}
    </div>)}
  </section>;
}

// These are private read-only conversations. Never submit a T3 ID to
// owner-chat read/send or infer a writable app session from a title.
export function T3Chats({id,app}:{id?:string;app?:"estio"|"substo"}){
  const {denyAccess,isDenied}=useBuildRequests();
  const [rows,set]=useState<TrackedThread[]>();
  const [failed,fail]=useState(false);
  const [attempt,retry]=useState(0);
  const [includeSettled,showSettled]=useState(false);
  const [query,search]=useState("");
  useEffect(()=>{
    const c=new AbortController();
    request({kind:"list"},c.signal,denyAccess).then(data=>{
      if(!c.signal.aborted && !isDenied()) set(trackingList.parse(data));
    }).catch(()=>{if(!c.signal.aborted && !isDenied()) fail(true);});
    return ()=>c.abort();
  },[attempt,denyAccess,isDenied]);
  const list=rows?.filter(r=>!!r.snapshot && (!app||r.app==="project"||app===r.app));
  const row=list?.find(r=>r.threadId===id);
  const t3Link=parseThreadLink(query.trim());
  const target=query && pastedDestination(query,location.origin);
  const needle=target?target.id:query.trim().toLowerCase();
  const matches=list?.filter(r=>t3Link ? r.threadId===t3Link.threadId && r.snapshot?.environment===t3Link.environment : target ? target.source==="t3" && r.threadId===target.id :
    (!r.snapshot!.settled || includeSettled || !!needle) && (r.snapshot!.title.toLowerCase().includes(needle)||r.threadId.includes(needle)))
    .sort((a,b)=>Date.parse(b.snapshot!.updated)-Date.parse(a.snapshot!.updated));
  return <section aria-label="T3 conversations" className="min-w-0 space-y-3 rounded-xl bg-form-surface p-4 text-sm [overflow-wrap:anywhere]">
    <a className="inline-block py-2 text-form-accent underline" href={id?"#!chats/t3":"#!chats"}>{id?"Back to T3 threads":"Back to DearBuild chats"}</a>
    {failed ? <p role="alert">Could not load T3 threads. <button className="underline" onClick={()=>{fail(false);retry(n=>n+1);}}>Retry</button></p> :
      !rows ? <p role="status">Loading T3 threads…</p> : id ? row?.snapshot ? <>
        <h2 className="text-xl font-semibold">{row.snapshot.title}</h2>
        <ConversationLinks source="t3" id={id} view="chats"/>
        <p>Read-only T3 thread. <a className="text-form-accent underline" href={`t3-thread://v2/${row.snapshot.environment}/${id}`}>Open in T3 Code</a></p>
        <ThreadEvidence key={id} item={row} disabled chat/>
      </> : <p role="status">Thread unavailable in this view. Check the edition or <a className="underline" href={workLink(id)}>find it in Work</a>.</p> : <>
        <h2 className="text-xl font-semibold">T3 threads</h2>
        <input aria-label="Find a T3 conversation" type="search" value={query} onChange={e=>search(e.target.value)}
          className="w-full rounded-lg bg-form-soft p-3" placeholder="Search T3 threads"/>
        {list?.some(t=>t.snapshot?.settled) && (needle ? <p className="text-form-muted">Results include settled threads.</p> :
          <label className="flex items-center gap-2 py-2"><input type="checkbox" checked={includeSettled} onChange={e=>showSettled(e.target.checked)}/>Show settled</label>)}
        {matches?.map(t=><a key={t.threadId} className="block border-b border-form-line py-3 hover:underline" href={conversationLink({source:"t3",id:t.threadId},"chats")}>{t.snapshot!.title}{t.snapshot!.settled && " · Settled"}</a>)}
        {!matches?.length && <p>No matching T3 threads. <a className="underline" href="#!work">Find or import in Work</a></p>}
      </>}
  </section>;
}
