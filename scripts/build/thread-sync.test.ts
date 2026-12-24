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
