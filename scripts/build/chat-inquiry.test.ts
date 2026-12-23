import test from "node:test";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { inspectDelegatedInquiry, inspectInquiry, inspectRunningInput } from "./chat-inquiry";

const target={thread:"thread",run:"run",model:"gpt-6.2-sol",route:"sol-medium" as const,count:2,projectId:"project",checkout:"/path",turn:"turn",branch:"branch"};
const thread={threadId:target.thread,projectId:target.projectId,model:target.model,providerInstanceId:"codex",
  activeRunId:target.run,latestRunId:target.run,worktreePath:target.checkout,branch:target.branch,runCount:target.count,
  parentThreadId:null,status:"waiting",settled:false,archived:false,snoozed:false,runtimeMode:"approval-required",
  interactionMode:"default",pendingRequestCount:1,pendingQuestionRequestIds:["ticket"]};
const question={id:"screens",header:"Layout",question:"Which widths?",multiSelect:true,allowCustomAnswer:false,
  options:[{label:"Phone",description:""},{label:"Desktop",description:""}]};
function setup() {
  const values={thread:{...thread},question:{...question},writes:0,reads:0,lose:false};
  const open=()=>inspectInquiry(target,async(name,args)=>{
    assert.equal(args.threadId,target.thread);
    if(name==="t3_thread_read")return {thread:values.thread};
    assert.equal(name,"t3_pending_request");
    if(args.action==="read"){
      values.reads++;
      return {requestId:"ticket",questions:[values.question]};
    }
    assert.equal(args.action,"respond");
    assert.deepEqual(args.answers,{screens:["Desktop","Phone"]});
    values.writes++;
    if(values.lose) throw Error("Lost acknowledgement");
    return {sequence:2};
  });
  return {values,open};
}

test("a running task with pending commands reports only a notice for its own active run",async()=>{
  const run={runId:target.run,model:target.model,providerInstanceId:"codex",status:"running",completedAt:null};
  for (const askOnly of [true,false]) {
    const calls:string[]=[];
    async function notice(change={},span={}) {
      const observed=await inspectRunningInput(askOnly?{...target,askOnly:true}:target,async(name,args)=>{
        calls.push(name);
        assert.deepEqual(args,{threadId:target.thread,view:"messages",limit:1,runLimit:1,maxCharsPerItem:1});
        return {thread:{...thread,status:"running",pendingRequestCount:3,pendingQuestionRequestIds:undefined,
            interactionMode:askOnly?"plan":"default",...change},recentRuns:[{...run,...span}]};
      },()=>true);
      assert.deepEqual(calls.splice(0),["t3_thread_read"]);
      assert.equal(observed?.question,undefined);
      return !!observed;
    }
    assert.equal(await notice(),true);
    for (const change of [{pendingRequestCount:0},{pendingRequestCount:-1},{activeRunId:"other"},
      {latestRunId:"other"},{projectId:"other"},{threadId:"other"},{branch:"other"},{worktreePath:"other"},
      {interactionMode:askOnly?"default":"plan"},{model:"other"},{runCount:1},{runtimeMode:"full-access"},
      {parentThreadId:"parent"},{archived:true},{status:"completed"},{settled:true}]) {
      assert.equal(await notice(change),false);
    }
    for (const change of [{runId:"other"},{model:"other"},{executedModel:"other"},{status:"completed"},
      {completedAt:new Date().toISOString()},{providerInstanceId:"other"}]) {
      assert.equal(await notice({},change),false);
    }
  }
  assert.equal(await inspectRunningInput(target,async()=>{throw Error("transport lost");},()=>true),undefined);
});

test("running Ask only and task questions keep one receipt when the run starts waiting",async()=>{
  for (const askOnly of [false,true]) {
    const owner=askOnly?{...target,askOnly:true as const}:target;
    let status="running", writes=0;
    const call=async(name:string,args:Record<string,unknown>)=>{
      assert.equal(args.threadId,target.thread);
      if(name==="t3_thread_read")return {thread:{...thread,status,interactionMode:askOnly?"plan":"default"},
        recentRuns:[{runId:target.run,model:target.model,providerInstanceId:"codex",status,completedAt:null}]};
      assert.equal(name,"t3_pending_request");
      if(args.action==="read")return {requestId:"ticket",questions:[question]};
      assert.deepEqual(args,{action:"respond",threadId:target.thread,requestId:"ticket",answers:{screens:["Phone"]}});
      writes++;
      return {sequence:4};
    };
    const active=(await inspectRunningInput(owner,call,()=>true))?.question;
    assert.ok(active);
    status="waiting";
    assert.deepEqual((await inspectInquiry(owner,call))?.offer,active.offer);
    assert.equal(await active.respond({ok:true,ref:active.offer.ref,answers:[[0]]}),true);
    assert.equal(writes,1);
  }
});

test("a running question requires complete request coverage and fresh run evidence before each answer",async()=>{
  const live={...thread,status:"running"};
  const run={runId:target.run,model:target.model,providerInstanceId:"codex",status:"running",completedAt:null};
  let state={thread:live,recentRuns:[run]};
  let reads=0, writes=0;
  const call=async(name:string,args:Record<string,unknown>)=>{
    if(name==="t3_thread_read")return state;
    if(args.action==="read"){
      reads++;
      return {requestId:"ticket",questions:[question]};
    }
    writes++;
    return {sequence:4};
  };
  const open=(enabled=true)=>inspectRunningInput(target,call,()=>enabled);
  assert.deepEqual(await open(false),{question:undefined});
  for (const change of [{pendingRequestCount:2},{pendingQuestionRequestIds:[]},
    {pendingRequestCount:2,pendingQuestionRequestIds:["ticket","ticket"]}]) {
    state={thread:{...live,...change},recentRuns:[run]};
    assert.deepEqual(await open(),{question:undefined});
  }
  assert.equal(reads,0);
  for (const changed of [
    {thread:{...live,pendingRequestCount:2},recentRuns:[run]},
    {thread:live,recentRuns:[{...run,runId:"other"}]},
    {thread:live,recentRuns:[{...run,executedModel:"other"}]},
    {thread:{...live,status:"waiting"},recentRuns:[{...run,status:"waiting",runId:"other"}]},
  ]) {
    state={thread:live,recentRuns:[run]};
    const active=(await open())?.question;
    assert.ok(active);
    state=changed;
    assert.equal(await active.respond({ok:true,ref:active.offer.ref,answers:[[1]]}),false);
  }
  assert.equal(writes,0);
});

test("the relay preserves existing answer references for both Ask only and task restarts",async()=>{
  const {turn,thread:threadId,run,model,count,checkout,branch,projectId}=target;
  const entry={requestId:"ticket",questions:[question]};
  for(const askOnly of [true,false]){
    const previous={turn,thread:threadId,run,model,count,...(askOnly?{askOnly:true}:{}),checkout,branch,projectId};
    const prior=createHash("sha256").update(JSON.stringify([previous,entry])).digest("hex");
    const item=await inspectInquiry(askOnly?{...target,askOnly:true}:target,async name=>
      name==="t3_thread_read"?{thread:{...thread,interactionMode:askOnly?"plan":"default"}}:entry);
    assert.equal(item?.offer.ref,prior);
  }
});

test("a native approval, extra request or another assignment never discloses a question", async()=>{
  for (const mismatch of [{pendingQuestionRequestIds:undefined},{pendingRequestCount:2},{activeRunId:"other"},
    {latestRunId:"other"},{projectId:"other"},{threadId:"other"},{branch:"other"},{worktreePath:"other"},
    {interactionMode:"plan"},{model:"other"},{runCount:1},{runtimeMode:"full-access"},{status:"completed"},{settled:true}]) {
    const {open,values}=setup();
    Object.assign(values.thread,mismatch);
    assert.equal(await open(),undefined);
    assert.equal(values.reads,0);
  }
  for(const mismatch of [{options:[{label:"A",description:"",value:"B"},{label:"B",description:""}]}, {question:"Enter an API key"},{initialAnswer:"private"},{options:[{label:"x",description:"",preview:"private"}]}]){
    const {open,values}=setup();
    Object.assign(values.question,mismatch);
    assert.equal(await open(),undefined);
  }
});

test("replies bind to the exact choices and the active run, with no second write after a lost response", async()=>{
  const {open,values}=setup();
  const question=await open();
  assert.ok(question);
  const receipt={ok:true,ref:question.offer.ref,answers:[[1,0]]};
  for (const answers of [["unexpected"],[[1,1]],[[2]],[[]],[[0],[1]]])
    assert.equal(await question.respond({...receipt,answers}),false);
  values.question.question="Replacement";
  assert.equal(await question.respond(receipt),false);
  const replacement=await open();
  assert.ok(replacement);
  values.thread.activeRunId="next";
  assert.equal(await replacement.respond({...receipt,ref:replacement.offer.ref}),false);
  assert.equal(values.writes,0);
  values.thread.activeRunId=target.run;
  values.lose=true;
  const last=await open();
  assert.ok(last);
  await assert.rejects(last.respond({...receipt,ref:last.offer.ref}),/Lost acknowledgement/);
  assert.equal(await last.respond({...receipt,ref:last.offer.ref}),false);
  assert.equal(values.writes,1);
});

test("two ordinary requests use separate references and only one answer at a time", async()=>{
  for (const askOnly of [false,true]) {
    const session={...target,...(askOnly?{askOnly:true as const}:{})};
    let ids=["second-ticket","first-ticket"];
    let pending=ids.length;
    const writes:string[]=[];
    const reads:string[]=[];
    const open=()=>inspectInquiry(session,async(name,args)=>{
      if(name==="t3_thread_read")return {thread:{...thread,interactionMode:askOnly?"plan":"default",
        pendingRequestCount:pending,pendingQuestionRequestIds:ids}};
      assert.equal(name,"t3_pending_request");
      const id=String(args.requestId);
      assert.equal(args.threadId,session.thread);
      if(args.action==="read"){
        reads.push(id);
        return {requestId:id,questions:[question]};
      }
      assert.equal(args.action,"respond");
      writes.push(id);
      assert.deepEqual(args.answers,{screens:["Desktop"]});
      return {sequence:3};
    });
    const first=await open();
    assert.ok(first);
    assert.deepEqual(reads,["first-ticket"]);
    assert.doesNotMatch(JSON.stringify(first.offer),/ticket/);
    const answer={ok:true,ref:first.offer.ref,answers:[[1]]};
    ids.reverse();
    assert.equal(await first.respond(answer),true);
    ids=["second-ticket"];
    pending=1;
    const second=await open();
    assert.ok(second);
    assert.notEqual(second.offer.ref,first.offer.ref);
    assert.equal(await second.respond(answer),false);
    pending=2; // An extra native permission appeared before the response.
    assert.equal(await second.respond({...answer,ref:second.offer.ref}),false);
    assert.deepEqual(writes,["first-ticket"]);
    assert.equal(await open(),undefined);
    ids=["second-ticket","second-ticket"];
    assert.equal(await open(),undefined);
    pending=1;
    ids=["second-ticket"];
    const again=await open();
    assert.equal(await again?.respond({...answer,ref:second.offer.ref}),true);
    assert.deepEqual(writes,["first-ticket","second-ticket"]);
  }
});

function delegatedFixture() {
  const at=(n:number)=>new Date(1000*n).toISOString();
  const task={kind:"subagent",childThreadId:"child",taskId:"assignment",awaited:true};
  const parent={...thread,status:"running",pendingRequestCount:0,pendingQuestionRequestIds:[],pendingBackgroundTasks:[task]};
  const child={...thread,threadId:"child",parentThreadId:target.thread,createdBy:"agent",createdAt:at(2),
    relationshipToParent:"subagent",activeRunId:"child-run",latestRunId:"child-run",runCount:1};
  const run={runId:"child-run",providerInstanceId:"codex",model:target.model,status:"waiting",requestedAt:at(3),completedAt:null};
  const state={parent,child,task,run,additional:false,partial:false,writes:0,reads:0,lose:false,effort:"medium",nested:false};
  const open=(baseline:string[]=[],role:"implementation"|"verification"="implementation")=>inspectDelegatedInquiry(target,async(name,args)=>{
    if(name==="t3_thread_list"){
      const threads=[parent,child,...state.additional?[{...child,threadId:"extra"}]:[]];
      if(state.nested) threads.push({...child,parentThreadId:"child",threadId:"nested"});
      return {threads,total:threads.length+Number(state.partial),nextCursor:null};
    }
    if(name==="t3_thread_configure") {
      assert.deepEqual(args,{threadId:"child"});
      return {threadId:"child",runtimeMode:child.runtimeMode,interactionMode:"default",
        modelSelection:{instanceId:"codex",model:target.model,options:{reasoningEffort:state.effort}}};
    }
    if(name==="t3_thread_read"){
      assert.equal(args.maxCharsPerItem,1);
      if(args.threadId===target.thread)return {thread:parent,recentRuns:[{...run,runId:target.run,requestedAt:at(1),status:"running"}]};
      assert.equal(args.threadId,"child");
      return {thread:child,recentRuns:[run]};
    }
    assert.equal(name,"t3_pending_request");
    assert.equal(args.threadId,"child");
    assert.equal(args.requestId,"ticket");
    if(args.action==="read"){
      state.reads++;
      return {requestId:"ticket",questions:[question]};
    }
    assert.equal(args.action,"respond");
    assert.deepEqual(args.answers,{screens:["Desktop"]});
    state.writes++;
    if(state.lose) throw Error("Reply lost");
    return {sequence:4};
  },baseline,role);
  return {state,open};
}

test("a running child can signal native input without releasing any form or answer",async()=>{
  const {open,state}=delegatedFixture();
  Object.assign(state.child,{status:"running",pendingRequestCount:3,pendingQuestionRequestIds:undefined});
  state.run.status="running";
  assert.deepEqual(await open(),{question:undefined});
  state.child.pendingRequestCount=0;
  assert.equal(await open(),undefined);
  state.child.pendingRequestCount=1;
  state.child.worktreePath="/different";
  assert.equal(await open(),undefined);
  state.child.worktreePath=target.checkout;
  state.run.runId="stale";
  assert.equal(await open(),undefined);
  assert.equal(state.reads,0);
  assert.equal(state.writes,0);
});

test("the assigned running child can ask in DearBuild before it enters the waiting state",async()=>{
  for (const role of ["implementation","verification"] as const) {
    const {open,state}=delegatedFixture();
    state.child.status=state.run.status="running";
    const item=(await open([],role))?.question;
    assert.ok(item);
    state.child.status=state.run.status="waiting";
    assert.deepEqual((await open([],role))?.question?.offer,item.offer);
    assert.equal(await item.respond({ok:true,ref:item.offer.ref,answers:[[1]]}),true);
    assert.equal(state.writes,1);
  }
});

test("a running child cannot combine its question with an approval or a changed assignment",async()=>{
  const {open,state}=delegatedFixture();
  state.child.status=state.run.status="running";
  state.child.pendingRequestCount=2;
  assert.deepEqual(await open(),{question:undefined});
  assert.equal(state.reads,0);
  state.child.pendingRequestCount=1;
  const item=(await open())?.question;
  assert.ok(item);
  state.task.taskId="different";
  assert.equal(await item.respond({ok:true,ref:item.offer.ref,answers:[[0]]}),false);
  assert.equal(state.writes,0);
});

test("a question from the one awaited agent stays on its exact child and never grants native permissions",async()=>{
  for(const role of ["implementation","verification"] as const){
    const {open,state}=delegatedFixture();
    const item=(await open([],role))?.question;
    assert.ok(item);
    assert.equal(item.offer.fields[0].question,(role==="implementation"?"Implementation subagent":"Independent reviewer")+" asks\nWhich widths?");
    assert.doesNotMatch(JSON.stringify(item.offer),/child-run|ticket|assignment|\/path/);
    const receipt={ref:item.offer.ref,answers:[[1]],ok:true};
    assert.equal(await item.respond(receipt),true);
    assert.equal(await item.respond(receipt),false);
    assert.equal(state.writes,1);
  }
  for(const bad of [{pendingRequestCount:2},{pendingQuestionRequestIds:[]},{readOnly:true},{runtimeMode:"auto"},
    {branch:"other"},{projectId:"outside"},{relationshipToParent:"fork"},{parentThreadId:"other"},
    {threadId:"other"},{activeRunId:"another"},{model:"other"},{runCount:2},{pendingBackgroundTasks:[{}]}]){
    const {open,state}=delegatedFixture();
    Object.assign(state.child,bad);
    assert.equal((await open())?.question,undefined);
    assert.equal(state.reads,0);
  }
  const {open,state}=delegatedFixture();
  assert.equal(await open(["child"]),undefined);
  state.partial=true;
  assert.equal(await open(),undefined);
  state.partial=false;
  state.additional=true;
  assert.equal(await open(),undefined);
  assert.equal(state.reads,0);
});

test("child settings and nested work are checked before reading a private question",async()=>{
  const {open,state}=delegatedFixture();
  state.effort="low";
  assert.equal((await open())?.question,undefined);
  state.effort="medium";
  state.nested=true;
  assert.equal((await open())?.question,undefined);
  assert.equal(state.reads,0);
});

test("recheck the parent, child, question and response deadline before releasing any answer",async()=>{
  for(const change of ["parent","assignment","old","extra","approval","model","effort","nested","expired","lost"]){
    const {open,state}=delegatedFixture();
    const item=(await open())?.question;
    assert.ok(item);
    const receipt={ref:item.offer.ref,answers:[[1]],ok:true};
    if(change==="parent") state.parent.activeRunId="next";
    if(change==="assignment") state.task.taskId="different";
    if(change==="old") state.run.requestedAt=new Date(0).toISOString();
    if(change==="extra") state.additional=true;
    if(change==="approval") state.child.pendingRequestCount=2;
    if(change==="model") Object.assign(state.run,{executedModel:"other"});
    if(change==="effort") state.effort="high";
    if(change==="nested") state.nested=true;
    if(change==="lost"){
      state.lose=true;
      await assert.rejects(item.respond(receipt),/Reply lost/);
      assert.equal(state.writes,1);
    } else {
      assert.equal(await item.respond(receipt,change==="expired"?Date.now()-1:undefined),false);
      assert.equal(state.writes,0);
    }
    assert.equal(await item.respond(receipt),false);
  }
});
