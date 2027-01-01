"use client";
import {WorkRelease,useWorkRelease} from "./work-release";
import {useEffect,useRef,useState} from "react";
import {Check,RefreshCw} from "lucide-react";
import {FormDialog} from "@/components/form";
import {backgroundLimit,matchesCompletedRun,type TrackedThread} from "@/lib/build/tracked-threads";
import type {InventoryItem,SyncCommand,SyncView} from "@/lib/build/thread-sync";
import {needsCoverage} from "@/lib/build/thread-knowledge";
import {launchId} from "@/lib/build/thread-identity";

export const primary="inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-form-accent px-5 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50";
export const secondary="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full bg-form-soft px-4 py-2 text-sm font-medium disabled:opacity-50";
export const textButton="inline-flex min-h-10 items-center gap-1.5 text-sm font-medium text-form-accent hover:underline disabled:opacity-50";

export function CostNotice({limit=backgroundLimit}:{limit?:number}){
  return <p className="text-sm text-form-muted">Sol receives selected messages after the Mac removes sensitive text. Some private details can remain.
    {" "}This uses up to {limit} {limit===1?"analysis":"analyses"} from your subscription. It stops if the conversation changes or a check fails.</p>;
}

export function canFinish(item:InventoryItem|undefined,row:TrackedThread,data:SyncView|undefined){
  const s=row.snapshot;
  return !!s && !!data && !!item && !item.settled && item.state==="finished" && !s.settled && s.runs>0 &&
    item.updated===s.updated && item.title===s.title && (!row.requested || (row.analysis==="queued" && row.processing===false)) &&
    !(row.background && row.background>0) && s.status==="completed" &&
    !(s.pending||s.waiting||s.background||s.pinned||s.snoozed) && data.result!=="unavailable";
}

type Props={
  row:TrackedThread;item?:InventoryItem;data?:SyncView;locked:boolean;offline:boolean;error:string;
  request:(c:SyncCommand)=>Promise<void>;refresh:()=>void;
  hold:(open:boolean)=>void;
};

export function ThreadFinish({row,item,data,locked,offline,error,request,refresh,hold}:Props){
  const {snapshot:s,threadId}=row;
  const [ticket,setTicket]=useState<{version:string;revision:string;threadRevision:string}>();
  const [submitted,setSubmitted]=useState<string>();
  const focused=useRef<string|null>(null);
  useEffect(()=>()=>hold(false),[hold]);
  const settled=item?.settled??s?.settled;
  const current=matchesCompletedRun(s,row.knowledge) && !!row.knowledge?.outcomes && !needsCoverage(row.knowledge) && !row.progress && !row.analysis;
  const historyPaused=row.historical && !data?.backfill?.enabled;
  const settleOnly=current || historyPaused;
  const working=!!s && ["running","preparing","queued","starting"].includes(s.status);
  const inFlight=(row.background??0)>0;
  const release=useWorkRelease(data,threadId,row.revision);
  const available=!offline && !locked && canFinish(item,row,data);
  const allow=available && !release.busy;
  const needsScan=!offline && !settled && !item && !!data && !error && !locked && !ticket && !!s;
  useEffect(()=>{
    // Only the open record mounts this control. Once per visit, bring it
    // into the Mac's bounded scan even if 50 older threads precede it.
    if(!needsScan || focused.current===threadId || document.visibilityState!=="visible") return;
    focused.current=threadId;
    void request({kind:"scan",focus:threadId});
  },[needsScan,threadId,request]);
  useEffect(()=>{
    if(settled || (submitted && !data?.pending && data?.result!=="review" && data?.revision!==submitted)) setSubmitted(undefined);
  },[settled,submitted,data?.pending,data?.result,data?.revision]);
  const stale=!!ticket && (ticket.threadRevision!==row.revision || ticket.version!==item?.version || ticket.revision!==data?.revision);
  function close(){setTicket(undefined);hold(false);}
  function send(background:boolean){
    if(!ticket || stale || !allow) return;
    close();
    setSubmitted(ticket.revision);
    void request({kind:"finish",id:threadId,...ticket,background});
  }
  const reason=offline && submitted && !settled?"Settlement is unconfirmed. Check the Mac connection before trying again.":
    offline?"Live updates are unavailable. Check the Mac connection to continue.":
    error?error:submitted && data?.pending && data.revision!==submitted?"The Mac is checking T3 before settlement.":
    data?.result==="review" && submitted?"T3 did not confirm settlement. Check the Mac connection and unfinished child tasks.":
    data?.pending?"Checking T3…":settled?"":item?.state==="protected" || s?.pinned || s?.snoozed?"Unpin or unsnooze this thread in T3 first.":
    release.busy?"Wait for the release result before settling.":
    inFlight?"Pause background analysis before settling.":row.processing?"Wait for the current section to finish.":
    !item && !working?"Refresh T3 to verify this conversation.":item?.state==="busy" && !working?"T3 still has active work.":
    s?.status==="completed" && !allow && !locked?"Refresh T3 to check the latest run.":"";
  return <div className="flex min-w-0 flex-col items-start gap-1 sm:max-w-72 sm:items-end sm:text-right">
    {!settled && s?.branch && item && data?.releases && item.state==="finished" &&
      <WorkRelease item={item} data={data} revision={row.revision} review={release.review} state={release.state}
        request={request} hold={hold} disabled={!available || !!ticket || !!row.requested}/>}
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      {!settled && <FormDialog open={!!ticket} onOpenChange={open=>{
        if(!open) return close();
        if(!item || !data || !allow) return;
        setTicket({version:item.version,revision:data.revision,threadRevision:row.revision});hold(true);
      }} title="Finish & settle" description={s?.title}
        trigger={<button type="button" className={primary} disabled={!allow}><Check size={17} aria-hidden/>Finish &amp; settle</button>}
        actions={<>
          <button type="button" className={textButton} onClick={close}>Cancel</button>
          {!settleOnly && !row.requested && <button type="button" className={secondary} disabled={!allow || stale} onClick={()=>send(false)}>Settle only</button>}
          <button type="button" className={primary} disabled={!allow || stale} onClick={()=>send(!settleOnly)}>{historyPaused && !current?"Settle only":"Finish & settle"}</button>
        </>}>
        <p>Hide this conversation from active lists in T3 and Work. Search still finds it.</p>
        {historyPaused && !current && <p>History analysis is paused. This will only settle the conversation.</p>}
        {!settleOnly && <>
          <p>You can leave after confirming. The Mac will finish the analysis and update Product once T3 confirms settlement.</p>
          {row.progress && <p>If T3 changes the saved date during settlement, analysis starts again at the first section.</p>}
          <CostNotice/>
          {!row.requested && <p className="text-sm">Settle only skips the extra analysis. Existing automatic settings stay the same.</p>}
        </>}
        <p className="text-sm">This keeps the conversation and branch. T3 can remove an idle checkout after verified publication. It does not approve guidance or import private history.</p>
        {stale && <p role="alert">This thread changed. Close this dialog and refresh T3.</p>}
      </FormDialog>}
      {settled && item && data && !launchId.safeParse(threadId).success &&
        <Reopen item={item} data={data} request={request} disabled={locked||offline||item.state!=="finished"}/>}
      <button className={textButton} disabled={locked || !!ticket} onClick={()=>{
        refresh();
        void request(offline?{kind:"read"}:{kind:"scan",focus:threadId});
      }}><RefreshCw size={14} aria-hidden/>{offline?"Check connection":"Refresh T3"}</button>
    </div>
    {reason && <p role={error?"alert":"status"} className="text-xs leading-5 text-form-muted">{reason}</p>}
  </div>;
}

function Reopen({item,data,request,disabled}:{item:InventoryItem;data:SyncView;request:Props["request"];disabled:boolean}){
  const [open,setOpen]=useState(false);
  return <FormDialog open={open} onOpenChange={setOpen} title="Reopen in T3" description={item.title}
    trigger={<button className={secondary} disabled={disabled}>Reopen in T3</button>}
    actions={<button className={primary} disabled={disabled} onClick={()=>{
      setOpen(false);
      void request({kind:"reopen",id:item.id,version:item.version,revision:data.revision});
    }}>Confirm reopen</button>}>
    <p>Return this conversation to the active list. No prompt will be sent.</p>
  </FormDialog>;
}
