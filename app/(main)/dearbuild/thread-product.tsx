"use client";
import {createContext,useContext,useMemo,useState} from "react";
import {FormDialog} from "@/components/form";
import {canCheckProduct,checkProduct} from "@/lib/build/thread-product";
import {matchesCompletedRun,type TrackedThread} from "@/lib/build/tracked-threads";
import {useThreadMemory} from "./use-thread-memory";

type Edition="estio"|"substo";
export type FindKnowledge=(title:string,threadId:string,edition?:Edition,topicKey?:string)=>void;

// OwnerChat stays mounted while Product is visible. Returning to Work
// needs another read even if the tracked thread itself did not change.
export const WorkVisibility=createContext(true);
export function useThreadProduct(item:TrackedThread,edition:Edition|undefined,newer:boolean) {
  const visible=useContext(WorkVisibility);
  const {memory,error,retry}=useThreadMemory({
    app:edition,
    enabled:visible && canCheckProduct(item,edition,newer),
    revision:JSON.stringify([item.threadId,item.revision,item.knowledge?.analyzed]),
  });
  const result=useMemo(()=>checkProduct(item,edition,newer,memory?.sources,error),[item,edition,newer,memory,error]);
  return {...result,retry};
}

type Props={
  item:TrackedThread;
  edition?:Edition;
  newer:boolean;
  findKnowledge?:FindKnowledge;
  verification:ReturnType<typeof useThreadProduct>;
};
const status={idea:"Idea",planned:"Plan",implemented:"Implementation reported",deployed:"Release reported",uncertain:"Uncertain"};
const scope={estio:"Estio",substo:"Substo",both:"Estio and Substo",unknown:"Edition unclear"};

export function ThreadProduct({item,newer,verification,findKnowledge}:Props) {
  const {knowledge:k,snapshot:s}=item;
  const {state,rows,retry}=verification;
  const [all,showAll]=useState(false);
  const [source,showSource]=useState<number>();
  const visible=useContext(WorkVisibility);
  if(!k?.outcomes?.length) return null;
  const canOpen=!!findKnowledge && !newer && !item.requested && !item.analysis && !item.progress &&
    (!k.coverage || k.coverage.section===k.coverage.sections) && matchesCompletedRun(s,k) && s;
  const destinations=Array.from(new Set(rows.flatMap(r=>r.destination?[r.destination]:[])));
  const link="min-h-10 text-left text-sm font-medium text-form-accent hover:underline";
  // Pair each report with the checked source before sorting. Reports can
  // share both the same topic and the same message number.
  const reports=k.outcomes.map((outcome,index)=>{
    const row=rows[index];
    return {outcome,index,row,attention:!row.accounted || !!row.attention};
  }).sort((a,b)=>Number(b.attention)-Number(a.attention));
  const commonReason=reports.every(({row,attention})=>attention && row.reason===rows[0].reason) ? rows[0].reason : undefined;
  const earlier=state==="pending";
  return <section aria-label="Product check" className="min-w-0 border-t border-form-line pt-4 text-sm [overflow-wrap:anywhere]">
    <div className="flex flex-wrap items-center justify-between gap-x-4">
      <h3 className="text-base font-semibold">{earlier?"Earlier outcomes":"Outcomes"} <span className="font-normal text-form-muted">({reports.length})</span></h3>
      <div className="flex flex-wrap gap-x-4">
        {rows.some(r=>r.retry) &&
          <button type="button" onClick={retry} className={link}>Retry Product check</button>}
        {findKnowledge && canOpen && destinations.map(destination=><button key={destination} type="button" className={link}
          onClick={()=>findKnowledge(canOpen.title,item.threadId,destination==="here"?undefined:destination)}>
          {destination==="here"?"View outcomes in Product":"View in "+scope[destination]+" Product"}
        </button>)}
      </div>
    </div>
    {commonReason && <p className="mb-1 text-form-muted">{commonReason}</p>}
    <ul className="divide-y divide-form-line">
      {(all?reports:reports.slice(0,3)).map(({outcome:o,index,row,attention})=><li key={index}
        className="flex flex-col gap-x-5 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <h4 className="font-medium">{o.topic}</h4>
            {!commonReason && <span className={"text-xs "+(attention?"font-medium text-form-notice":"text-form-muted")}>{row.label}</span>}
          </div>
          {attention && !commonReason && <p>{row.reason}</p>}
          <p className="mt-1 line-clamp-2 text-form-muted">{o.summary}</p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-x-4">
          {findKnowledge && canOpen && row.topicKey && <button type="button" className={link} aria-label={"Open "+o.topic+" in Product"}
            onClick={()=>findKnowledge(canOpen.title,item.threadId,undefined,row.topicKey)}>Open in Product</button>}
          <FormDialog key={k.analyzed} open={visible && source===index} onOpenChange={open=>showSource(open?index:undefined)}
            title="Outcome source" description={scope[o.edition]+" · "+status[o.status]+" · Message #"+o.position}
            trigger={<button type="button" className="min-h-10 text-form-muted underline" aria-label={"Source for "+o.topic}>Source</button>}>
            <div className="min-w-0 space-y-3 text-sm [overflow-wrap:anywhere]">
              <h4 className="font-semibold">{o.topic}</h4>
              <p>{o.summary}</p>
              <p>{row.reason}</p>
              <p className="text-form-muted">{o.area} → {o.feature}</p>
              <p className="text-form-muted">A conversation report does not approve guidance or confirm a release.</p>
            </div>
          </FormDialog>
        </div>
      </li>)}
    </ul>
    {reports.length>3 && <button type="button" className={link} aria-expanded={all}
      onClick={()=>showAll(!all)}>{all?"Show first 3 outcomes":"Show all "+reports.length+" outcomes"}</button>}
  </section>;
}
