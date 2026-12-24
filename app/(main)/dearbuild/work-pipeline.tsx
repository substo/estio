"use client";
import {useState,type ReactNode} from "react";
import {Columns3,List,Search} from "lucide-react";

const lanes={attention:"Needs you",progress:"In progress",blockers:"Blocked",results:"Done"};
export type WorkRow={
  id:string; title:string; at:string; lane:keyof typeof lanes; status:string;
  open?:()=>void; pending?:boolean; source:"T3 Code"|"DearBuild"|"Build"; content:ReactNode;
};

const tone={attention:"bg-form-tile-blue text-form-accent",progress:"bg-form-soft text-form-muted",
  blockers:"bg-form-notice-bg text-form-notice",results:"bg-form-added-bg text-form-added-text"};
const time=new Intl.DateTimeFormat(undefined,{month:"short",day:"numeric",hour:"numeric",minute:"2-digit"});

export function WorkPipeline({rows,toolbar}:{rows:WorkRow[];toolbar:ReactNode}){
  const [board,setBoard]=useState(false);
  const [query,setQuery]=useState("");
  const [lane,setLane]=useState("");
  const [source,setSource]=useState("");
  const [sort,setSort]=useState("latest");
  const order=Object.keys(lanes) as (keyof typeof lanes)[];
  const visible=rows.filter(r=>(!lane||r.lane===lane)&&(!source||source===r.source)&&
    (r.title+" "+r.status+" "+r.id).toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a,b)=>(sort==="status"?order.indexOf(a.lane)-order.indexOf(b.lane):0)||
      Date.parse(b.at)-Date.parse(a.at)||a.id.localeCompare(b.id));
  const field="rounded-lg bg-form-soft px-2 py-2 text-sm";
  function label(t:WorkRow){
    return <span className={board?"block space-y-2":"flex flex-wrap items-center gap-x-4 gap-y-1"}>
      <span className="block min-w-0 flex-1 basis-64 font-medium"><span className="line-clamp-2">{t.title}</span></span>
      <span className={"inline-block rounded-md px-2 py-1 text-xs "+tone[t.lane]}>{t.status}</span>
      <span className="flex flex-wrap gap-1 text-xs text-form-muted">{t.source} · <time dateTime={t.at}>{time.format(new Date(t.at))}</time></span>
    </span>;
  }
  return <section aria-label="Active tasks" className="min-w-0 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="fm-title fm-title--compact">Work <span className="text-sm font-normal text-form-muted">{visible.length}</span></h2>
      <div role="group" aria-label="Work layout" className="flex rounded-xl bg-form-soft p-1 text-sm">
        {[List,Columns3].map((Icon,i)=><button key={i} type="button" aria-pressed={board===!!i}
          className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 aria-pressed:bg-form-surface aria-pressed:shadow-sm"
          onClick={()=>setBoard(!!i)}><Icon aria-hidden size={15}/>{i?"Board":"List"}</button>)}
      </div>
    </div>
    <div className="flex flex-wrap gap-2">
      <label className="flex min-w-0 flex-auto items-center gap-2 rounded-lg bg-form-soft px-3">
        <Search aria-hidden size={16}/><input aria-label="Find a thread" type="search" placeholder="Find a thread or task"
          className="min-w-0 flex-1 bg-transparent py-2 text-sm" value={query} onChange={e=>setQuery(e.target.value)}/>
      </label>
      <select aria-label="Work status" className={field} value={lane} onChange={e=>setLane(e.target.value)}>
        <option value="">All statuses</option>{order.map(key=><option key={key} value={key}>{lanes[key]}</option>)}
      </select>
      <select aria-label="Work source" className={field} value={source} onChange={e=>setSource(e.target.value)}>
        <option value="">All sources</option><option>DearBuild</option><option>T3 Code</option><option>Build</option>
      </select>
      {!board&&<select aria-label="Order work" className={field} value={sort} onChange={e=>setSort(e.target.value)}>
        <option value="latest">Latest first</option><option value="status">By status</option></select>}
    </div>
    <div className="flex flex-wrap items-center gap-2 text-xs text-form-muted">{toolbar}</div>
    {!visible.length&&<p className="text-sm text-form-muted">{rows.length?"No matching work.":"No work to show yet."}</p>}
    <div className={board&&!lane?"grid min-w-0 items-start gap-3 md:grid-cols-2 xl:grid-cols-4":""}>
      {(board?order.filter(k=>!lane||k===lane):[null]).map(group=>{
        const entries=group?visible.filter(t=>t.lane===group):visible;
        return <div key={group??"list"} className={board?"min-w-0 rounded-xl bg-form-soft p-2":""}>
          {group&&<h3 className="flex items-center justify-between p-2 text-sm font-semibold">{lanes[group]} <span>{entries.length}</span></h3>}
          <ul className={board?"space-y-2":"divide-y divide-form-line"}>
            {entries.map(t=><li key={t.id} className={board?"rounded-xl bg-form-surface p-3":"py-2"}>
              {t.open?<div role={t.pending?"region":undefined} aria-label={t.pending?"Pending chats":undefined}>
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
  </section>;
}
