"use client";
import {ConversationLinks} from "./conversation-links";
import {conversationLink,destination,pastedDestination} from "@/lib/build/conversation-links";
import {queueLabels,type QueueState} from "@/lib/build/thread-queue";
import {externalId,parseThreadLink} from "@/lib/build/thread-identity";
import {useEffect,useRef,useState,type ReactNode} from "react";
import {Columns3,List,Search,RefreshCw,Import} from "lucide-react";
import {WorkTask} from "./work-task";

const lanes={attention:"Needs you",progress:"In progress",blockers:"Blocked",results:"Done"};
const knowledgeLabels={outcomes:"With outcomes",outside:"Outside edition",summary:"Summary only",waiting:"Waiting for updates",failed:"Analysis failed"};
export type WorkRow={
  id:string; title:string; at:string; lane:keyof typeof lanes; status:string;
  settled?:boolean; queue?:QueueState; settledKnowledge?:keyof typeof knowledgeLabels;
  taskApp?:"estio"|"substo";
  exitDeliveryReview?:()=>void;
  detail?:boolean; report?:string; summary?:string; search?:string; open?:()=>void; pending?:boolean; source:"T3 Code"|"DearBuild"|"Build"; content:ReactNode;
};

const tone={attention:"bg-form-tile-blue text-form-accent",progress:"bg-form-soft text-form-muted",
  blockers:"bg-form-notice-bg text-form-notice",results:"bg-form-added-bg text-form-added-text"};
const time=new Intl.DateTimeFormat(undefined,{month:"short",day:"numeric",hour:"numeric",minute:"2-digit"});

export type T3Controls={
  importThread:(value:string)=>Promise<boolean|undefined>;busy:boolean;refresh:()=>void;locked:boolean;
};
const keyFor=(row:WorkRow)=>row.source+":"+row.id;
export function WorkPipeline({rows,toolbar,leave,t3,deployments}:{deployments?:ReactNode;t3?:T3Controls;rows:WorkRow[];toolbar:ReactNode;leave?:()=>void}){
  const [missing,setMissing]=useState("");
  const [importValue,setImportValue]=useState<string>();
  const trigger=useRef<HTMLButtonElement>(null);
  const [selected,select]=useState(()=>{
    const review=rows.find(r=>r.exitDeliveryReview);
    return review?keyFor(review):undefined;
  });
  useEffect(()=>{
    const follow=()=>{
      const target=destination(location.hash);
      if(target?.view!=="work"){setMissing("");return;}
      const found=rows.find(r=>r.id===target.id && r.source===(target.source==="chat"?"DearBuild":"T3 Code") && (r.detail||r.taskApp||r.exitDeliveryReview));
      setMissing(!found && target.source==="t3"?target.id:"");
      select(found?keyFor(found):undefined);
    };
    follow();
    const changed=()=>{
      leave?.();
      if(location.hash==="#!work"){setMissing("");select(undefined);}
      else follow();
    };
    window.addEventListener("hashchange",changed);
    return ()=>window.removeEventListener("hashchange",changed);
  },[rows,leave]);
  const current=selected?rows.find(r=>keyFor(r)===selected&&(r.detail||r.taskApp||r.exitDeliveryReview)):undefined;
  const currentId=current?.id;
  const opener=useRef<HTMLElement|null>(null);
  const title=useRef<HTMLHeadingElement>(null);
  const search=useRef<HTMLInputElement>(null);
  useEffect(()=>{
    if(currentId) {
      title.current?.focus({preventScroll:true});
      title.current?.closest("section")?.scrollIntoView({block:"start"});
    } else if(selected) select(undefined);
    else if(opener.current) {
      (opener.current.isConnected?opener.current:search.current)?.focus();
      opener.current=null;
    }
  },[selected,currentId]);
  const [includeSettled,showSettled]=useState(false);
  const [queue,setQueue]=useState<QueueState>();
  const [board,setBoard]=useState(false);
  const [query,setQuery]=useState("");
  const [lane,setLane]=useState("");
  const [source,setSource]=useState("");
  const [sort,setSort]=useState("latest");
  const order=Object.keys(lanes) as (keyof typeof lanes)[];
  const settled=rows.filter(r=>r.settledKnowledge);
  const t3Link=parseThreadLink(query.trim());
  const pasted=t3Link?.threadId??externalId.safeParse(query.trim()).data;
  const needle=(pasted??query.trim()).toLowerCase();
  const pastedRecord=query.trim() && typeof window!=="undefined" ? pastedDestination(query,window.location.origin):undefined;
  const counts=new Map<QueueState,number>();
  for(const row of rows) if(row.queue) counts.set(row.queue,(counts.get(row.queue)??0)+1);
  // Explicit searches and queue counts cover history, even on a fresh page.
  const historyRequested=!!queue || !!needle || source==="settled" || Object.hasOwn(knowledgeLabels,source);
  const visible=rows.filter(r=>(!r.settled || includeSettled || historyRequested) && (!queue||r.queue===queue)&&(!lane||r.lane===lane)&&(!source||source===r.source||source===r.settledKnowledge||
    (source==="settled" && r.settledKnowledge))&&
    (t3Link ? r.source==="T3 Code" && r.id===t3Link.threadId : pastedRecord ? r.id===pastedRecord.id && r.source===(pastedRecord.source==="t3"?"T3 Code":"DearBuild") :
      (r.title+" "+r.status+" "+r.id+" "+(r.search??"")).toLowerCase().includes(needle)))
    .sort((a,b)=>(sort==="status"?order.indexOf(a.lane)-order.indexOf(b.lane):0)||
      Date.parse(b.at)-Date.parse(a.at)||a.id.localeCompare(b.id));
  const field="rounded-lg bg-form-soft px-2 py-2 text-sm";
  function label(t:WorkRow){
    return <span className={board?"block space-y-2":"flex flex-wrap items-center gap-x-4 gap-y-1"}>
      <span className="block min-w-0 flex-1 basis-64 font-medium"><span className="line-clamp-2">{t.title}</span>
        {t.report && <span className="mt-1 line-clamp-2 text-xs font-normal text-form-muted">Reported · {t.report}</span>}
      </span>
      <span className={"inline-block rounded-md px-2 py-1 text-xs "+tone[t.lane]}>{t.status}</span>
      <span className="flex flex-wrap gap-1 text-xs text-form-muted">{t.source} · {t.summary && t.summary+" · "}<time dateTime={t.at}>{time.format(new Date(t.at))}</time></span>
    </span>;
  }
  return <section aria-label="Active tasks" className="min-w-0 space-y-3">
    {current&&<section data-thread-detail="" aria-label="Thread overview" key={keyFor(current)} className="mx-auto max-w-5xl scroll-mt-32 space-y-3 text-sm [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-x-3">
      <button className="min-h-10 font-medium text-form-accent" onClick={()=>{
        if(current.exitDeliveryReview){opener.current=search.current;current.exitDeliveryReview();}
        if(destination(location.hash)?.view==="work") location.hash="#!work";
        leave?.();select(undefined);
      }}>← Back to Work</button>
      {(current.source==="T3 Code" || current.source==="DearBuild") &&
        <ConversationLinks key={current.id} source={current.source==="T3 Code"?"t3":"chat"} view="work" id={current.id}/>}
      </div>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h2 tabIndex={-1} ref={title} className="min-w-0 max-w-full text-xl font-semibold focus:outline-none">{current.title}</h2>
        {current.source!=="T3 Code" && <span className={"rounded-md px-2 py-1 "+tone[current.lane]}>{current.status}</span>}
      </div>
      {current.content}
      {current.taskApp && <WorkTask key={current.taskApp+current.at} id={current.id} app={current.taskApp}/>}
    </section>}
    <div hidden={!!current} className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="fm-title fm-title--compact">Work <span className="text-sm font-normal text-form-muted">{visible.length}</span></h2>
      <div role="group" aria-label="Work layout" className="flex rounded-xl bg-form-soft p-1 text-sm">
        {[List,Columns3].map((Icon,i)=><button key={i} type="button" aria-pressed={board===!!i}
          className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 aria-pressed:bg-form-surface aria-pressed:shadow-sm"
          onClick={()=>setBoard(!!i)}><Icon aria-hidden size={15}/>{i?"Board":"List"}</button>)}
      </div>
    </div>
    {deployments}
    <div className="flex flex-wrap gap-2">
      <label className="flex min-w-0 flex-auto items-center gap-2 rounded-lg bg-form-soft px-3">
        <Search aria-hidden size={16}/><input ref={search} aria-label="Find a thread" type="search" placeholder="Search titles, decisions or T3 links"
          className="min-w-0 flex-1 bg-transparent py-2 text-sm" value={query} onChange={e=>setQuery(e.target.value)}/>
      </label>
      <select aria-label="Work status" className={field} value={lane} onChange={e=>setLane(e.target.value)}>
        <option value="">All statuses</option>{order.map(key=><option key={key} value={key}>{lanes[key]}</option>)}
      </select>
      <select aria-label="Work source" className={field} value={source} onChange={e=>setSource(e.target.value)}>
        <option value="">All sources</option><option>DearBuild</option><option>T3 Code</option><option>Build</option>
        {(settled.length>0 || source==="settled" || Object.hasOwn(knowledgeLabels,source)) &&
          <optgroup label="Settled T3 threads">
            <option value="settled">All settled ({settled.length})</option>
            {Object.entries(knowledgeLabels).map(([key,label])=>
              <option key={key} value={key}>{label} ({settled.filter(r=>r.settledKnowledge===key).length})</option>)}
          </optgroup>}
      </select>
      {!board&&<select aria-label="Order work" className={field} value={sort} onChange={e=>setSort(e.target.value)}>
        <option value="latest">Latest first</option><option value="status">By status</option></select>}
    </div>
    {(rows.some(r=>r.settled)||includeSettled) && (historyRequested ?
      <p className="text-xs text-form-muted">Results include settled threads.</p> :
      <label className="inline-flex items-center gap-2 py-1 text-sm">
        <input type="checkbox" checked={includeSettled} onChange={e=>showSettled(e.target.checked)}/>Show settled
      </label>)}
    {(counts.size>0 || queue) && <div role="group" aria-label="T3 outcome processing" className="flex flex-wrap items-center gap-1 text-xs">
      <span className="mr-1 font-medium">T3 outcomes</span>
      {(Object.keys(queueLabels) as QueueState[]).filter(key=>key==="waiting" || counts.has(key)||queue===key).map(key=>
        <button key={key} type="button" aria-pressed={queue===key}
          className="rounded-full bg-form-soft px-3 py-2 aria-pressed:bg-form-accent aria-pressed:text-white"
          onClick={()=>{setQueue(queue===key?undefined:key);setLane("");setSource("");setQuery("");}}>
          {queueLabels[key]} {counts.get(key)??0}
        </button>)}
      {queue && <button className="px-2 py-2 underline" onClick={()=>setQueue(undefined)}>Clear outcome filter</button>}
    </div>}
    {pastedRecord && <a className="inline-block py-2 text-sm text-form-accent underline" href={conversationLink(pastedRecord,pastedRecord.view)}>Open linked {pastedRecord.view==="work"?"work":"chat"}</a>}
    {t3 && <div className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="flex items-center gap-2 rounded-lg bg-form-soft px-3 py-2 font-medium disabled:opacity-60"
          disabled={t3.locked} onClick={t3.refresh}><RefreshCw size={15} aria-hidden/>Refresh T3</button>
        <button type="button" ref={trigger} aria-expanded={importValue!==undefined}
          className="flex items-center gap-2 rounded-lg bg-form-soft px-3 py-2 font-medium text-form-accent"
          onClick={()=>setImportValue(importValue===undefined?(pasted?query.trim():missing):undefined)}>
          <Import size={15} aria-hidden/>Import T3 thread
        </button>
        {(!visible.length || missing) && (lane||source) && <button className="underline" onClick={()=>{setLane("");setSource("");}}>Clear filters</button>}
      </div>
      {importValue!==undefined ? <form className="space-y-2 rounded-xl border border-form-line p-3"
        onKeyDown={event=>{if(event.key==="Escape"){setImportValue(undefined);trigger.current?.focus();}}}
        onSubmit={async event=>{
          event.preventDefault();
          if(await t3.importThread(importValue)){setImportValue(undefined);setQueue(undefined);setQuery("");setLane("");setSource("");}
        }}>
        <label className="block font-medium" htmlFor="t3-import">T3 thread ID or link</label>
        <div className="flex flex-wrap gap-2">
          <input autoFocus id="t3-import" className={field+" min-w-0 flex-auto"} placeholder="Paste the link from T3 Code" maxLength={1024}
            disabled={t3.busy} value={importValue} onChange={event=>setImportValue(event.target.value)}/>
          <button className="rounded-lg bg-form-accent px-3 py-2 font-medium text-white disabled:opacity-50" disabled={!importValue.trim() || t3.busy}>Import and open</button>
        </div>
        <p className="text-form-muted">Open an existing record or add a top-level thread from this project. Import private message history separately inside the record.</p>
      </form> : missing && !t3.busy ? <p role="status">This thread is missing from this view. Check All editions or import it using the linked ID.</p> :
        !visible.length && <p className="text-form-muted">New project threads appear automatically. Refresh T3 to check now, or import a thread with its link.</p>}
    </div>}
    <div className="flex flex-wrap items-center gap-2 text-xs text-form-muted">{toolbar}</div>
    {!visible.length&&<p className="text-sm text-form-muted">{rows.length?"No matching work.":"No work to show yet."}</p>}
    <div className={board&&!lane?"grid min-w-0 items-start gap-3 md:grid-cols-2 xl:grid-cols-4":""}>
      {(board?order.filter(k=>!lane||k===lane):[null]).map(group=>{
        const entries=group?visible.filter(t=>t.lane===group):visible;
        return <div key={group??"list"} className={board?"min-w-0 rounded-xl bg-form-soft p-2":""}>
          {group&&<h3 className="flex items-center justify-between p-2 text-sm font-semibold">{lanes[group]} <span>{entries.length}</span></h3>}
          <ul className={board?"space-y-2":"divide-y divide-form-line"}>
            {entries.map(t=><li key={keyFor(t)} className={board?"rounded-xl bg-form-surface p-3":"py-2"}>
              {t.detail||t.taskApp||t.exitDeliveryReview?<button type="button" className="w-full py-1 text-left text-sm [overflow-wrap:anywhere]"
                onClick={e=>{opener.current=e.currentTarget;
                  if(t.source!=="Build") window.history.pushState(window.history.state,"",
                    conversationLink({source:t.source==="T3 Code"?"t3":"chat",id:t.id},"work"));
                  select(keyFor(t));}}>{label(t)}</button>:t.open?<div role={t.pending?"region":undefined} aria-label={t.pending?"Pending chats":undefined}>
                <button type="button" className="w-full py-1 text-left text-sm [overflow-wrap:anywhere]"
                  aria-label={t.pending?t.status+" · "+t.title:undefined} onClick={t.open}>{label(t)}</button>
              </div>:<details className="min-w-0 text-sm [overflow-wrap:anywhere]">
                <summary className="cursor-pointer list-none rounded-lg py-1 focus-visible:outline">
                  {label(t)}
                </summary>
                <div className="pt-2">{t.content}</div>
              </details>}
            </li>)}
          </ul>
        </div>;
      })}
    </div>
    </div>
  </section>;
}
