import test from "node:test";
import assert from "node:assert/strict";
import { inspectInquiry } from "./chat-inquiry";

const target={thread:"thread",run:"run",model:"gpt-6.2-sol",count:2,projectId:"project",checkout:"/path",turn:"turn",branch:"branch"};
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
