"use client";
import {useContext,useEffect,useState,type ComponentProps} from "react";
import {FormDialog} from "@/components/form";
import type {InventoryItem,SyncCommand,SyncView} from "@/lib/build/thread-sync";
import {canQueue,type ReleaseRecord} from "@/lib/build/work-release";
import {DeploymentContext,labels} from "./deployments";

export function useWorkRelease(data:SyncView|undefined,id:string,revision:string,source:InventoryItem["source"]="external"){
  const snapshot=useContext(DeploymentContext);
  const review=data?.releases?.find(r=>r.source===source && r.id===id && r.threadRevision===revision);
  const job=review?.report?.job;
  const latest=snapshot && Math.abs(Date.now()-snapshot.observed)<60000 &&
    snapshot.rows.find(r=>r.id===job?.id && review?.report?.head.startsWith(r.sha));
  const state=(latest && latest.state)||job?.state;
  return {review,state,busy:!!state && !["accepted","blocked","failed"].includes(state)};
}

export function NativeRelease(props:Omit<ComponentProps<typeof WorkRelease>,"review"|"state">) {
  const {review,state}=useWorkRelease(props.data,props.item.id,props.revision,"app");
  return <WorkRelease {...props} review={review} state={state}/>;
}

export function WorkRelease({item,data,revision,review,state,disabled,request,hold}:{
  item:InventoryItem;data:SyncView;revision:string;review?:ReleaseRecord;
  state?:keyof typeof labels;disabled:boolean;request:(command:SyncCommand)=>Promise<void>;hold:(open:boolean)=>void
}){
  const [dialog,open]=useState<{approval:string;revision:string}>();
  const [checked,confirm]=useState(false);
  useEffect(()=>()=>hold(false),[hold]);
  const candidate=review?.report;
  const target={id:item.id,version:item.version,threadRevision:revision,revision:data.revision};
  const retry=state==="blocked" || state==="failed";
  const fresh=!!review && Date.now()-review.checked<180000 && review.version===item.version;
  const ready=!!candidate && canQueue(candidate) && fresh && state===candidate.job?.state;
  const stale=!ready || dialog?.revision!==data.revision || dialog.approval!==candidate?.binding;
  function close(){open(undefined);confirm(false);hold(false);}
  return <section aria-label="Deployment review" className="min-w-0 max-w-full text-sm [overflow-wrap:anywhere]">
    {candidate && <div>
      <span className="font-medium">{candidate.branch}</span> · <code>{candidate.head.slice(0,10)}</code>
      {state && candidate.job ? <p role="status">Release #{candidate.job.id} · {labels[state]}</p> :
        <p>{candidate.commits} commits · {candidate.files} changed files</p>}
      {!candidate.files && !state && <p>No changes to deploy.</p>}
    </div>}
    {review && !candidate && <p role="alert">Release unconfirmed. Check the registered checkout, pushed branch and queue before trying again.</p>}
    {retry && <p>Review the failure and check the branch before approving a retry.</p>}
    <div className="flex flex-wrap items-center gap-3">
      <button className="min-h-11 font-medium text-form-accent disabled:opacity-50" disabled={disabled || !!dialog}
        onClick={()=>void request({kind:"review-release",...target})}>{review || item.source==="app"?"Check release":"Review deployment"}</button>
      {candidate && (ready || dialog) && <FormDialog open={!!dialog} onOpenChange={value=>{
        if(!value) return close();
        open({approval:candidate.binding,revision:data.revision});hold(true);
      }} title={retry?"Retry deployment":"Deploy this revision"} description={item.title}
        trigger={<button disabled={disabled} className="min-h-11 rounded-full bg-form-accent px-4 font-medium text-white disabled:opacity-50">
          {retry?"Review retry":"Deploy"}</button>}
        actions={<>
          <button onClick={close}>Cancel</button>
          <button className="min-h-11 rounded-full bg-form-accent px-4 text-white disabled:opacity-50"
            disabled={!checked || disabled || stale} onClick={()=>{
              if(stale || !checked || disabled) return;
              close();
              void request({kind:"queue-release",...target,head:candidate.head,approval:candidate.binding,confirmed:true});
            }}>{retry?"Approve retry":"Approve and queue"}</button>
        </>}>
        <p className="break-all">{candidate.branch} · {candidate.head}</p>
        {retry && !candidate.commits ?
          <p>Already merged into {candidate.base.slice(0,10)}. The last deployment failed. Confirm the keeper can retry the same revision.</p> :
          <p>{candidate.commits} commits · {candidate.files} changed files against release {candidate.base.slice(0,10)}.</p>}
        <p>The Mac checked the pushed revision and clean checkout. Review the changes and test results in this thread. The keeper verifies the release.</p>
        <label className="flex items-start gap-2"><input type="checkbox" checked={checked} onChange={e=>confirm(e.target.checked)}/>
          I reviewed the changes and tests. I approve one production deployment of this revision.</label>
        {stale && <p role="alert">Review expired or changed. Check the release again.</p>}
      </FormDialog>}
    </div>
  </section>;
}
