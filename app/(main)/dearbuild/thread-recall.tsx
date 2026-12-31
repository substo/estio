"use client";
import {rootHeader} from "@/lib/build/thread-identity";
import {useEffect, useMemo, useState} from "react";
import {singleTopic,matchingTasks, memoryResponse, taskRecallHeader, type PublishedTask, identityLabel, featureOutcomes, type FeatureOutcome, forAgentOutcomes, summaryContext, summaryForAgent, recall, recallSources} from "@/lib/build/thread-recall";
import {useBuildRequests} from "./access-boundary";
import {importCheckHeader, importResult, importUnavailable, matchesImport} from "@/lib/build/isolated-import";

import {PageFeature} from "./page-feature";
import {ArchitectureView} from "./architecture-view";
import type {LookupProduct} from "./owner-lookup-read";

type Props={
  showEmpty?:boolean;
  confirmPage?:(id:string)=>void;
  app?:"estio"|"substo";query:string;product?:string;preview?:boolean;
  productId?:string;productRevision?:number;sourceThread?:string;products?:LookupProduct[];openProduct?:(item:LookupProduct)=>void
};
const scope={project:"Project",estio:"Estio",substo:"Substo"};
const kind={decision:"Owner decision",goal:"Original goal",progress:"Reported progress"};

export function ThreadRecall({showEmpty,confirmPage,app,query,product,preview,productId,productRevision,sourceThread,products,openProduct}:Props) {
  const {denyAccess,isDenied}=useBuildRequests();
  const [memory,setMemory]=useState<ReturnType<typeof memoryResponse.parse>>();
  const sources=memory?.sources;
  const [error,setError]=useState(false);
  const [retry,setRetry]=useState(0);
  const includeImport=!!app && !sourceThread && matchesImport(productId,productRevision);
  const check=includeImport && memory?.importCheck?.app===app ? memory?.importCheck : undefined;
  useEffect(()=>{
    if(!includeImport) return;
    const refresh=()=>{
      setMemory(undefined);
      if(document.visibilityState==="visible") setRetry(n=>n+1);
    };
    document.addEventListener("visibilitychange",refresh);
    return ()=>document.removeEventListener("visibilitychange",refresh);
  },[includeImport]);
  // One private read per view and edition. Unsent drafts and search terms
  // stay local. The relay checks eligibility independently at delivery.
  useEffect(()=>{
    const controller=new AbortController();
    setError(false);
    setMemory(undefined);
    async function read() {
      const response=await fetch("/api/build/owner-chat",{
        method:"POST",mode:"same-origin",cache:"no-store",redirect:"error",
        headers:{[rootHeader]:"v1","Content-Type":"application/json",[taskRecallHeader]:preview?"v2":"v3",...(includeImport?{[importCheckHeader]:"v2"}:{})},
        signal:AbortSignal.any([controller.signal,AbortSignal.timeout(12000)]),
        body:JSON.stringify({action:"tracked",command:{kind:"recall",app}})
      });
      if(response.status===401 || response.status===403) return denyAccess();
      if(!response.ok) throw Error();
      const body=await response.json();
      const list=Array.isArray(body)?{sources:recallSources.parse(body),tasks:[]}:memoryResponse.parse(body);
      if(!controller.signal.aborted && !isDenied()) setMemory(list);
    }
    void read().catch(()=>{if(!controller.signal.aborted && !isDenied()) setError(true);});
    return ()=>controller.abort();
  },[app,denyAccess,isDenied,retry,includeImport,preview]);
  const reports=useMemo(()=>sourceThread?[]:matchingTasks(memory?.tasks??[],app,query,productId),
    [memory,app,query,productId,sourceThread]);
  const [detail,setDetail]=useState<{key:string;search:string}>();
  const search=JSON.stringify([app,sourceThread,productId,query]);
  const active=detail?.search===search?detail.key:undefined;
  useEffect(()=>setDetail(undefined),[search]);
  const {topics,hits,pending}=useMemo(()=>{
    const list=sources??[];
    // A Work link identifies a source. Consolidate across all eligible
    // threads first so a correction in a different thread remains visible.
    const all=featureOutcomes(list,app,sourceThread || active?"":query,product,productId,preview?reports:undefined);
    if(active) return {topics:all.filter(item=>featureKey(item)===active),hits:[]};
    const topics=sourceThread ? all.filter(o=>[...o.citations,...o.history].some(h=>h.source.threadId===sourceThread)) : all;
    if (preview && topics.length) return {topics:forAgentOutcomes(topics,query),hits:[]};
    const legacy=productId?[]:list.filter(s=>!s.outcomes?.length && (!sourceThread || sourceThread===s.threadId));
    const results=recall(legacy,app,query,product,!!preview && reports.length>0);
    if(!preview) return {topics,hits:summaryContext(results)};
    const evidence=summaryForAgent(results,query,3200);
    return {topics,hits:evidence.hits,pending:evidence.warning};
  },[sources,app,query,product,preview,sourceThread,productId,reports,active]);
  if(error) return <p className="text-sm text-form-muted">Thread history unavailable.{" "}
    <button className="underline" onClick={()=>setRetry(r=>r+1)}>Retry history</button></p>;

  if(!check && !pending && !reports.length && !hits.length && !topics.length) {
    if(sourceThread && sources) return <p role="status">No current analysis for this thread in this view. Check its status in Work.</p>;
    if(showEmpty) return <p role="status">{sources ? "No matching products or decisions in this view." : "Checking related decisions…"}</p>;
    return null;
  }
  const label=preview?"Related thread history":"Thread knowledge";
  const browse=!query && !productId && !sourceThread && !active;
  const expanded=!preview && !browse;
  return <>
    {check && <section aria-label={check.commit?"Isolated import check":"Import result unavailable"} className="min-w-0 rounded-2xl border border-form-line px-4 py-3 text-sm [overflow-wrap:anywhere]">
      {check.commit ? <>
        <strong>Isolated import check · {check.commit}</strong>
        <p>{importResult}</p>
        <p className="text-form-muted">Simulated database and metadata. Live behavior needs a separate check.</p>
      </> : <p role="status">{importUnavailable}</p>}
      <button type="button" className="py-2 text-form-accent underline" onClick={()=>{setMemory(undefined);setRetry(n=>n+1);}}>Recheck build</button>
    </section>}
    {pending && <p role="status" className="text-sm text-form-muted">{pending}</p>}
    {active && <button autoFocus type="button" className="py-2 text-sm text-form-accent underline" onClick={()=>setDetail(undefined)}>Back to matching topics</button>}
    {!!topics.length && <section aria-label="Feature outcomes" className="min-w-0 rounded-2xl border border-form-line px-4 py-2 text-sm">
      <details open={expanded} key={JSON.stringify([expanded,sourceThread,productId])}>
        <summary className="cursor-pointer py-2 font-semibold">{preview?"Related feature outcomes":"Feature outcomes"} · {topics.length}</summary>
        <p className="pb-2 text-xs text-form-muted">AI summaries from Work. Playbook rules take priority. Deployment reports need independent verification.</p>
        <OutcomeGroups confirmPage={confirmPage} key={JSON.stringify([search,active])} topics={topics}
          inspect={!active && !browse && !preview && !productId?key=>setDetail({search,key}):undefined}
          browse={browse} products={products} openProduct={openProduct} preview={preview}/>
      </details>
    </section>}
    {!active && !!reports.length && <TaskReports rows={reports} preview={preview} browse={browse}
      products={products} openProduct={openProduct}/>}
    {!!hits.length && <section aria-label={label} className="min-w-0 rounded-2xl border border-form-line px-4 py-3 text-sm">
      <details open={!preview && !topics.length}>
        <summary className="cursor-pointer font-semibold">{label} · {hits.length}</summary>
        <p className="mt-1 text-xs text-form-muted">These excerpts have no confirmed feature link. Check later messages for corrections. Approved Playbook rules take priority.</p>
        <Evidence rows={hits.slice(0,3)}/>
        {hits.length>3 && <details><summary className="cursor-pointer py-2 font-medium">Show {hits.length-3} more</summary>
          <Evidence rows={hits.slice(3)}/></details>}
      </details>
    </section>}
  </>;
}

function TaskReports({rows,preview,browse,products,openProduct}:Pick<Props,"products"|"openProduct"|"preview"> & {
  rows:PublishedTask[];browse:boolean;
}){
  const [all,showAll]=useState(false);
  const title=preview?"Related published tasks":"Published task reports";
  return <section aria-label={title} className="min-w-0 rounded-2xl border border-form-line px-4 py-2 text-sm">
    <details open={!preview && !browse}>
      <summary className="cursor-pointer py-2 font-semibold">{title} · {rows.length}</summary>
      <p className="text-xs text-form-muted">These edits are in the release at the last check. Later work can change their behavior.</p>
      <ul className="divide-y divide-form-line">{rows.slice(0,all?rows.length:3).map(row=>{
        const item=products?.find(p=>p.id===row.id && p.revision===row.revision && (p.app==="both"||p.app===row.app));
        return <li key={[row.app,row.id,row.commit].join("/")} className="space-y-1 py-3 [overflow-wrap:anywhere]">
          <p className="text-xs text-form-muted">{scope[row.app]} · {row.area} → {row.feature}</p>
          <p className="font-semibold">{row.what}</p>
          <p>{row.how} {row.why}</p>
          <p className="text-xs text-form-muted">Started {new Date(row.at).toLocaleDateString()} · Commit {row.commit}</p>
          {item && openProduct && <button type="button" className="min-h-10 text-form-accent underline" onClick={()=>openProduct(item)}>Open {item.name}</button>}
        </li>;
      })}</ul>
      {rows.length>3 && <button type="button" className="min-h-10 underline" onClick={()=>showAll(v=>!v)}>{all?"Show first three":"Show all reports"}</button>}
    </details>
  </section>;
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
      <p className="text-xs text-form-muted">{row.related && "Same thread · "}{scope[source.app]} · {kind[type]} · {messageAt?"Message updated":"Thread updated"}{" "}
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
function featureKey(item:FeatureOutcome){
  // The same screen can support independent features. Preserve area and
  // evidence scope even when two topics link to the same URL.
  return JSON.stringify([item.app,item.featureId??[identityLabel(item.area),identityLabel(item.feature)]]);
}
function OutcomeGroups({confirmPage,topics,browse,products,openProduct,preview,inspect}:Pick<Props,"confirmPage"|"products"|"openProduct"|"preview"> & {
  topics:FeatureOutcome[];browse:boolean;inspect?:(key:string)=>void;
}) {
  const [filter,setFilter]=useState("All");
  const questions=new Map<string,EvidenceRow>();
  if(!preview) for(const topic of topics) for(const citation of topic.citations) {
    const {source}=citation;
    if(!singleTopic(source)) continue;
    for(const question of source.questions??[]) {
      const key=JSON.stringify([source.environment,source.threadId,question.position,question.text]);
      questions.set(key,{...citation,position:question.position,text:question.text});
    }
  }
  const groups=new Map<string,FeatureOutcome[]>();
  const counts=new Map<string,number>();
  for(const item of topics) {
    const lane=lanes[item.status];
    counts.set(lane,(counts.get(lane)??0)+1);
    if(filter!=="All" && lane!==filter) continue;
    // The topic key ends with the aspect. Group by verified edition and
    // feature only. Never infer identity from a thread title or page.
    const key=featureKey(item);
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
    {questions.size>0 && filter==="All" && <details className="border-b border-form-line py-2">
      <summary className="cursor-pointer py-2 font-medium">Open questions · {questions.size}</summary>
      <p className="text-xs text-form-muted">These questions were open in the cited reports. Check later decisions before acting.</p>
      {[...questions].map(([key,row])=><div key={key} className="py-2 [overflow-wrap:anywhere]">
        <p className="text-xs text-form-muted">{singleTopic(row.source)?.feature} · {singleTopic(row.source)?.topic}</p>
        <p>{row.text}</p><Citation row={row}/>
      </div>)}
    </details>}
    <div className="divide-y divide-form-line">
      {Array.from(groups,([key,rows])=>{
        const item=rows[0];
        const match=products?.find(p=>p.id===item.featureId && (p.app==="both" || item.app==="project" || p.app===item.app));
        return <div key={filter+"/"+key} className="py-1 [overflow-wrap:anywhere]">
          <h4 className="pt-2 font-semibold">{match?.primaryArea??item.area} → {match?.name??item.feature}</h4>
          {inspect && !match && <button type="button" className="py-2 text-sm text-form-accent underline"
            onClick={()=>inspect(key)}>All topics for {item.feature}</button>}
          {rows.map(o=><OutcomeCard confirmPage={confirmPage} key={o.key} outcome={o}
            initial={!browse && (filter==="All"?topics.slice(0,2).includes(o):rows[0]===o)}
            products={products} openProduct={openProduct}/>)}
        </div>;
      })}
    </div>
  </>;
}

function OutcomeCard({confirmPage,outcome:o,initial,products,openProduct}:Pick<Props,"confirmPage"|"products"|"openProduct"> & {
  outcome:FeatureOutcome;initial:boolean;
}) {
  const [expanded,setExpanded]=useState(initial);
  const [history,showHistory]=useState(false);
  const match=products?.find(p=>p.kind==="feature" && p.id===o.featureId && (p.app==="both" || o.app==="project" || p.app===o.app));
  return <details open={expanded} onToggle={e=>setExpanded(e.currentTarget.open)} className="py-2 [overflow-wrap:anywhere]">
    <summary className="cursor-pointer py-1 font-medium">
      {o.topic}
      <span className="mt-1 block text-xs font-normal text-form-muted">
        {lanes[o.status]} · {edition[o.edition]}{!o.featureId && (o.featurePage?" · Page linked":" · Discovered")}
      </span>
    </summary>
    {expanded && <div className="space-y-2 py-2">
      <p className={o.status==="uncertain"?"text-sm font-medium text-form-notice":"text-xs font-medium text-form-muted"}>
        {statusLabel[o.status]} · {scope[o.app]} evidence{o.citations.some(c=>c.source.partial) && " · Partial evidence"}
      </p>
      {o.paragraphs.map((text,i)=><p key={i} className="text-base leading-relaxed">{text}</p>)}
      {o.featurePage && <p className="text-sm">Page in this build · {o.featurePage}</p>}
      {!o.featurePage && !!o.screens.length && <p className="text-sm">Pages · {o.screens.join(" · ")}</p>}
      {!o.featurePage && !!o.pages.length && <p className="text-xs text-form-muted">Reported pages · {o.pages.join(" · ")}</p>}
      {products && <div className="flex flex-wrap items-center gap-3">
        {(o.pages.length>0 || o.screens.length>0 || o.featureId) && <ArchitectureView products={products} topic={o}/>}
        {match && openProduct && <button className="py-2 text-form-accent underline" onClick={()=>openProduct(match)}>Open {match.name}</button>}
      </div>}
      {confirmPage && !match && <PageFeature outcome={o} refresh={confirmPage}/>}
      <details onToggle={e=>showHistory(e.currentTarget.open)}>
        <summary className="cursor-pointer py-2 text-sm font-medium">Sources and history</summary>
        {history && <>
          <ul>{o.citations.map((row,i)=><li key={i}>
            {row.replacement && <p className="text-sm">Reported replacement · {row.replacement.previous.join(", ")} → {row.replacement.current}</p>}
            <Citation row={row}/>
          </li>)}</ul>
          {!!o.history.length && <>
            <h4 className="mt-2 border-t border-form-line pt-3 font-medium">Earlier and related evidence</h4>
            <Evidence rows={o.history}/>
          </>}
        </>}
      </details>
    </div>}
  </details>;
}
