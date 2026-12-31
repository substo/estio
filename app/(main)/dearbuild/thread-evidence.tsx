"use client";
import {useEffect,useState} from "react";
import {z} from "zod";
import {externalId,rootHeader,workLink} from "@/lib/build/thread-identity";
import {threadDetail} from "@/lib/build/thread-pages";
import {productHash} from "@/lib/build/product-links";
import type {TrackCommand,TrackedThread} from "@/lib/build/tracked-threads";
import {useBuildRequests} from "./access-boundary";

async function request(command:TrackCommand,signal:AbortSignal,deny:()=>void){
  const res=await fetch("/api/build/owner-chat",{method:"POST",mode:"same-origin",redirect:"error",cache:"no-store",
    headers:{"Content-Type":"application/json",[rootHeader]:"v1"},body:JSON.stringify({action:"tracked",command}),
    signal:AbortSignal.any([signal,AbortSignal.timeout(12000)])});
  if(res.status===401 || res.status===403) deny();
  if(!res.ok) throw Error();
  return res.json();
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

export function ThreadEvidence({item,disabled}:{item:TrackedThread;disabled:boolean}){
  const {threadId,revision,snapshot}=item;
  const {denyAccess,isDenied}=useBuildRequests();
  const [data,set]=useState<z.infer<typeof threadDetail>>();
  const [error,fail]=useState(false);
  const [cursor,page]=useState(-1);
  const [attempt,retry]=useState(0);
  const [sending,send]=useState(false);
  useEffect(()=>{
    const c=new AbortController();
    let timer:ReturnType<typeof setTimeout>;
    async function read(){
      try{
        const result=threadDetail.parse(await request({kind:"detail",threadId,cursor},c.signal,denyAccess));
        if(c.signal.aborted || isDenied()) return;
        set(result);fail(false);
        if(result.state==="pending") timer=setTimeout(read,4000);
      }catch{if(!c.signal.aborted){fail(true);set(undefined);}}
    }
    void read();
    return ()=>{clearTimeout(timer);c.abort();};
  },[cursor,threadId,attempt,revision,isDenied,denyAccess]);
  const links=data?.links;
  const stale=!!data?.updated && data.updated!==snapshot?.updated;
  return <section className="space-y-3" aria-label="Thread evidence">
    {error && <p role="alert">Could not verify thread evidence. <button className="underline" onClick={()=>retry(n=>n+1)}>Reload evidence</button></p>}
    {links && <div className="space-y-2 rounded-xl border border-form-line p-3">
      <h3 className="font-semibold">Linked release</h3>
      <p>Commit {links.commit.slice(0,9)} · {links.publication?
        <>Published in {links.publication.revision.slice(0,9)} · {new Date(links.publication.at).toLocaleString()} ·
        {{yes:" In current release",no:" Outside current release",unknown:" Inclusion unknown"}[links.publication.included]}</>:"Publication unconfirmed"}</p>
      {links.rules.map(rule=><details key={rule.subjectId+rule.text}>
        <summary className="cursor-pointer">Approved decision · {rule.name} · Revision {rule.revision}</summary>
        <p className="py-2">{rule.text}</p>
        <a className="text-form-accent underline" href={productHash({kind:"subject",id:rule.subjectId})}>Open {rule.name} in Product</a>
      </details>)}
      {!!links.missing && <p>Some linked decisions are no longer confirmed.</p>}
    </div>}
    {data && <details className="space-y-3 rounded-xl bg-form-soft p-3">
      <summary className="cursor-pointer font-medium">Message history · {data.state==="none"?"Not imported":data.state==="pending"?"Importing":
        data.state==="failed"?"Import interrupted":stale?"Earlier version":data.omitted?"Partial":"Imported"}{data.count>0 && " · "+data.count+" messages"}</summary>
      <p>Import local messages into private Work history. The Mac removes code blocks and some sensitive text. Redaction can miss private details. Tool activity and child conversations stay in T3.</p>
      {data.updated && <p>Source updated {new Date(data.updated).toLocaleString()} · {data.omitted} omitted</p>}
      {data.state!=="pending" && (data.state!=="complete" || stale) &&
        <button disabled={disabled||sending} className="font-medium text-form-accent underline" onClick={async()=>{
          send(true);
          try{
            await request({kind:"archive",threadId,revision},AbortSignal.timeout(12000),denyAccess);
            page(-1);retry(n=>n+1);
          }catch{fail(true);}finally{send(false);}
        }}>{sending?"Requesting import…":data.state==="failed"?"Retry import":"Import message history"}</button>}
      {data.page && <div className="max-h-[55vh] space-y-3 overflow-y-auto" key={cursor}>
        {data.page.messages.map(m=><article key={m.position} className="space-y-1 rounded-xl bg-form-surface p-3">
          <h4 className="font-medium">#{m.position} · {{owner:"Owner",assistant:"Assistant",agent:"Agent message",system:"System"}[m.role]}</h4>
          <p className="whitespace-pre-wrap">{m.text}</p>
        </article>)}
      </div>}
      <div className="flex gap-4">
        {cursor!==-1 && <button className="underline" onClick={()=>page(-1)}>First messages</button>}
        {data.page?.next!=null && <button className="underline" onClick={()=>page(data.page!.next!)}>Next messages</button>}
      </div>
    </details>}
  </section>;
}
