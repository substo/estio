"use client";

import { useRef, useState } from "react";
import { FormButton } from "@/components/form";
import { atlasReview, type AtlasRequest, type AtlasReview } from "@/lib/build/pilot/atlas-api";
import { useBuildRequests } from "./access-boundary";

type Observation=AtlasReview["saved"][number]["observation"];

function Evidence({row}:{row:Observation}) {
  const match=row.candidate;
  return <div className="space-y-2 text-sm [overflow-wrap:anywhere]">
    <p>Source {row.sourceId} · {row.status.replaceAll("-"," ")} · {row.confidence} confidence</p>
    <p>Analyzed {row.analyzedAt.slice(0,10)} · {Math.floor(row.ageMs/86400000)} days old at comparison on {row.asOf.slice(0,10)}</p>
    <p>Atlas evidence was {row.freshness} at comparison. {match?"Possible route · "+match.route:"No matching page."}</p>
    {row.issues.length>0 && <p>Check {row.issues.map(value=>value.replaceAll("-"," ")).join(", ")}.</p>}
    <details>
      <summary className="cursor-pointer">Files and revisions</summary>
      <p>Atlas · {row.sourcePath??"No file"} · {row.sourceRevision}</p>
      <p>Scan · {match?.sourcePath??"No file"} · {row.scanRevision}</p>
      <p>File digest · {row.scanDigest}</p>
    </details>
  </div>;
}

export function AtlasReviewPanel() {
  const {pilotSetup,isDenied}=useBuildRequests();
  const [review,setReview]=useState<AtlasReview>();
  const [busy,setBusy]=useState(false);
  const pending=useRef(false);
  const [notice,setNotice]=useState("");
  const refresh=useRef<HTMLButtonElement>(null);

  async function send(input:AtlasRequest) {
    if(pending.current || isDenied()) return;
    pending.current=true;
    setBusy(true);
    setNotice("");
    try {
      const result=atlasReview.parse(await pilotSetup(input));
      if(isDenied()) return;
      if(input.action==="import-atlas") {
        const original=review?.pending.find(item=>item.fingerprint===input.fingerprint)?.observation;
        const saved=result.saved.find(item=>item.observation.sourceId===input.sourceId);
        if(!saved || JSON.stringify(saved.observation)!==JSON.stringify(original)) throw new Error();
        setNotice("Saved "+(saved.observation.route??saved.observation.sourceId)+" as a historical observation.");
      }
      setReview(result);
    } catch {
      setReview(undefined);
      setNotice(input.action==="import-atlas" ?
        "Save unconfirmed. Check the saved observations before trying again." : "Cannot check Atlas history. Try again.");
    } finally {
      pending.current=false;
      setBusy(false);
      if(input.action==="import-atlas") requestAnimationFrame(()=>refresh.current?.focus());
    }
  }

  return <section aria-label="Atlas history" className="min-w-0 space-y-3 rounded-xl border p-3 [overflow-wrap:anywhere]">
    <FormButton ref={refresh} size="sm" disabled={busy} onClick={()=>send({action:"review-atlas"})}>
      {review?"Refresh Atlas history":"Review Atlas history"}
    </FormButton>
    {(busy||notice) && <p role="status">{busy?"Checking Atlas history…":notice}</p>}
    {review && <fieldset disabled={busy} className="min-w-0 space-y-2">
      <legend className="font-medium">Historical page observations</legend>
      <p className="text-sm">Save one observation at a time. Each entry is permanent. It cannot change a feature, approve a rule or start work.</p>
      {review.pending.map(({observation:row,fingerprint})=><details key={fingerprint} className="space-y-2">
        <summary className="cursor-pointer">Review {row.route??row.sourcePath} · {row.sourceId}</summary>
        <Evidence row={row}/>
        <FormButton size="sm" onClick={()=>send({action:"import-atlas",sourceId:row.sourceId,fingerprint})}>
          Save observation
        </FormButton>
      </details>)}
      {!review.pending.length && <p>No observations await review.</p>}
      {review.withheld.map(row=><p key={row.sourceId} className="text-sm">
        {row.sourceId} · {row.reason==="already-recorded"?"Earlier observation retained":row.reason==="ambiguous"?"Ambiguous match":"Missing source evidence"}
      </p>)}
      <h3 className="font-medium">Saved observations ({review.saved.length})</h3>
      {review.saved.map(({observation:row,recordedAt})=><details key={row.sourceId}>
        <summary className="cursor-pointer">{row.route??row.sourcePath} · {row.sourceId} · Saved {recordedAt.slice(0,10)}</summary>
        <Evidence row={row}/>
      </details>)}
    </fieldset>}
  </section>;
}
