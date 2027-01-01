import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {scanThreads,syncThreads} from "./thread-sync";
import type {SyncJob} from "../../lib/build/thread-sync";

const projectId=randomUUID(),id=randomUUID(),environment=randomUUID();
const original={threadId:id,projectId,parentThreadId:null,createdBy:"user",title:"A task",latestRunId:"run",
  updatedAt:new Date().toISOString(),snoozed:false,pinned:false,blockedOnThreadWait:false,waitingForInput:false,
  pendingBackgroundTasks:[],settled:false,status:"completed",archived:false,activeRunId:null,pendingRequestCount:0,
  link:`https://app.t3.codes/threads/${environment}/${id}`};
const job:SyncJob={apps:[],tracked:[id],instruction:null,sync:randomUUID()};
const config={projectId,directory:"",checkout:""};
test("discovery is project scoped, deduplicated and contains no messages",async()=>{
  const results=await scanThreads(config,job,async name=>{
    assert.equal(name,"t3_thread_list");
    return {projectId,nextCursor:null,threads:[{...original,secret:"not shared"},original,
      ...[{createdBy:"agent"},{projectId:"elsewhere"},{parentThreadId:id},{readOnly:true},{archived:true}].map(o=>{
        const threadId=randomUUID();return {...original,threadId,link:original.link.replace(id,threadId),...o};
      })]};
  });
  assert.equal(results.length,1);
  assert.equal(results[0].id,id);
  assert.ok(!JSON.stringify(results).includes("not shared"));
});
async function attempt(patch:Record<string,unknown>,opening=false,allow=true,child=false) {
  const calls:string[]=[];
  let row={...original,settled:opening};
  const call=async(name:string)=>{
    if(name==="t3_thread_read") return {thread:row};
    return {projectId,nextCursor:null,threads:child?[row,{...row,threadId:randomUUID(),parentThreadId:id}]:[row]};
  };
  const [item]=await scanThreads(config,job,call);
  const input:SyncJob={...job,instruction:{item,revision:randomUUID(),operation:opening?"reopen":"settle"}};
  Object.assign(row,patch);
  const write=async(key:string)=>{assert.equal(key,id);calls.push("write");row={...row,settled:!opening};throw Error("Lost response");};
  await syncThreads({...config,...(opening?{reopen:write}:{settle:write})},input,call,async m=>{
    if(m.action==="sync-check"){calls.push("check");return allow?input:null;}
    if(m.action!=="sync-result") throw Error("unexpected request");
    calls.push(m.verified?"verified":"review");
  });
  return calls;
}
test("settle and reopen confirm the postcondition without retries",async()=>{
  for(const open of [false,true]) assert.deepEqual(await attempt({},open),["check","write","verified"]);
  assert.deepEqual(await attempt({},false,false),["check","review"]);
  assert.deepEqual(await attempt({},false,true,true),["review"]);
});
test("changes, protection and incomplete evidence prevent organization",async()=>{
  for(const patch of [{latestRunId:"other"},{snoozed:true},{pendingRequestCount:1},{pinned:true},{pinned:undefined},
    {pendingBackgroundTasks:[{}]},{waitingForInput:true},{readOnly:true},{status:"running"},{activeRunId:"new"}]){
    assert.deepEqual(await attempt(patch),["review"]);
  }
});

test("historical discovery reads one requested page beyond entry 2000, without organization writes",async()=>{
  const keys=Array.from({length:60},()=>randomUUID());
  const roots=keys.map(threadId=>({...original,threadId,settled:true,link:original.link.replace(id,threadId)}));
  // T3's list contract omits fields which only a detail read verifies.
  Object.assign(roots[0],{archived:undefined,pendingRequestCount:undefined,pinned:null,waitingForInput:null,
    blockedOnThreadWait:null,pendingBackgroundTasks:null,readOnly:null});
  const excluded=[{projectId:"elsewhere"},{archived:true},{createdBy:"agent"},{parentThreadId:id},
    {readOnly:true},{pinned:true},{snoozed:true},{settled:false},{activeRunId:"busy"},{pendingRequestCount:1},
    {pendingBackgroundTasks:[{}]},{waitingForInput:true},{status:"running"}].map(o=>({...original,settled:true,...o}));
  const calls:number[]=[];
  await syncThreads(config,{...job,backfill:2600},async(name,args)=>{
    assert.equal(name,"t3_thread_list");
    assert.equal(args.projectId,projectId);
    calls.push(Number(args.cursor));
    return args.cursor===0 ? {threads:[original],projectId,nextCursor:null} :
      {threads:[...roots,...excluded,roots[0]],projectId,nextCursor:2700};
  },async report=>{
    assert.equal(report.action,"sync-result");
    assert.equal(report.verified,false);
    assert.deepEqual(report.backfill?.roots.map(r=>r.id),keys);
    assert.equal(report.backfill?.scanned,roots.length+excluded.length+1);
    assert.equal(report.backfill?.next,2700);
    assert.deepEqual(Object.keys(report.backfill!.roots[0]),["id","updated"]);
  });
  assert.deepEqual(calls,[0,2600]);
});
test("invalid history cursors do not advance a checkpoint or discard the current scan",async()=>{
  await syncThreads(config,{...job,backfill:200},async(_name,args)=>({
    projectId,nextCursor:args.cursor===0?null:200,threads:[original]
  }),async report=>{
    assert.equal(report.action,"sync-result");
    assert.equal(report.items?.[0].id,id);
    assert.equal(report.backfill,undefined);
  });
});

test("Work release does not enqueue a moved commit, revoked request, protected task or changed run",async()=>{
  for(const problem of ["commit","approval","run","busy","none"]){
    const row={...original,worktreePath:"/example",branch:"work/task"};
    const call=async(name:string)=>{
      if(name==="t3_thread_read")return {thread:row};
      assert.equal(name,"t3_thread_list");
      return {projectId,nextCursor:null,total:1,threads:[row]};
    };
    const [item]=await scanThreads(config,job,call);
    const candidate={branch:row.branch,head:"a".repeat(40),base:"b".repeat(40),commits:1,files:1,binding:"1".repeat(64)};
    const request:SyncJob={...job,instruction:{item,revision:randomUUID(),operation:"queue-release",independent:environment,candidate}};
    if(problem==="busy") row.pinned=true;
    let sends=0,verified=false;
    await syncThreads({...config,workRelease:async(target,_call,approval)=>{
      assert.equal(target.id,id);
      if(approval) {
        sends++;
        return {...candidate,job:{id:3,state:"queued"}};
      }
      return problem==="commit"?{...candidate,head:"c".repeat(40)}:candidate;
    }},request,call,async m=>{
      if(m.action==="sync-check"){
        if(problem==="run")row.latestRunId="different";
        return problem==="approval"?null:request;
      }
      if(m.action==="sync-result")verified=m.verified && m.release?.job?.id===3;
    });
    assert.equal(sends,problem==="none"?1:0,problem);
    assert.equal(verified,problem==="none",problem);
  }
});
