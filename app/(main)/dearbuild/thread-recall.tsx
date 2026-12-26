"use client";
import {useEffect, useMemo, useState} from "react";
import {identityLabel, featureOutcomes, type FeatureOutcome, forAgentOutcomes, forAgent, recall, recallSources} from "@/lib/build/thread-recall";
import {useBuildRequests} from "./access-boundary";

import {ArchitectureView} from "./architecture-view";
import type {LookupProduct} from "./owner-lookup-read";

type Props={
  app?:"estio"|"substo";query:string;product?:string;preview?:boolean;
  productId?:string;sourceThread?:string;products?:LookupProduct[];openProduct?:(item:LookupProduct)=>void
};
const scope={project:"Project",estio:"Estio",substo:"Substo"};
const kind={decision:"Owner decision",goal:"Original goal",progress:"Reported progress"};

export function ThreadRecall({app,query,product,preview,productId,sourceThread,products,openProduct}:Props) {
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
  const {topics,hits,pending}=useMemo(()=>{
    const list=sources??[];
    // A Work link identifies a source. Consolidate across all eligible
    // threads first so a correction in a different thread remains visible.
    const all=featureOutcomes(list,app,sourceThread?"":query,product,productId);
    const topics=sourceThread ? all.filter(o=>[...o.citations,...o.history].some(h=>h.source.threadId===sourceThread)) : all;
    if (preview && topics.length) return {topics:forAgentOutcomes(topics,query),hits:[]};
    const legacy=list.filter(s=>!s.outcomes?.length && (!sourceThread || sourceThread===s.threadId));
    const results=recall(legacy,app,query,product);
    const eligible=preview ? forAgent(results,query) : results;
    const pending=preview && eligible.some(({source})=>source.decisions.length+source.stages.length+1>6);
    return {topics,hits:pending?[]:preview?eligible.slice(0,6):eligible,pending};
  },[sources,app,query,product,preview,sourceThread,productId]);
  if(error) return <p className="text-sm text-form-muted">Thread history unavailable.{" "}
    <button className="underline" onClick={()=>setRetry(r=>r+1)}>Retry history</button></p>;
  if(pending) return <p className="text-sm text-form-muted">Earlier history needs feature analysis before Ask AI can use it.</p>;
  if(!hits.length && !topics.length) return sourceThread && sources ?
    <p role="status">No current analysis for this thread in this view. Check its status in Work.</p> : null;
  const label=preview?"Related thread history":"Thread knowledge";
  const browse=!query && !productId && !sourceThread;
  const expanded=!preview && !browse;
  return <>
    {!!topics.length && <section aria-label="Feature outcomes" className="min-w-0 rounded-2xl border border-form-line px-4 py-2 text-sm">
      <details open={expanded} key={JSON.stringify([expanded,sourceThread,productId])}>
        <summary className="cursor-pointer py-2 font-semibold">{preview?"Related feature outcomes":"Feature outcomes"} · {topics.length}</summary>
        <p className="pb-2 text-xs text-form-muted">AI summaries from Work. Playbook rules take priority. Deployment reports need independent verification.</p>
        <OutcomeGroups key={JSON.stringify([app,sourceThread,productId,query])} topics={topics}
          browse={browse} products={products} openProduct={openProduct} preview={preview}/>
      </details>
    </section>}
    {!!hits.length && <section aria-label={label} className="min-w-0 rounded-2xl border border-form-line px-4 py-3 text-sm">
      <details open={!preview && !topics.length}>
        <summary className="cursor-pointer font-semibold">{label} · {hits.length}</summary>
        <p className="mt-1 text-xs text-form-muted">These older excerpts have no consolidated outcome yet. They may describe earlier decisions. Check Work → Settled thread history for progress.</p>
        <Evidence rows={hits.slice(0,3)}/>
        {hits.length>3 && <details><summary className="cursor-pointer py-2 font-medium">Show {hits.length-3} more</summary>
          <Evidence rows={hits.slice(3)}/></details>}
      </details>
    </section>}
  </>;
}

type EvidenceRow=ReturnType<typeof recall>[number];
function Citation({row}:{row:EvidenceRow}) {
  const {source,position}=row;
  return <a className="inline-block py-1 text-xs text-form-accent underline"
    href={`t3-thread://v2/${source.environment}/${source.threadId}`}>{source.title} · Message #{position}</a>;
}

function Evidence({rows}:{rows:EvidenceRow[]}) {
  return <ul className="divide-y divide-form-line">{rows.map((row,i)=>{
    const {source,kind:type,text,reason,messageAt}=row;
    return <li key={i} className="space-y-1 py-3 [overflow-wrap:anywhere]">
      <p className="text-xs text-form-muted">{scope[source.app]} · {kind[type]} · {messageAt?"Message updated":"Thread updated"}{" "}
        <time dateTime={messageAt??source.updated}>{new Date(messageAt??source.updated).toLocaleDateString()}</time>{source.partial?" · Partial summary":""}</p>
      <p>{text}</p>
      {reason && <p className="text-form-muted">{reason}</p>}
      <Citation row={row}/>
    </li>;
  })}</ul>;
}

const edition={both:"Estio and Substo",unknown:"Edition unclear",estio:"Estio",substo:"Substo"};
const statusLabel={idea:"Idea",implemented:"Implementation reported",deployed:"Reported live",planned:"Planned",uncertain:"Needs review"};
const lanes={implemented:"Current",deployed:"Current",planned:"Next",idea:"Ideas",uncertain:"Needs review"} as const;
function OutcomeGroups({topics,browse,products,openProduct,preview}:Pick<Props,"products"|"openProduct"|"preview"> & {
  topics:FeatureOutcome[];browse:boolean;
}) {
  const [filter,setFilter]=useState("All");
  const groups=new Map<string,FeatureOutcome[]>();
  const counts=new Map<string,number>();
  for(const item of topics) {
    const lane=lanes[item.status];
    counts.set(lane,(counts.get(lane)??0)+1);
    if(filter!=="All" && lane!==filter) continue;
    // The topic key ends with the aspect. Group by verified edition and
    // feature only. Never infer identity from a thread title or page.
    const key=JSON.stringify([item.app,item.featureId??[identityLabel(item.area),identityLabel(item.feature)]]);
    const rows=groups.get(key)??[];
    rows.push(item);
    groups.set(key,rows);
  }
  return <>
    {!preview && counts.size>1 && <div role="group" aria-label="Filter feature outcomes" className="flex flex-wrap gap-1 pb-2">
      {["All","Current","Next","Ideas","Needs review"].filter(k=>k==="All"||counts.has(k)).map(k=>
        <button key={k} type="button" aria-pressed={filter===k} className="min-h-10 rounded-full px-3 text-xs font-medium aria-pressed:bg-form-soft aria-pressed:text-form-accent"
          onClick={()=>setFilter(k)}>{k} · {counts.get(k)??topics.length}</button>)}
    </div>}
    <div className="divide-y divide-form-line">
      {Array.from(groups,([key,rows])=>{
        const item=rows[0];
        const match=products?.find(p=>p.id===item.featureId && (p.app==="both" || item.app==="project" || p.app===item.app));
        return <div key={filter+"/"+key} className="py-1 [overflow-wrap:anywhere]">
          <h4 className="pt-2 font-semibold">{match?.primaryArea??item.area} → {match?.name??item.feature}</h4>
          {rows.map(o=><OutcomeCard key={o.key} outcome={o}
            initial={!browse && (filter==="All"?topics.slice(0,2).includes(o):rows[0]===o)}
            products={products} openProduct={openProduct}/>)}
        </div>;
      })}
    </div>
  </>;
}

function OutcomeCard({outcome:o,initial,products,openProduct}:Pick<Props,"products"|"openProduct"> & {
  outcome:FeatureOutcome;initial:boolean;
}) {
  const [expanded,setExpanded]=useState(initial);
  const [history,showHistory]=useState(false);
  const match=products?.find(p=>p.kind==="feature" && p.id===o.featureId && (p.app==="both" || o.app==="project" || p.app===o.app));
  return <details open={expanded} onToggle={e=>setExpanded(e.currentTarget.open)} className="py-2 [overflow-wrap:anywhere]">
    <summary className="cursor-pointer py-1 font-medium">
      {o.topic}
      <span className="mt-1 block text-xs font-normal text-form-muted">
        {lanes[o.status]} · {edition[o.edition]}{!o.featureId && " · Discovered"}
      </span>
    </summary>
    {expanded && <div className="space-y-2 py-2">
      <p className={o.status==="uncertain"?"text-sm font-medium text-form-notice":"text-xs font-medium text-form-muted"}>
        {statusLabel[o.status]} · {scope[o.app]} evidence{o.citations.some(c=>c.source.partial) && " · Partial evidence"}
      </p>
      {o.paragraphs.map((text,i)=><p key={i} className="text-base leading-relaxed">{text}</p>)}
      {!!o.screens.length && <p className="text-sm">Pages · {o.screens.join(" · ")}</p>}
      {!!o.pages.length && <p className="text-xs text-form-muted">Reported pages · {o.pages.join(" · ")}</p>}
      {products && <div className="flex flex-wrap items-center gap-3">
        {(o.pages.length>0 || o.screens.length>0 || o.featureId) && <ArchitectureView products={products} topic={o}/>}
        {match && openProduct && <button className="py-2 text-form-accent underline" onClick={()=>openProduct(match)}>Open {match.name}</button>}
      </div>}
      <details onToggle={e=>showHistory(e.currentTarget.open)}>
        <summary className="cursor-pointer py-2 text-sm font-medium">Sources and history</summary>
        {history && <>
          <ul>{o.citations.map((row,i)=><li key={i}><Citation row={row}/></li>)}</ul>
          {!!o.history.length && <>
            <h4 className="mt-2 border-t border-form-line pt-3 font-medium">Earlier and related evidence</h4>
            <Evidence rows={o.history}/>
          </>}
        </>}
      </details>
    </div>}
  </details>;
}
