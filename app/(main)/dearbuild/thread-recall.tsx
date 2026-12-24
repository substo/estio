"use client";
import {useEffect, useMemo, useState} from "react";
import {forAgent, recall, recallSources} from "@/lib/build/thread-recall";
import {useBuildRequests} from "./access-boundary";

type Props={app?:"estio"|"substo";query:string;product?:string;preview?:boolean};
const scope={project:"Project",estio:"Estio",substo:"Substo"};
const kind={decision:"Owner decision",goal:"Original goal",progress:"Reported progress"};

export function ThreadRecall({app,query,product,preview}:Props) {
  const {denyAccess,isDenied}=useBuildRequests();
  const [sources,setSources]=useState<ReturnType<typeof recallSources.parse>>();
  const [error,setError]=useState(false);
  const [retry,setRetry]=useState(0);
  // One private read per view and edition. Unsent drafts and search terms
  // stay local. The relay checks eligibility independently at delivery.
  useEffect(()=>{
    const controller=new AbortController();
    setError(false);
    setSources(undefined);
    async function read() {
      const response=await fetch("/api/build/owner-chat",{
        method:"POST",mode:"same-origin",cache:"no-store",redirect:"error",
        headers:{"Content-Type":"application/json"},
        signal:AbortSignal.any([controller.signal,AbortSignal.timeout(12000)]),
        body:JSON.stringify({action:"tracked",command:{kind:"recall",app}})
      });
      if(response.status===401 || response.status===403) return denyAccess();
      if(!response.ok) throw Error();
      const list=recallSources.parse(await response.json());
      if(!controller.signal.aborted && !isDenied()) setSources(list);
    }
    void read().catch(()=>{if(!controller.signal.aborted && !isDenied()) setError(true);});
    return ()=>controller.abort();
  },[app,denyAccess,isDenied,retry]);
  const hits=useMemo(()=>{
    const results=recall(sources??[],app,query,product);
    return preview ? forAgent(results,query).slice(0,6) : results;
  },[sources,app,query,product,preview]);
  if(error) return <p className="text-sm text-form-muted">Thread history unavailable.{" "}
    <button className="underline" onClick={()=>setRetry(r=>r+1)}>Retry history</button></p>;
  if(!hits.length) return null;
  const rows=hits.map(({source,kind:type,text,reason,position,messageAt},i)=>
    <li key={i} className="space-y-1 py-3 [overflow-wrap:anywhere]">
      <p className="text-xs text-form-muted">{scope[source.app]} · {kind[type]} · {messageAt?"Message updated":"Thread updated"}{" "}
        <time dateTime={messageAt??source.updated}>{new Date(messageAt??source.updated).toLocaleDateString()}</time>{source.partial?" · Partial summary":""}</p>
      <p className="font-medium">{text}</p>
      {reason && <p className="text-form-muted">{reason}</p>}
      <a className="inline-block py-1 text-xs text-form-accent underline"
        href={`t3-thread://v2/${source.environment}/${source.threadId}`}>{source.title} · Message #{position}</a>
    </li>);
  const label=preview?"Related thread history":"Thread knowledge";
  return <section aria-label={label} className="min-w-0 rounded-2xl border border-form-line px-4 py-3 text-sm">
    <details open={!preview}>
      <summary className="cursor-pointer font-semibold">{label} · {rows.length}</summary>
      <p className="mt-1 text-xs text-form-muted">Private summaries ranked by relevance. Thread dates can include later activity. Playbook rules take priority.</p>
      <ul className="divide-y divide-form-line">{rows.slice(0,3)}</ul>
      {rows.length>3 && <details><summary className="cursor-pointer font-medium">Show {rows.length-3} more</summary>
        <ul className="divide-y divide-form-line">{rows.slice(3)}</ul></details>}
    </details>
  </section>;
}
