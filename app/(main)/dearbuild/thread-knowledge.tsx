"use client";
import type {ReactNode} from "react";
import {useState} from "react";
import {launchId} from "@/lib/build/thread-identity";
import {matchesCompletedRun,type TrackCommand,type TrackedThread} from "@/lib/build/tracked-threads";
import {suggestions} from "@/lib/build/thread-review";
import {ThreadProduct,useThreadProduct,type FindKnowledge} from "./thread-product";

type Edition="estio"|"substo";
type Props={
  item:TrackedThread; newer:boolean; settled:boolean; busy:boolean; auto?:boolean|null;
  edition?:Edition; findKnowledge?:FindKnowledge; actions:ReactNode; eligible:boolean;paused:boolean;inputNeeded:boolean;
  read:(command:TrackCommand)=>Promise<boolean|undefined>;
  draft:(text:string)=>void; proof?:"included"|"unknown"|"excluded"|"none";
};
const line="min-w-0 rounded-xl border border-form-line px-4 py-3";
const button="min-h-10 rounded-full bg-form-soft px-3 py-2 text-sm font-medium disabled:opacity-50";
const primary="min-h-10 rounded-full bg-form-accent px-4 py-2 text-sm font-medium text-white disabled:opacity-50";

export function ThreadKnowledge({item,auto,busy,newer,settled,findKnowledge,edition,actions,eligible,paused,inputNeeded,read,draft,proof}:Props){
  const {threadId,revision,snapshot:s,knowledge:k,progress}=item;
  const verification=useThreadProduct(item,edition,newer);
  const [disclose,setDisclose]=useState(false);
  const current=!!s && !newer && s.status==="completed" && !s.pending && !s.waiting && !s.background;
  const request=!!item.requested && Date.now()-Date.parse(item.requested)<(item.analysis==="queued"?180000:60000);
  const failed=item.analysis==="failed" || (item.requested && !request);
  const ready=current && !item.requested && !item.analysis && !progress && matchesCompletedRun(s,k);
  const independent=launchId.safeParse(threadId).success;
  const manual=independent && !(auto??!!k);
  const previous=progress??k;
  const c=previous?.coverage;
  const list=k&&ready?suggestions(k):[];
  const open=list.filter((_,i)=>!item.review?.[i]).length;
  const resume=!!progress && progress.runs===s?.runs && progress.updated===s.updated;
  const ahead=!!previous && !!s && Date.parse(previous.updated)>Date.parse(s.updated);
  const outdated=!!previous && (!current || previous.runs!==s?.runs || ahead);
  const upgrade=!!k && !progress && !outdated && !k.coverage;
  const same=!!k && s?.runs===k.runs;
  const task=progress ? resume?"continue":"restart":same?"restart":"analyze";
  const canStart=!paused && !ahead && current && !!s.runs && !item.requested && (failed || !!progress || upgrade || (!same && manual));
  const check=()=>void read(task==="analyze"?{kind:"analyze",threadId,revision}:{kind:"coverage",mode:task,threadId,revision});
  const pending=item.analysis==="queued" && request;
  const problem=verification.state==="review" || verification.state==="unavailable";
  const checkRelease=proof==="excluded" || (proof!=="included" && !!(c?.releases.length || k?.outcomes?.some(o=>o.status==="deployed")));
  const active=s && ["preparing","queued","starting","running"].includes(s.status);
  const historyHold=paused && (progress || !ready || upgrade);
  const headline=settled?"Settled":inputNeeded?"Input needed":!s || newer?"Checking T3":active?"Working":
    request && !pending?"Checking T3":!current?"Needs attention":pending?"Processing":
    historyHold || failed || ahead || canStart || item.outcome==="blocked"?"Needs attention":!ready || verification.state==="checking"?"Processing":
    open || problem || k?.partial || checkRelease?"Needs attention":eligible?"Ready to settle":"Run finished";
  const next=historyHold?"History analysis is paused. Return to Work and resume settled thread history to continue.":
    settled && !canStart && !pending?"This thread is hidden from active lists. Search still finds it.":
    inputNeeded?"Answer the pending request in T3 Code.":!s?request?"Checking with the Mac…":"Check the thread ID and connection.":
    newer||ahead?"The saved report is older than the thread. Refresh its status.":active?"DearBuild will check for results when this run finishes.":
    pending?item.processing===false?"Waiting for your Mac…":"Analyzing on your Mac…":
    request?"Checking with the Mac…":!current?s.background?"Background work is still running.":"Check the last run before continuing.":
    failed?"The last check failed. Earlier results are saved.":progress?resume?"Continue with the next section. Product will update after the final section.":"The thread changed. Restart the analysis to check the latest messages.":
    upgrade?"This older analysis does not show how much of the conversation it covered.":
    canStart?"Analyze the conversation to find outcomes and possible follow-ups.":
    !ready?"Waiting for automatic analysis.":item.outcome==="blocked"?"Check the blocker in your work notes.":
    k?.partial?"The analysis reached a limit. Check the original for missing details.":
    open?open+" possible follow-up"+(open===1?"":"s")+". Review before you settle.":
    problem?"Check which outcomes reached Product.":proof==="excluded"?"A linked release is no longer included. Check release history.":checkRelease?"Check release history to verify the reported publication.":
    verification.state==="checking"?"Checking outcomes in Product…":
    eligible?"No outstanding follow-ups found. You can settle this conversation.":"No outstanding follow-ups found.";
  const topics=ready?k?.outcomes?.map(o=>o.topic)??[]:[];
  return <section aria-label="Thread knowledge" className="space-y-3">
    <div className="space-y-2 rounded-xl bg-form-soft p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-base font-semibold">{headline}</h3>
        <span className="text-xs text-form-muted">{item.app==="project"?"Project":item.app==="estio"?"Estio":"Substo"} · T3 Code{proof==="included"?" · Linked change published":""}</span>
      </div>
      {topics.length>0 && <p><strong>Reported changes</strong> · {topics.slice(0,3).join(", ")}{topics.length>3?" and "+(topics.length-3)+" more":""}</p>}
      <p role="status">{next}</p>
      {item.note && <p className="whitespace-pre-wrap">Your note · {item.note}</p>}
      {progress && c && <progress aria-label="Sections analyzed" value={c.section} max={c.sections} className="block h-1.5 w-full accent-current"/>}
      {canStart && <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={primary} disabled={busy} onClick={check}>
          {resume?failed?"Retry missing section":"Analyze next section":progress?"Restart analysis":failed?"Retry analysis":upgrade?"Check full conversation":"Analyze outcomes"}
        </button>
        <p className="max-w-prose text-xs text-form-muted">Uses one Sol analysis from your subscription. The Mac sends selected, redacted messages. Redaction can miss private details.
          {task==="analyze" && auto!==false?" Future completed runs can update automatically.":""}</p>
      </div>}
      {actions}
    </div>
    {!previous && s && <p className="px-1 text-form-muted">1 chat · {s.runs} {s.runs===1?"run":"runs"} · Message totals appear after analysis.</p>}
    {previous && <details className={line}>
      <summary className="cursor-pointer font-semibold">Conversation <span className="font-normal text-form-muted">· 1 chat · {c?c.source+" messages":"Total unknown"} · {previous.runs} {previous.runs===1?"run":"runs"}{outdated?" · Earlier result":""}</span></summary>
      <div className="mt-2 space-y-1">
        {c?<><p>{c.owner} from you · {c.assistant} assistant replies and updates · {c.agent} agent messages · {c.system} system entries</p>
          <p>Counts cover the T3 conversation. Tool activity and child conversations stay in T3.</p></>:
          <p>The older report counted {previous.messages} selected messages, including {previous.ownerMessages} from you. It did not count the whole conversation.</p>}
        <p className="text-xs text-form-muted">Analyzed {new Date(previous.analyzed).toLocaleString()}</p>
      </div>
    </details>}
    {previous && <details className={line}>
      <summary className="cursor-pointer font-semibold">Analysis <span className="font-normal text-form-muted">· {c?c.included+" of "+previous.messages+" eligible messages"+(c.sections>1?" · "+c.section+" of "+c.sections+" sections":"")+(c.limited?" · Limited":""):"Coverage unknown"}</span></summary>
      <div className="mt-2 space-y-2">
        {c && <><p>{c.excluded} excluded. Incoming notices and server entries cannot establish your decisions. The opening agent brief can supply the goal.</p>
          {!!c.shortened && <p>{c.shortened} messages have more text to check.</p>}
          <p>These counts measure what reached the model. They cannot prove that it identified every outcome.</p></>}
        {upgrade && previous.outcomes?.length===8 && <p>The older report reached its eight-outcome limit. Other changes may be missing.</p>}
        {progress && <p>{progress.outcomes?.length??0} draft outcomes found. Earlier results remain separate until this analysis finishes.</p>}
        {ready && !upgrade && !paused && <button className={button} disabled={busy} onClick={()=>setDisclose(!disclose)}>Review analysis options</button>}
        {ready && !paused && disclose && <p>Recheck the whole conversation with Sol. Each section uses one analysis from your subscription. <button className={button} disabled={busy} onClick={check}>Restart analysis</button></p>}
        {s && current && !item.requested && k && <button className={button} disabled={busy}
          onClick={()=>void read({kind:"refresh",threadId,revision})}>Check for a new run</button>}
      </div>
    </details>}
    <ThreadProduct {...{item,edition,newer,findKnowledge,verification}}/>
    {ready && k && !k.outcomes?.length && <div className={line}>
      <p>{k.outcomes?"No product change identified. Product can still find the summary.":"This older summary has no feature outcomes yet."}</p>
      {findKnowledge && s && <button className="text-form-accent underline" onClick={()=>findKnowledge(s.title,threadId)}>Find related decisions in Product</button>}
    </div>}
    {list.length>0 && <details className={line} open={open>0}>
      <summary className="cursor-pointer font-semibold">Next steps · {open} to review</summary>
      <p className="my-2 text-xs text-form-muted">Optional suggestions. Follow-ups open as drafts.</p>
      <ul className="divide-y divide-form-line">{list.map((q,i)=>{
        const state=item.review?.[i];
        const change=(state:"resolved"|"dismissed"|null)=>void read({kind:"review",threadId,revision,index:i,state});
        return <li className="space-y-2 py-2" key={i}>
          <p>{q.text} <span className="text-xs text-form-muted">· Message #{q.position}</span></p>
          <div className="flex flex-wrap items-center gap-2">
            {state?<>{state==="resolved"?"Resolved":"Dismissed"}<button className={button} disabled={busy} onClick={()=>change(null)}>Restore</button></>:<>
              <button className={button} disabled={busy} onClick={()=>draft(q.text)}>Create follow-up</button>
              <button className={button} disabled={busy} onClick={()=>change("resolved")}>Mark resolved</button>
              <button className={button} disabled={busy} onClick={()=>change("dismissed")}>Dismiss</button>
            </>}
          </div>
        </li>;
      })}</ul>
    </details>}
    {k && <details className={line}>
      <summary className="cursor-pointer font-semibold">Goal and decisions · {k.decisions.length} reported{!ready?" · Earlier result":""}</summary>
      <h3 className="mt-3 font-semibold">{k.agentBrief?"Original agent brief":"Original goal"}</h3>
      <p>{k.intent.text}</p>
      <p className="text-xs text-form-muted">Message #{k.intent.position} · {k.ownerMessages} from you</p>
      <p className="my-2">These are suggestions from the conversation. Only approved guidance sets Product rules.</p>
      {k.decisions.map((d,i)=><div key={i} className="mb-2">
        <p className="font-medium">{d.text}</p>{d.reason&&<p>{d.reason}</p>}
        <p className="text-xs text-form-muted">Your message #{d.position}</p>
      </div>)}
      <h3 className="mt-3 font-medium">Progress</h3>
      {k.stages.map((d,i)=><p key={i}>{d.text} <span className="text-xs text-form-muted">#{d.position}</span></p>)}
    </details>}
  </section>;
}
