"use client";
import {useEffect, useState} from "react";
import type {ChatSnapshot} from "@/lib/build/owner-chat-api";
import {ownerOverview, type OwnerOverview} from "@/lib/build/product-overview-api";
import {readWithLibraryCheck, type CheckedRead} from "@/lib/build/library-owner-check-api";
import {useBuildRequests} from "./access-boundary";
import {LibrarySample} from "./library-sample";
import {matchesProduct, type LookupEdition, type LookupProduct} from "./owner-lookup-read";

type Change=NonNullable<ChatSnapshot["changes"]>[number];
type Props={
  change:Change;
  products?:LookupProduct[];
  openProduct?:(item:LookupProduct,app:LookupEdition)=>void;
};

// Publication, task checks and behavior are independent. Never infer one
// from another or associate a release by its title.
export function ReleaseReview({change:c,products,openProduct}:Props) {
  const app=c.app;
  const item=products?.find(p=>p.id===c.product?.id && p.revision===c.product.revision && (p.app==="both"||p.app===app));
  const pending=c.state==="committed"?"The edit is local. Check verification before pushing.":
    c.state==="pushed"?"The branch was pushed. Release approval is separate.":
    c.state==="requested"?"Waiting for publication. Check the original task before sending another request.":
    c.serving===false?"This edit is outside the current release. Check the replacement before relying on it.":
    c.serving!==true?"Published earlier. Current inclusion is unconfirmed.":null;
  return <section aria-label="Delivery and behavior" className="my-2 space-y-2 rounded-xl bg-form-soft p-3">
    {c.verification && c.verification.outcome!=="passed" &&
      <p className="font-medium">Review the verification result before continuing.</p>}
    {pending ? <p>{pending}</p> : item && (app==="estio"||app==="substo") ?
      <ReleaseEvidence key={[app,item.id,item.revision,c.revision,c.inclusion?.revision].join("/")} item={item} app={app}/> :
      <p>{c.product?"The linked feature revision is unavailable.":"No feature revision is linked to this change."} Live behavior is unconfirmed.</p>}
    {item && openProduct && (app==="estio"||app==="substo") &&
      <button type="button" className="min-h-10 text-form-accent underline" onClick={()=>openProduct(item,app)}>Review {item.name} in Product</button>}
  </section>;
}

function ReleaseEvidence({item,app}:{item:LookupProduct;app:LookupEdition}) {
  const {productEvidence,isDenied}=useBuildRequests();
  const [reading,show]=useState<CheckedRead<OwnerOverview>|"failed">();
  const [version,refresh]=useState(0);
  const {id,revision,kind,name,app:scope,primaryArea}=item;
  useEffect(()=>{
    let current=true;
    show(undefined);
    async function read(){
      const input=await productEvidence({action:"overview",target:{id,revision,app}});
      const value=readWithLibraryCheck(ownerOverview,input);
      if(!matchesProduct(value.guidance.subject,{id,revision,kind,name,app:scope,primaryArea},app)) throw Error("Different product");
      if(current&&!isDenied()) show(value);
    }
    void read().catch(()=>{if(current&&!isDenied()) show("failed");});
    return ()=>{current=false;};
  },[id,revision,kind,name,scope,primaryArea,app,version,productEvidence,isDenied]);
  if(!reading) return <p role="status">Checking current guidance…</p>;
  const rules=reading==="failed"?[]:reading.guidance.scopes.flatMap(s=>s.accepted).filter(r=>r.kind==="decision");
  return <>
    <p className="font-medium">{name} · {app==="estio"?"Estio":"Substo"}</p>
    {reading==="failed"?<p role="status">Could not verify the current rule. Refresh Product before acting.</p>:
      reading.guidance.status==="review"?<p role="status">Review overlapping or incomplete guidance in Product.</p>:
      !rules.length?<p>No approved decision to compare.</p>:<>
        <details><summary className="cursor-pointer">Approved decisions · {rules.length}</summary>
          <ul>{rules.map(r=><li className="my-2" key={JSON.stringify(r.citation)}>{r.text}</li>)}</ul>
        </details>
        {reading.check?<LibrarySample check={reading.check}/>:<p>No current behavior sample for these decisions.</p>}
      </>}
    <button type="button" className="min-h-10 underline" onClick={()=>refresh(v=>v+1)}>Recheck evidence</button>
  </>;
}
