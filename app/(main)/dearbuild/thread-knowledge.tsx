"use client";
import {launchId} from "@/lib/build/thread-identity";
import type {TrackedThread} from "@/lib/build/tracked-threads";
import type {ExtractedOutcome} from "@/lib/build/thread-knowledge";

type Edition="estio"|"substo";
// Changing the view can reveal a project outcome in its own edition.
// It cannot widen the original scope of a private thread.
export function outcomeView(item:TrackedThread, outcome:ExtractedOutcome, edition?:Edition) {
  const app=outcome.edition;
  if(app==="both" || app==="unknown") return "here";
  if(item.app!=="project" && item.app!==app) return "conflict";
  return edition && edition!==app ? app : "here";
}

export function ThreadKnowledge({item,auto,busy,retry,newer,settled,findKnowledge,edition,recheck}:{auto?:boolean|null;recheck:()=>void;edition?:Edition;findKnowledge?:(text:string,threadId:string,edition?:Edition)=>void;item:TrackedThread;busy:boolean;retry:()=>void;newer:boolean;settled:boolean}){
  const {knowledge:k,snapshot:s}=item;
  const live=s && (s.pending || s.waiting || s.background || s.status!=="completed");
  const stale=!!k && (!s || k.runs!==s.runs || newer || Date.parse(s.updated)<Date.parse(k.updated));
  const processing=item.analysis==="queued" && item.requested && Date.now()-Date.parse(item.requested)<180000;
  const failed=item.analysis==="failed" || (item.analysis==="queued" && !processing);
  const needsConsent=(!k || stale) && launchId.safeParse(item.threadId).success && !(auto??!!k);
  const outcomes=k?.outcomes ?? [];
  const views=outcomes.map(o=>outcomeView(item,o,edition));
  const destination=views.includes("here")?"here":views.find(view=>view!=="conflict");
  const card="min-w-0 space-y-3 rounded-2xl border border-form-line p-4";
  return <section aria-label="Thread knowledge" className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-form-muted" role="status">
      <span>{processing?(item.processing===false?"Waiting for your Mac…":"Analyzing on your Mac…"):failed?"Analysis unavailable. Your previous notes are safe.":
        !s?"Waiting for T3 status":live?needsConsent?"Analysis is available after this run finishes.":"Analysis updates after the run finishes.":needsConsent?"Agent-created thread":!k||stale?"Waiting for automatic analysis":
        "Analyzed "+new Date(k.analyzed).toLocaleString()}</span>
      {needsConsent && s && !live && !!s.runs && !item.requested && !failed && <div>
        <button type="button" className="font-medium text-form-accent underline" disabled={busy} onClick={retry}>Analyze outcomes</button>
        <p>Sol will use selected messages from this thread{auto===false?" for this run":" and future completed runs"}. Redaction is partial. This uses your subscription.</p>
      </div>}
      {s && !live && !!s.runs && !processing && !item.requested && !failed && k && !needsConsent && <div>
        <button type="button" className="min-h-10 font-medium text-form-accent disabled:opacity-50" disabled={busy}
          onClick={recheck}>Analyze again</button>
        <p className="text-xs">Check this thread for a new run. Unchanged runs use no model allowance. An eligible new run uses one Sol analysis.</p>
      </div>}
      {failed && s && !live && <button className="font-medium text-form-accent disabled:opacity-50" disabled={busy}
        onClick={retry}>Retry analysis</button>}
      {failed && s && !live && <p className="text-xs">Retry uses model allowance for this thread only.</p>}
    </div>
    {k && <>
      {k.outcomes?.length===0 && !live && !stale && !item.requested && !item.analysis &&
        <p className="text-sm text-form-muted">
          {settled
            ? "Analysis complete. The analysis found no distinct product capability to report. You can still search for the thread’s goal, decisions and progress in Product."
            : "Analysis complete. No feature outcome was identified. Product can still find the summary."}
          {" "}Ask AI includes matching excerpts only when the related evidence fits.</p>}
      {stale && <p className="text-sm text-form-notice">Earlier summary through run {k.runs}. Check for recent changes.</p>}
      {k.outcomes===undefined && !live && !stale && !processing && !failed &&
        <p className="text-sm text-form-muted">This older summary has no feature outcomes yet. Check Work → Settled thread history for analysis progress and controls.</p>}
      {outcomes.length>0 && <div className={card}>
        <h3 className="font-semibold">Outcomes from this thread</h3>
        <p className="text-sm text-form-muted">Product groups reports by topic and edition and includes later changes from related threads.</p>
        <ul className="divide-y divide-form-line [overflow-wrap:anywhere]">
          {outcomes.map((o,i)=><li className="space-y-1 py-3" key={i}>
            <p className="text-xs text-form-muted">{o.area} → {o.feature} · {{estio:"Estio",substo:"Substo",both:"Estio and Substo",unknown:"Edition unclear"}[o.edition]}</p>
            <h4 className="font-semibold">{o.topic}</h4>
            <p className="leading-relaxed">{o.summary}</p>
            <p className="text-xs text-form-muted">Reported · {o.status} · Message #{o.position}</p>
            {views[i]==="conflict" && <p className="text-xs font-medium text-form-notice">
              Work only · This thread is limited to {item.app==="estio"?"Estio":"Substo"}.
            </p>}
            {(views[i]==="estio" || views[i]==="substo") && <p className="text-xs text-form-muted">
              Outside the selected edition.
            </p>}
          </li>)}
        </ul>
        {findKnowledge && s && !live && !stale && !item.requested && !item.analysis && destination &&
          <button type="button" className="py-2 text-sm font-medium text-form-accent underline"
            onClick={()=>findKnowledge(s.title,item.threadId,destination==="here"?undefined:destination)}>
            {destination==="here"?"View outcomes in Product":"View in "+(destination==="estio"?"Estio":"Substo")+" Product"}
          </button>}
      </div>}
      <div className="space-y-2 rounded-2xl bg-form-soft p-4">
        <h3 className="text-sm font-semibold">{k.agentBrief?"Original agent brief":"Original goal"}</h3>
        <p className="text-base leading-relaxed">{k.intent.text}</p>
        <p className="text-xs text-form-muted">Message #{k.intent.position} · {k.agentBrief?k.ownerMessages+" owner messages":(k.ownerMessages-1)+(k.ownerMessages===2?" follow-up":" follow-ups")} · {k.messages} messages</p>
        {!outcomes.length && findKnowledge && s && !live && !stale && !item.requested && !item.analysis &&
          <button type="button" className="py-1 text-sm font-medium text-form-accent underline"
            onClick={()=>findKnowledge(s.title,item.threadId)}>Find related decisions in Product</button>}
      </div>
      <details open={!outcomes.length}>
      <summary className="cursor-pointer py-2 font-medium">Decisions and progress · {k.open.length} open</summary>
      <div className="grid gap-4 md:grid-cols-2">
        <div className={card}>
          <h3 className="font-semibold">Decisions <span className="text-form-muted">{k.decisions.length}</span></h3>
          {!k.decisions.length && <p>No explicit decision found.</p>}
          {k.decisions.map((d,i)=><div key={i} className="space-y-1">
            <p className="font-medium">{d.text}</p>
            {d.reason&&<p className="text-form-muted">{d.reason}</p>}
            <p className="text-xs text-form-muted">Owner message #{d.position}</p>
          </div>)}
        </div>
        <div className={card}>
          <h3 className="font-semibold">Progress</h3>
          {!k.stages.length && <p>No milestone reported.</p>}
          <ol className="space-y-3">{k.stages.map((d,i)=><li className="border-l-2 border-form-line pl-3" key={i}>
            {d.text}<p className="text-xs text-form-muted">Message #{d.position}</p>
          </li>)}</ol>
          <h3 className="border-t border-form-line pt-3 font-semibold">Still open</h3>
          {!k.open.length && <p>No open question found.</p>}
          {k.open.map((d,i)=><p key={i}>{d.text} <span className="text-xs text-form-muted">#{d.position}</span></p>)}
        </div>
      </div>
      <p className="text-xs text-form-muted">AI summary · Sol 6.2 · References use T3 message positions. {k.partial?"The model received excerpts. ":""}Check the original before using a decision. Playbook rules stay separate.</p>
      </details>
    </>}
    {s?.recent?.length ? <details className={card}>
      <summary className="cursor-pointer font-medium">Run history · Latest {s.recent.length} of {s.runs}</summary>
      {s.recent.map(r=><p className="flex flex-wrap justify-between gap-2" key={r.ordinal}>
        <span>Run {r.ordinal} · {r.status.replaceAll("_"," ")}</span><time dateTime={r.at}>{new Date(r.at).toLocaleString()}</time>
      </p>)}
    </details>:null}
  </section>;
}
