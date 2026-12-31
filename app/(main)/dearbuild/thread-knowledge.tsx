"use client";
import type {ReactNode} from "react";
import {useState} from "react";
import {ArrowUp,CheckCircle2,Circle,CircleAlert,Clock3,MessagesSquare,Pause} from "lucide-react";
import {FormDialog} from "@/components/form";
import {needsCoverage} from "@/lib/build/thread-knowledge";
import {launchId} from "@/lib/build/thread-identity";
import {backgroundLimit,matchesCompletedRun,type TrackCommand,type TrackedThread} from "@/lib/build/tracked-threads";
import {suggestions} from "@/lib/build/thread-review";
import {ThreadProduct,useThreadProduct,type FindKnowledge} from "./thread-product";
import {CostNotice,primary,secondary,textButton} from "./thread-finish";

type Edition="estio"|"substo";
type Props={
  item:TrackedThread; newer:boolean; settled:boolean; busy:boolean; auto?:boolean|null;
  edition?:Edition; findKnowledge?:FindKnowledge; actions:ReactNode; eligible:boolean;paused:boolean;inputNeeded:boolean;
  read:(command:TrackCommand)=>Promise<boolean|undefined>;
  draft:(text:string)=>void; proof?:"included"|"unknown"|"excluded"|"none";
};
type StepState="done"|"waiting"|"attention"|"working"|"chat";
function Step({state,title,value,children,action}:{state:StepState;title:string;value:string;children?:ReactNode;action?:ReactNode}){
  const Icon={done:CheckCircle2,waiting:Circle,attention:CircleAlert,working:Clock3,chat:MessagesSquare}[state];
  return <div className="flex items-start gap-3 py-3">
    <Icon aria-hidden size={19} className={"mt-0.5 shrink-0 "+(state==="done"?"text-form-added":state==="waiting"?"text-form-muted":"text-form-accent")}/>
    <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-4">
      <div className="min-w-0 flex-1 basis-72 space-y-1">
        <div className="flex flex-wrap gap-x-3 gap-y-1"><h4 className="font-semibold sm:w-28">{title}</h4><span>{value}</span></div>
        {children && <div className="text-sm leading-5 text-form-muted sm:pl-[7.75rem]">{children}</div>}
      </div>
      {action}
    </div>
  </div>;
}

export function ThreadKnowledge({item,auto,busy,newer,settled,findKnowledge,edition,actions,eligible,paused,inputNeeded,read,draft,proof}:Props){
  const {threadId,revision,snapshot:s,knowledge:k,progress}=item;
  const verification=useThreadProduct(item,edition,newer);
  const [dialog,show]=useState<"decisions"|"analysis"|undefined>();
  const [consent,setConsent]=useState<string>();
  const current=!!s && !newer && s.status==="completed" && !s.pending && !s.waiting && !s.background;
  const background=(item.background??0)>0;
  const request=!!item.requested && (background || Date.now()-Date.parse(item.requested)<(item.analysis==="queued"?180000:60000));
  const failed=item.analysis==="failed" || (item.requested && !request);
  const ready=current && !item.requested && !item.analysis && !progress && matchesCompletedRun(s,k);
  const manual=launchId.safeParse(threadId).success && !(auto??(!!k && !item.oneTime));
  const previous=progress??k;
  const c=previous?.coverage;
  const list=k&&ready?suggestions(k):[];
  const open=list.filter((_,i)=>!item.review?.[i]).length;
  const resume=!!progress && progress.runs===s?.runs && progress.updated===s.updated;
  const ahead=!!previous && !!s && Date.parse(previous.updated)>Date.parse(s.updated);
  const outdated=!!previous && (!current || previous.runs!==s?.runs || ahead);
  const upgrade=!!k && !progress && !outdated && needsCoverage(k);
  const same=!!k && s?.runs===k.runs;
  const task=progress ? resume?"continue":"restart":same?"restart":"analyze";
  const canStart=!paused && !ahead && current && !!s.runs && !item.requested && (failed || !!progress || upgrade || (!same && manual));
  const check=()=>void read(task==="analyze"?{kind:"analyze",threadId,revision}:{kind:"coverage",mode:task,threadId,revision});
  const pending=item.analysis==="queued" && request;
  const priority=current && !background && !paused && !ahead && !!s.runs && !item.processing &&
    (!item.requested || pending) && (!ready || upgrade || !k?.outcomes);
  const limit=resume && c?Math.min(backgroundLimit,c.sections-c.section):backgroundLimit;
  const problem=verification.state==="review" || verification.state==="unavailable";
  const checkRelease=proof==="excluded" || (proof!=="included" && !!(c?.releases.length || k?.outcomes?.some(o=>o.status==="deployed")));
  const active=s && ["preparing","queued","starting","running"].includes(s.status);
  const historyHold=paused && (progress || !ready || upgrade);
  const headline=settled?"Settled":inputNeeded?"Input needed":!s || newer?"Checking T3":active?"Working":
    request && !pending?"Checking T3":!current?"Needs attention":eligible?"Ready to settle":
    pending?"Processing":failed?"Analysis stopped":"Run finished";
  const next=inputNeeded?"Answer the pending request in T3 Code.":
    !s?request?"Checking with the Mac…":"Check the thread ID and connection.":
    newer||ahead?"T3 has newer activity. Refresh this thread before settling.":
    active?"T3 is still working. You can settle when this run and its child tasks finish.":
    !current?s.background?"Background work is still running. Wait for it to finish.":"Check the last run in T3 before settling.":
    historyHold?"Resume settled thread history in Work to continue analysis.":
    background?"You can leave this page. The Mac will continue the analysis and update Product.":
    eligible && priority?"Finish now. The Mac can complete the analysis and update Product after you leave.":
    pending?item.processing?"The Mac is analyzing this section.":"Waiting for your Mac…":
    request?"Checking with the Mac…":
    settled?"Hidden from active lists. Search for the title to return here.":
    open?open+" possible follow-up"+(open===1?"":"s")+". Review is optional.":
    item.outcome==="blocked"?"Check the blocker in your work notes.":
    problem?"Check the reports marked for attention under Outcomes.":
    eligible?"Settle to hide this conversation from active lists. You can still find it in search.":
    "The run has ended. DearBuild checks T3 before settlement.";
  const analysis=historyHold?"Paused":failed?"Check failed":background?item.processing?"Analyzing in the background":"Prioritized":
    pending?item.processing?"Analyzing":"Waiting for the Mac":!current?"Waiting for T3":item.background===-1?"Paused":
    item.background===0?"More sections remain":progress?"Partly analyzed":upgrade?"Earlier report only":
    ready?k?.partial?"Missing source messages":"Analyzed":manual?"Not started":"Waiting for analysis";
  const analysisState:StepState=failed||historyHold||item.background===0||item.background===-1?"attention":pending?"working":
    !current?"waiting":ready&&!upgrade&&!k?.partial?"done":canStart||k?.partial?"attention":"waiting";
  const counts=c?c.source+(c.source===1?" message":" messages"):previous?previous.messages+(previous.messages===1?" selected message":" selected messages"):"Message count pending";
  const lastRun=s?.runs??previous?.runs;
  const needsReview=upgrade || checkRelease || k?.partial || problem;
  const suggested=(state:"start"|"stop")=>void read({kind:"background",mode:state,threadId,revision});
  return <section aria-label="Thread knowledge">
    <div className="flex flex-col justify-between gap-3 rounded-2xl bg-form-soft px-4 py-3.5 sm:flex-row sm:items-center sm:px-5">
      <div className="min-w-0 flex-1 space-y-1">
        <h3 className="flex items-center gap-2 text-lg font-semibold">
          <span aria-hidden className={"size-2.5 rounded-full "+(settled?"bg-form-added":"bg-form-accent")}/>{headline}
        </h3>
        <p role="status" className="max-w-prose leading-6">{next}</p>
        <p className="text-xs leading-5 text-form-muted">{item.app==="project"?"Project":item.app==="estio"?"Estio":"Substo"} · T3 Code
          {proof==="included"?" · Linked change published":""}
          {s && <> · <a className="font-medium text-form-accent hover:underline" href={`t3-thread://v2/${s.environment}/${threadId}`}>Open in T3 Code</a></>}
        </p>
      </div>
      {actions}
    </div>
    <div aria-label="Progress" role="group" className="mt-2 divide-y divide-form-line">
      <Step state="chat" title="Conversation" value={["1 chat",counts,lastRun===undefined?"":lastRun+" "+(lastRun===1?"run":"runs")].filter(Boolean).join(" · ")}>
        {c?<p>{c.owner} from you · {c.assistant} {c.assistant===1?"assistant reply or update":"assistant replies and updates"}
          {c.agent>0 && <> · {c.agent} agent {c.agent===1?"message":"messages"}</>}{c.system>0 && <> · {c.system} system {c.system===1?"entry":"entries"}</>}</p>:
          previous?<p>{previous.ownerMessages} from you. The earlier analysis did not count the whole conversation.</p>:null}
        {outdated && <p>These counts are from run {previous?.runs}. The latest run has not been analyzed.</p>}
      </Step>
      <Step state={analysisState} title="Analysis" value={analysis}
        action={<div className="flex flex-wrap items-center gap-x-3">{background?<button type="button" className={textButton} disabled={busy} onClick={()=>suggested("stop")}><Pause size={15} aria-hidden/>{item.processing?"Pause after this section":"Pause analysis"}</button>:
          priority?<FormDialog open={consent!==undefined} onOpenChange={v=>setConsent(v?revision:undefined)}
            title="Process this thread next" description={s?.title}
            trigger={<button type="button" className={secondary} disabled={busy}><ArrowUp size={16} aria-hidden/>Process next</button>}
            actions={<><button className={textButton} onClick={()=>setConsent(undefined)}>Cancel</button>
              <button className={primary} disabled={busy || consent!==revision} onClick={()=>{setConsent(undefined);suggested("start");}}>Process next</button></>}>
            <p>Move this thread ahead of routine analysis. The current job will finish first. You can leave this page. The thread stays {settled?"settled":"open"}.</p>
            <p>Product will include the reports after the final section. This does not approve any guidance.</p>
            <CostNotice limit={limit}/>
            {consent!==revision && <p role="alert">This thread changed. Close this dialog and check the latest progress.</p>}
          </FormDialog>:null}
        {(canStart || (ready && !paused)) && !background && <FormDialog open={dialog==="analysis"} onOpenChange={v=>show(v?"analysis":undefined)}
          title="Check one section" description="This runs one Sol analysis from your subscription."
          trigger={<button type="button" className={textButton} disabled={busy}>{ready && !upgrade?"Recheck analysis":"Analyze one section"}</button>}
          actions={<button type="button" className={primary} disabled={busy} onClick={()=>{show(undefined);check();}}>
            {resume?failed?"Retry missing section":"Analyze next section":progress?"Restart analysis":failed?"Retry analysis":upgrade?"Check full conversation":canStart?"Analyze outcomes":"Restart analysis"}
          </button>}>
          <p>The Mac sends selected, redacted messages. Redaction can miss private details. Additional sections need a separate request.</p>
          {task==="analyze" && auto!==false && <p>Future completed runs can update automatically.</p>}
          {c && <p>{c.shortened} messages have more text to check. Incoming notices and system entries cannot establish your decisions.</p>}
          {previous && <p>Last analyzed {new Date(previous.analyzed).toLocaleString()}</p>}
        </FormDialog>}
        </div>}>
        {c && !outdated && <p>{c.included} of {previous!.messages} eligible messages{c.sections>1 && <> · {c.section} of {c.sections} sections</>}{c.excluded>0 && <> · {c.excluded} excluded</>}</p>}
        {progress && c && !outdated && <progress aria-label="Sections analyzed" value={c.section} max={c.sections} className="my-2 block h-1.5 w-full overflow-hidden rounded-full accent-form-accent"/>}
        {failed && <p>The last check failed. Earlier results are saved.</p>}
        {background && <p>Up to {item.background} more {item.background===1?"section":"sections"}. {item.processing?"The current section will finish even if you pause.":"The Mac will start after any active job."}</p>}
        {item.background===0 && <p>The approved analysis limit was reached. Select Process next to continue.</p>}
        {progress && !outdated && <p>{progress.outcomes?.length??0} draft outcomes found.</p>}
        {ready && k?.notices?.includes("source") && <p>T3 returned some messages without completed, readable text. They could not be analyzed.</p>}
        {ready && upgrade && c && <p>This older analysis did not record which limit it reached. The timeline and outcomes shared one warning.</p>}
        {ready && k?.notices?.some(n=>n==="stages" || n==="decisions" || n==="open" || n==="requests") &&
          <p>The timeline, decisions or follow-ups were shortened. This does not limit the outcome list.</p>}
        {ready && k?.notices?.includes("releases") && <p>Only the latest release references are listed.</p>}
        {upgrade && !c && k.outcomes?.length===8 && <p>The older report reached its eight-outcome limit. Other changes may be missing.</p>}

      </Step>
      <Step state={problem?"attention":verification.state==="verified"?"done":"waiting"} title="Product"
        value={!ready && !problem?"Waiting for analysis":verification.label}>
        {!ready && <p>Product updates after the final section.</p>}
        {ready && verification.state==="verified" && <p>Product cites these reports. Reported changes do not approve guidance or confirm a release.</p>}
        {ready && !k?.outcomes?.length && <p>{k?.outcomes?"No product change identified. Product can still find the summary.":"This older summary has no feature outcomes yet."}</p>}
        {ready && !k?.outcomes?.length && findKnowledge && s && <button className={textButton} onClick={()=>findKnowledge(s.title,threadId)}>Find related decisions in Product</button>}
      </Step>
    </div>
    <section className="space-y-2 border-t border-form-line py-4">
      <h3 className="text-base font-semibold">Next steps{list.length>0?" · "+open+" to review":""}</h3>
      {item.note && <p className="whitespace-pre-wrap">Your note · {item.note}</p>}
      {!ready && <p>{inputNeeded?"Respond in T3 to continue.":active?"DearBuild can check the latest messages once the run ends.":background?"No action needed while the Mac works.":priority?eligible?"To keep working, choose Process next instead of settling.":"Select Process next to prioritize analysis.":historyHold?"Resume history analysis in Work.":"Wait for the latest analysis."} Follow-ups are not yet verified.</p>}
      {ready && upgrade && priority && <p>Select Process next to check the conversation again and update Product.</p>}
      {ready && !upgrade && k?.partial && <p>Check the missing messages in T3. Recheck analysis when they are available.</p>}
      {ready && !open && !needsReview && <p>No outstanding follow-ups found in this report.</p>}
      {checkRelease && <p>{proof==="excluded"?"A linked release is no longer included.":"A reported release needs verification."} Check release history below.</p>}
      {problem && <p>Review the marked reports under Outcomes.</p>}
      {list.length>0 && <ul className="divide-y divide-form-line">{list.map((q,i)=>{
        const state=item.review?.[i];
        const change=(state:"resolved"|"dismissed"|null)=>void read({kind:"review",threadId,revision,index:i,state});
        return <li className="flex flex-wrap items-center justify-between gap-x-3 py-2" key={i}>
          <p className="min-w-0 flex-1 basis-72">{q.text} <span className="text-xs text-form-muted">· Message #{q.position}</span></p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {state?<>{state==="resolved"?"Resolved":"Dismissed"}<button className={textButton} disabled={busy} onClick={()=>change(null)}>Restore</button></>:<>
              <button className={secondary} disabled={busy} onClick={()=>draft(q.text)}>Create follow-up</button>
              <button className={textButton} disabled={busy} onClick={()=>change("resolved")}>Mark resolved</button>
              <button className={textButton} disabled={busy} onClick={()=>change("dismissed")}>Dismiss</button>
            </>}
          </div>
        </li>;
      })}</ul>}
    </section>
    <ThreadProduct {...{item,edition,newer,findKnowledge,verification}}/>
    {k && <FormDialog wide open={dialog==="decisions"} onOpenChange={v=>show(v?"decisions":undefined)}
      trigger={<button type="button" className={textButton}>Goal and decisions · {k.decisions.length} reported{!ready?" · Earlier result":""}</button>}
      title={k.agentBrief?"Original agent brief":"Original goal"} description={"Run "+k.runs+" · "+k.ownerMessages+" messages from you"}>
      <p>{k.intent.text}</p>
      <p className="text-xs text-form-muted">Message #{k.intent.position} · Only approved guidance sets Product rules.</p>
      {k.decisions.map((d,i)=><div key={i}>
        <p className="font-medium">{d.text}</p>{d.reason&&<p>{d.reason}</p>}
        <p className="text-xs text-form-muted">Your message #{d.position}</p>
      </div>)}
      <h3 className="font-semibold">Progress</h3>
      {k.stages.map((d,i)=><p key={i}>{d.text} <span className="text-xs text-form-muted">#{d.position}</span></p>)}
    </FormDialog>}
  </section>;
}
