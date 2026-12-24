"use client";
import type {TrackedThread} from "@/lib/build/tracked-threads";

export function ThreadKnowledge({item,busy,retry,newer,findKnowledge}:{findKnowledge?:(text:string)=>void;item:TrackedThread;busy:boolean;retry:()=>void;newer:boolean}){
  const {knowledge:k,snapshot:s}=item;
  const live=s && (s.pending || s.waiting || s.background || s.status!=="completed");
  const stale=!!k && (!s || k.runs!==s.runs || newer);
  const processing=item.analysis==="queued" && item.requested && Date.now()-Date.parse(item.requested)<180000;
  const failed=item.analysis==="failed" || (item.analysis==="queued" && !processing);
  const card="min-w-0 space-y-3 rounded-2xl border border-form-line p-4";
  return <section aria-label="Thread knowledge" className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-form-muted" role="status">
      <span>{processing?"Analyzing on your Mac…":failed?"Analysis unavailable. Your previous notes are safe.":
        !s?"Waiting for T3 status":live?"Analysis updates after the run finishes.":!k||stale?"Waiting for automatic analysis":
        "Analyzed "+new Date(k.analyzed).toLocaleString()}</span>
      {failed && s && !live && <button className="font-medium text-form-accent disabled:opacity-50" disabled={busy}
        onClick={retry}>Retry analysis</button>}
    </div>
    {k && <>
      {stale && <p className="text-sm text-form-notice">Earlier summary through run {k.runs}. Check for recent changes.</p>}
      <div className="space-y-2 rounded-2xl bg-form-soft p-4">
        <h3 className="text-sm font-semibold">Original goal</h3>
        <p className="text-base leading-relaxed">{k.intent.text}</p>
        <p className="text-xs text-form-muted">Message #{k.intent.position} · {k.ownerMessages-1} {k.ownerMessages===2?"follow-up":"follow-ups"} · {k.messages} messages</p>
        {findKnowledge && s && !live && !stale && !item.requested && !item.analysis &&
          <button type="button" className="py-1 text-sm font-medium text-form-accent underline"
            onClick={()=>findKnowledge(s.title)}>Find related decisions in Product</button>}
      </div>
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
    </>}
    {s?.recent?.length ? <details className={card}>
      <summary className="cursor-pointer font-medium">Run history · Latest {s.recent.length} of {s.runs}</summary>
      {s.recent.map(r=><p className="flex flex-wrap justify-between gap-2" key={r.ordinal}>
        <span>Run {r.ordinal} · {r.status.replaceAll("_"," ")}</span><time dateTime={r.at}>{new Date(r.at).toLocaleString()}</time>
      </p>)}
    </details>:null}
  </section>;
}
