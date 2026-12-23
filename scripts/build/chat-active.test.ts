import { randomBytes, randomUUID } from "node:crypto";
import { copyFileSync, readFileSync, statSync } from "node:fs";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { activeChat, exclusivePoll, type ActiveChat } from "./chat-active";
import { chatReceipt } from "./chat-receipt";
import { checkoutBinding, runChatPoll } from "./owner-chat-bridge";
import { taskRepo } from "./chat-task-repo.test.fixture";
import { writePrivateJson } from "../../lib/build/worker-storage";

function setup(t:TestContext) {
  const {root,checkout,directory}=taskRepo(t);
  const secret=randomBytes(32).toString("hex");
  const config={root,checkout,directory,projectId:"local-project",models:["gpt-6"]};
  const task={id:randomUUID(),claim:randomUUID(),conversation:randomUUID(),model:"gpt-6",prior:null};
  const pending:ActiveChat={
    task,start:checkoutBinding(config),thread:"local-thread",run:"test-run",count:1,
    deadline:Date.now()+60_000,children:null,attempted:[],
  };
  const sent={threadId:pending.thread,runId:pending.run,delivery:"started"};
  const file=directory+"/turn-"+task.id+".json";
  writePrivateJson(file,sent,"create");
  const active=activeChat(directory,config.projectId,secret);
  active.save(pending);
  return {secret,config,pending,file,sent,active,directory};
}

test("A second relay cannot read, claim or finish while the same profile is active",async t=>{
  const {directory,config,secret}=setup(t);
  let calls=0;
  const unexpected=async()=>{calls++; throw Error("Unexpected request");};
  await exclusivePoll(directory,async()=>{
    await assert.rejects(runChatPoll(config,unexpected,unexpected,secret),/locked/);
  });
  await assert.rejects(runChatPoll(config,unexpected,unexpected),/Unverified/);
  assert.equal(calls,0);
  assert.equal(await exclusivePoll(directory,async()=>true),true);
});

test("An active run stays private and cannot be substituted for a finish",t=>{
  const {directory,active,secret,pending,config}=setup(t);
  const file=directory+"/active-chat.json";
  assert.equal(statSync(file).mode&0o777,0o600);
  const saved=readFileSync(file,"utf8");
  for (const value of [pending.task.claim,pending.thread,pending.run,secret,directory]) assert.ok(!saved.includes(value));
  assert.throws(()=>activeChat(directory,"wrong-project",secret).read());
  assert.throws(()=>activeChat(directory,config.projectId,"a".repeat(64)).read());
  assert.deepEqual(active.read(),pending);
  copyFileSync(file,directory+"/pending-chat-finish.json");
  assert.throws(()=>chatReceipt(directory,config.projectId,secret).read());
});

test("Expired or denied recovery and a swapped local receipt cannot read T3 or release content",async t=>{
  const {config,secret,active,pending,file,sent,directory}=setup(t);
  let calls=0;
  const noCall=async()=>{calls++; throw Error("Unexpected T3 call");};
  const requests:string[]=[];
  let permit=false;
  const relay=async(input:{action:string})=>{requests.push(input.action);return {ok:permit};};
  await assert.rejects(runChatPoll(config,noCall,relay,secret),/no longer authorized/);
  assert.equal(active.read(),undefined);
  assert.deepEqual(requests.splice(0),["resume"]);
  permit=true;
  active.save({...pending,deadline:Date.now()-1});
  await assert.rejects(runChatPoll(config,noCall,relay,secret),/Expired/);
  assert.deepEqual(requests.splice(0),["stop"]);
  active.save(pending);
  writePrivateJson(file,{...sent,runId:"swapped"},"replace");
  await assert.rejects(runChatPoll(config,noCall,relay,secret),/Unverified/);
  assert.deepEqual(requests,["resume","stop"]);
  assert.equal(calls,0);
  assert.equal(active.read(),undefined);
  active.save(pending);
  writePrivateJson(file,sent,"replace");
  writePrivateJson(directory+"/" + pending.task.conversation+".json",{reserved:"another-turn"},"create");
  await assert.rejects(runChatPoll(config,noCall,relay,secret),/Unverified/);
  assert.equal(calls,0);
  assert.equal(active.read(),undefined);
});

test("A crash between checkpoint writes only retries the exact finish",async t=>{
  const {config,secret,active,pending,directory}=setup(t);
  const finish=chatReceipt(directory,config.projectId,secret);
  const {task,run,thread}=pending;
  const result={action:"finish",id:task.id,claim:task.claim,thread,run,answer:"One result"} as const;
  const unexpected=async()=>{throw Error("unexpected request");};
  finish.save({...result,run:"another-run"});
  await assert.rejects(runChatPoll(config,unexpected,unexpected,secret),/Unverified/);
  assert.deepEqual(active.read(),pending);
  finish.clear();
  finish.save(result);
  assert.equal(await runChatPoll(config,unexpected,async input=>{
    assert.deepEqual(input,result);
    return {ok:true};
  },secret),true);
  assert.equal(active.read(),undefined);
  assert.equal(finish.read(),undefined);
});

test("Only a recorded start can finish a matching reservation after reauthorization",async t=>{
  const {config,secret,active,pending,file,sent,directory}=setup(t);
  const {task,thread}=pending;
  const staged={...pending,recordingStart:true as const};
  const reservation={thread,turn:task.id};
  const conversation=directory+"/"+task.conversation+".json";
  writePrivateJson(conversation,{reserved:task.id},"create");
  assert.throws(()=>active.save({...staged,interrupt:"attempted"}));
  assert.throws(()=>active.save({...staged,branchReadFailures:1}));
  const actions:string[]=[];
  let t3=0;
  const call=async()=>{ t3++; throw Error("T3 inspection unavailable"); };
  const relay=async(input:{action:string})=>{ actions.push(input.action); return {ok:true}; };
  const resume=()=>runChatPoll(config,call,relay,secret);
  for(const [state,local] of [
    [pending,reservation],
    [staged,{...reservation,turn:randomUUID()}],
    [staged,{...reservation,thread:"other-thread"}],
    [staged,{...reservation,runId:pending.run}],
    [staged,{...sent,runId:"swapped"}],
  ] as const) {
    active.save(state);
    writePrivateJson(file,local,"replace");
    await assert.rejects(resume(),/Unverified/);
    assert.deepEqual(actions.splice(0),["resume","stop"]);
    assert.equal(active.read(),undefined);
    assert.deepEqual(JSON.parse(readFileSync(file,"utf8")),local);
  }
  writePrivateJson(file,reservation,"replace");
  active.save(staged);
  await assert.rejects(runChatPoll(config,call,async input=>{
    assert.equal(input.action,"resume");
    return {ok:false};
  },secret),/no longer authorized/);
  assert.equal(t3,0);
  assert.equal(active.read(),undefined);
  assert.deepEqual(JSON.parse(readFileSync(file,"utf8")),reservation);

  active.save(staged);
  await assert.rejects(resume(),/T3 inspection unavailable/);
  assert.equal(t3,1);
  assert.deepEqual(actions,["resume"]);
  assert.deepEqual(active.read(),staged);
  assert.deepEqual(JSON.parse(readFileSync(file,"utf8")),reservation);
});

test("After sleep the Mac checks permission before sending only the completed result", async t => {
  const { config, secret, pending, directory, active }=setup(t);
  const { task, thread, run }=pending;
  const receipt=chatReceipt(directory,config.projectId,secret);
  const ticket={id:task.id,claim:task.claim,thread,run};
  const finish={action:"finish",...ticket,answer:"Private local answer"} as const;
  const check={action:"check-finish",...ticket};
  const unavailable=async()=>{ throw Error("Unexpected T3 call"); };
  const now=Date.now();
  t.mock.timers.enable({apis:["Date"],now});
  receipt.save(finish);
  t.mock.timers.setTime(now+15*60_000);
  const file=directory+"/pending-chat-finish.json";
  const encrypted=readFileSync(file);
  assert.ok(!encrypted.includes(finish.answer));
  await assert.rejects(runChatPoll(config,unavailable,async input=>{
    assert.deepEqual(input,check);
    throw Error("Connection interrupted");
  },secret),/Connection interrupted/);
  assert.equal(active.read(),undefined);
  assert.deepEqual(readFileSync(file),encrypted);
  for (const response of [{ok:true},{receipt:"ready",unexpected:true}]) {
    await assert.rejects(runChatPoll(config,unavailable,async input=>{
      assert.deepEqual(input,check);
      return response;
    },secret));
    assert.deepEqual(readFileSync(file),encrypted);
  }
  assert.equal(await runChatPoll(config,unavailable,async input=>{
    assert.deepEqual(input,check);
    return {receipt:"wait"};
  },secret),false);
  assert.deepEqual(readFileSync(file),encrypted);
  const sent:unknown[]=[];
  assert.equal(await runChatPoll(config,unavailable, async input=>{
    sent.push(input);
    return input.action==="finish" ? {ok:true} : {receipt:"ready"};
  },secret),true);
  assert.deepEqual(sent,[check,{...finish,receiptOnly:true}]);
  assert.equal(receipt.read(),undefined);
  receipt.save(finish);
  t.mock.timers.setTime(now+31*60_000);
  await assert.rejects(runChatPoll(config,unavailable,async input=>{
    assert.deepEqual(input,check);
    return {receipt:"denied"};
  },secret),/no longer authorized/);
  assert.equal(receipt.read(),undefined);
});
