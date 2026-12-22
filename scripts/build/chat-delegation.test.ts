import test from "node:test";
import assert from "node:assert/strict";
import { watchDelegation } from "./chat-delegation";

const target={projectId:"project",thread:"root",branch:"branch",checkout:"/test",model:"gpt-6.2-sol",route:"sol-medium" as const};
const at=(n:number)=>new Date(1000*n).toISOString();
const parent={threadId:target.thread,projectId:target.projectId,parentThreadId:null,latestRunId:"turn",status:"completed",activeRunId:null};
const child={...parent,parentThreadId:target.thread,threadId:"child",relationshipToParent:"subagent",model:target.model,
  createdBy:"agent",createdAt:at(2),runtimeMode:"approval-required",providerInstanceId:"codex",
  branch:target.branch, worktreePath:target.checkout, archived:false, pendingRequestCount:0,runCount:1,latestRunId:"child-run"};
const run={runId:"child-run",model:target.model,executedModel:target.model,providerInstanceId:"codex",status:"completed",
  requestedAt:at(3),completedAt:at(4)};
async function observe(override:{listed?:object;detail?:object;actual?:object;previous?:boolean;multiple?:boolean;changed?:boolean;partial?:boolean;
  config?:object; nested?:boolean; unrelated?:boolean}={}) {
  let phase=0;
  let reads=0;
  const verify=await watchDelegation(target,async(name,args)=>{
    if(name==="t3_thread_list"){
      assert.equal(args.includeSubagents,true);
      assert.equal(args.projectId,target.projectId);
      const rows:object[]=[parent,{...child,parentThreadId:"other",threadId:"unrelated"}];
      if(args.cursor===0)phase++;
      if(phase>1 || override.previous)rows.push({...child,...override.listed});
      if(phase>1 && override.multiple)rows.push({...child,threadId:"another"});
      if(phase>1 && (override.nested || override.unrelated)){
        rows.unshift({...child,threadId:"grandchild",parentThreadId:override.nested?"child":"unrelated"});
        return args.cursor===0 ? {threads:rows.slice(0,1),total:rows.length,nextCursor:1}
          : {threads:rows.slice(1),total:rows.length,nextCursor:null};
      }
      return {threads:rows,nextCursor:override.partial?100:null};
    }
    if(name==="t3_thread_configure") {
      assert.deepEqual(args,{threadId:"child"});
      return override.config ?? {threadId:"child",runtimeMode:"approval-required",interactionMode:"default",
        modelSelection:{model:target.model,instanceId:"codex",options:{reasoningEffort:"medium"}}};
    }
    assert.equal(name,"t3_thread_read");
    assert.equal(args.maxCharsPerItem,1);
    assert.equal(args.limit,1);
    reads++;
    if(args.threadId===target.thread)return {thread:parent,recentRuns:[{...run,runId:override.changed?"another":"turn",requestedAt:at(1),completedAt:at(5)}]};
    assert.equal(args.threadId,child.threadId);
    return {thread:{...child,...override.detail},recentRuns:[{...run,...override.actual}]};
  });
  return {value:await verify("turn"),reads};
}
test("a delegated result needs the planned reasoning setting on the exact child",async()=>{
  const config={threadId:"child",runtimeMode:"approval-required",interactionMode:"default",
    modelSelection:{model:target.model,instanceId:"codex",options:[{id:"reasoningEffort",value:"medium"}]}};
  assert.equal((await observe({config})).value,"confirmed");
  for (const bad of [{sequence:2},{...config,threadId:target.thread},{...config,runtimeMode:"full-access"},
    {...config,modelSelection:{...config.modelSelection,options:{reasoningEffort:"high"}}},
    {...config,modelSelection:{...config.modelSelection,options:[]}}])
    assert.equal((await observe({config:bad})).value,"unconfirmed");
});
test("a fresh child cannot delegate again, even if the nested thread appears first",async()=>{
  assert.equal((await observe({unrelated:true})).value,"confirmed");
  assert.deepEqual(await observe({nested:true}),{value:"unconfirmed",reads:0});
});
test("a fresh direct child must report the planned model in the same checkout and parent run",async()=>{
  assert.deepEqual(await observe(),{value:"confirmed",reads:2});
  for(const listed of [{parentThreadId:"other"},{projectId:"other"},{relationshipToParent:"fork"},{model:"other"},
    {pendingBackgroundTasks:[{kind:"monitor"}]}, {blockedOnThreadWait:true}, {runtimeMode:"full-access"},{status:"running"},{waitingForInput:true}])
    assert.deepEqual(await observe({listed}),{value:"unconfirmed",reads:0});
  for (const variant of [{previous:true},{partial:true},{multiple:true}])
    assert.deepEqual(await observe(variant),{value:"unconfirmed",reads:0});
});
test("a different branch, stale handoff or missing actual model cannot satisfy verification",async()=>{
  for(const detail of [{pendingBackgroundTasks:[{}]}, {blockedOnThreadWait:true}, {worktreePath:"/other"},{branch:"other"},{runCount:2},{pendingRequestCount:1},{activeRunId:"new"}])
    assert.equal((await observe({detail})).value,"unconfirmed");
  for(const actual of [{runId:"other"},{executedModel:undefined},{executedModel:"other"},{requestedAt:at(1)},{completedAt:at(6)}])
    assert.equal((await observe({actual})).value,"unconfirmed");
  assert.equal((await observe({changed:true})).value,"unconfirmed");
});
