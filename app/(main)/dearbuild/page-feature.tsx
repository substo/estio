"use client";
import {useRef,useState} from "react";
import {pageFeatureReview,pageIdentity} from "@/lib/build/pilot/page-feature-api";
import type {FeatureOutcome} from "@/lib/build/thread-recall";
import {useBuildRequests} from "./access-boundary";

export function PageFeature({outcome,refresh}:{outcome:FeatureOutcome;refresh:(id:string)=>void}){
  const {pilotSetup,isDenied}=useBuildRequests();
  const [review,setReview]=useState<string>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  const opener=useRef<HTMLButtonElement>(null);
  const identity=pageIdentity(outcome);
  if(!identity) return null;
  const {name,app,area,page}=identity;
  const edition={estio:"Estio only",substo:"Substo only",both:"Estio and Substo"}[app];
  async function submit(digest?:string){
    if(busy) return;
    setBusy(true);
    setError(false);
    try{
      const answer=pageFeatureReview.parse(await pilotSetup(digest
        ? {action:"confirm-page-feature",key:outcome.key,digest}
        : {action:"review-page-feature",key:outcome.key}));
      if(isDenied()) return;
      if(answer.name!==name || answer.area!==area || answer.app!==app || answer.page!==page ||
        (digest && answer.digest!==digest)) throw Error();
      if(digest) refresh(answer.id);
      else setReview(answer.digest);
    }catch{
      if(!isDenied()){setReview(undefined);setError(true);}
    }finally{setBusy(false);}
  }
  return <div>
    {!review && <button type="button" ref={opener} className="min-h-11 font-medium text-form-accent"
      disabled={busy} onClick={()=>void submit()}>{busy?"Checking feature…":"Review feature"}</button>}
    {error && <p role="alert">Couldn’t verify this feature. Reload Product and check the current record before trying again.</p>}
    {review && <section aria-label="Confirm Product feature" className="space-y-2 rounded-xl bg-form-soft p-3"
      onKeyDown={e=>{if(e.key==="Escape" && !busy){e.preventDefault();setReview(undefined);requestAnimationFrame(()=>opener.current?.focus());}}}>
      <h5 className="font-semibold">{area} → {name}</h5>
      <p>{edition} · {page}</p>
      <p className="text-sm">Add this feature to Product and link matching topics. Reports stay separate from approved decisions and goals.</p>
      <div className="flex flex-wrap gap-3">
        <button type="button" autoFocus disabled={busy} className="min-h-11 px-2"
          onClick={()=>{setReview(undefined);requestAnimationFrame(()=>opener.current?.focus());}}>Cancel</button>
        <button type="button" disabled={busy} className="min-h-11 px-2 font-semibold text-form-accent"
          onClick={()=>void submit(review)}>{busy?"Confirming…":"Confirm feature"}</button>
      </div>
    </section>}
  </div>;
}
