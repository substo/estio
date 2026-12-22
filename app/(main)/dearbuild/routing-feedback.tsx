"use client";

import { useId, useRef, useState } from "react";
import { FormButton } from "@/components/form";
import { assessments, auditBasis, type AuditCommand, type AuditRow, type AuditWrite } from "@/lib/build/routing-audit-api";
import { describeClarification } from "@/lib/build/routing-clarification-api";
import type { RoutingStatus } from "@/lib/build/routing-owner-status-api";
import { BuildRequestError, useBuildRequests } from "./access-boundary";

const outcomes = {
  held:"On hold", "no-evidence":"No delivery record", "possible-send":"Delivery uncertain",
  "verified-rejection":"Rejected", confirmed:"Confirmed",
};

export function RoutingFeedback({status,advice}:{
  status:RoutingStatus; advice?:Parameters<typeof describeClarification>[0]["advice"];
}) {
  const {routingFeedback}=useBuildRequests();
  const id=useId();
  const [history,setHistory]=useState<AuditRow[]>();
  const [choice,choose]=useState<AuditWrite["assessment"]|"">("");
  const [retry,setRetry]=useState<AuditWrite>();
  const [message,setMessage]=useState("");
  const [pending,setPending]=useState(false);
  const [stale,setStale]=useState(false);
  const busy=useRef(false);
  const basis=auditBasis(status);
  if (!basis) return null;
  const {eventId}=status;
  const latest=history?.[0];

  async function run(input:AuditCommand) {
    if (busy.current) return;
    busy.current=true;
    setPending(true);
    setMessage("");
    try {
      const result=await routingFeedback(input);
      const head=result.history[0];
      if ((head?.revision ?? 0)<(latest?.revision ?? 0)) throw new Error("Older history");
      setHistory(result.history);
      setRetry(undefined);
      choose("");
      if (result.receipt) setMessage(result.receipt.revision===head?.revision ?
        "Feedback saved." : "Earlier feedback confirmed. A newer report is shown first.");
      if (head && head.classificationRevision>(status.current?.revision ?? 0)) {
        setStale(true);
        setMessage("The filing changed. Refresh delivery before rating the advice.");
      }
    } catch (error) {
      const code=error instanceof BuildRequestError ? error.status : 0;
      if (code===409 || code===429 || code===404) {
        setStale(true);
        setRetry(undefined);
        setMessage(code===409 ? "The filing, delivery or feedback changed. Refresh delivery and preview again." :
          code===429 ? "This project reached its feedback limit. Check again later." : "Routing feedback is unavailable.");
      } else if (input.action==="record-routing-feedback") {
        setRetry(input);
        setMessage("Save unconfirmed. Retry the same feedback or reopen to check the history.");
      } else setMessage("Couldn’t load feedback. Try again.");
    } finally {
      busy.current=false;
      setPending(false);
    }
  }

  return <section className="space-y-2" aria-label="Routing feedback">
    <FormButton size="sm" aria-expanded={!!history} aria-controls={history?id:undefined} aria-disabled={pending}
      onClick={()=>{
        if (busy.current) return;
        if (history) { setHistory(undefined); choose(""); setMessage(""); setRetry(undefined); }
        else void run({action:"read-routing-feedback",eventId});
      }}>{history?"Hide routing feedback":"Routing feedback"}</FormButton>
    <div role="status">{pending?"Checking routing feedback…":message}</div>
    {history && <div id={id} className="space-y-2">
      {latest && <p>Last report · {assessments[latest.assessment]} · Filing change {latest.classificationRevision}</p>}
      {!stale && (retry ? <FormButton size="sm" aria-disabled={pending}
        onClick={()=>void run(retry)}>Retry same feedback</FormButton> :
        advice && advice!=="unfiled" ? <>
          <p>Rate this advice. This saves your report only. It cannot send a request or change delivery.</p>
          <label className="block font-medium">Your assessment
            <select className="mt-1 block w-full rounded-lg bg-form p-2" value={choice} disabled={pending}
              onChange={event=>choose(event.target.value as typeof choice)}>
              <option value="">Choose an assessment</option>
              {Object.entries(assessments).map(([key,label])=>
                key==="withdrawn" && (!latest || latest.assessment==="withdrawn") ? null :
                <option key={key} value={key}>{key==="withdrawn"?"Withdraw my feedback":label}</option>)}
            </select>
          </label>
          {latest && <p>Earlier reports stay in the history.</p>}
          <FormButton size="sm" disabled={!choice || pending} onClick={()=>{
            if (choice) void run({...basis,eventId,action:"record-routing-feedback",changeId:crypto.randomUUID(),
              reportedAdvice:advice,assessment:choice,expectedRevision:latest?.revision ?? 0});
          }}>{latest?"Update feedback":"Save feedback"}</FormButton>
        </> : <p>Use Preview routing to rate a recommendation.</p>)}
      {latest && <details>
        <summary>Feedback history</summary>
        {latest.revision>history.length && <p>Showing the latest {history.length} reports.</p>}
        <ol className="space-y-2" aria-label="Feedback, newest first">{history.map(row=>
          <li key={row.revision} className="border-t pt-2">
            <p className="font-medium">{assessments[row.assessment]} · {new Date(row.recordedAt).toLocaleString()}</p>
            <p>Filing change {row.classificationRevision}{row.classificationRevision<basis.classificationRevision?" · Earlier filing":""}</p>
            <p>Feature at the time · {{matched:"Matched the filing",removed:"Filing removed",
              stale:"Comparison changed",unknown:"Unverified"}[row.comparison]}</p>
            <p>Reported advice · {describeClarification({advice:row.reportedAdvice})}</p>
            {row.serverAdvice && row.previewedAt ? <p>Last preview seen by the server at {new Date(row.previewedAt).toLocaleString()} ·{" "}
              {row.serverAdvice===row.reportedAdvice ? "Matches the report." : describeClarification({advice:row.serverAdvice})}
            </p> : <p>No recent server preview was available.</p>}
            <p>Delivery at the time · {outcomes[row.delivery]}{row.sequence>0 &&
              <> · Attempt {row.sequence} for filing change {row.attemptFiling}</>}</p>
          </li>)}</ol>
      </details>}
    </div>}
  </section>;
}
