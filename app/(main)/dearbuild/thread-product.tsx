"use client";
import {createContext,useContext,useMemo} from "react";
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
  const {label,rows,retry}=verification;
  if(!k?.outcomes?.length) return null;
  const canOpen=!!findKnowledge && !newer && !item.requested && !item.analysis && !item.progress &&
    (!k.coverage || k.coverage.section===k.coverage.sections) && matchesCompletedRun(s,k) && s;
  const destinations=Array.from(new Set(rows.flatMap(r=>r.destination?[r.destination]:[])));
  const link="min-h-10 text-left text-sm text-form-accent underline";
  return <section aria-label="Product check" className="min-w-0 rounded-xl border border-form-line px-4 py-2 text-sm [overflow-wrap:anywhere]">
    <details>
      <summary className="cursor-pointer py-2 font-semibold">
        Product <span className="ml-1 font-normal text-form-muted" role="status">{label}</span>
      </summary>
      <p className="pb-2 text-xs text-form-muted">These are reports. They do not approve guidance or confirm a release.</p>
      <ul className="divide-y divide-form-line">
        {k.outcomes.map((o,i)=>{
          const row=rows[i];
          return <li key={i}>
            <details>
              <summary className="cursor-pointer py-2 font-medium">
                {o.topic} <span className="ml-1 text-xs font-normal text-form-muted">· {row.label}</span>
              </summary>
              <p>{row.reason}</p>
              <p className="my-2">{o.summary}</p>
              <p className="pb-2 text-xs text-form-muted">{o.area} → {o.feature} · {scope[o.edition]} · {status[o.status]} · Message #{o.position}</p>
              {findKnowledge && canOpen && row.topicKey && <button type="button" className={link} aria-label={"Open "+o.topic+" in Product"}
                onClick={()=>findKnowledge(canOpen.title,item.threadId,undefined,row.topicKey)}>Open in Product</button>}
            </details>
          </li>;
        })}
      </ul>
    </details>
    <div className="flex flex-wrap items-center justify-between gap-x-3">
      {findKnowledge && canOpen && destinations.map(destination=><button key={destination} type="button" className={link}
        onClick={()=>findKnowledge(canOpen.title,item.threadId,destination==="here"?undefined:destination)}>
        {destination==="here"?"View outcomes in Product":"View in "+scope[destination]+" Product"}
      </button>)}
      {rows.some(r=>r.retry) &&
        <button type="button" onClick={retry} className={link}>Retry Product check</button>}
    </div>
  </section>;
}
