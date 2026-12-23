import test,{type TestContext} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {mkdtempSync,realpathSync,rmSync} from "node:fs";
import {writePrivateJson} from "../../lib/build/worker-storage";
import {taskBranch} from "../../lib/build/chat-task";
import {settleClosedTask} from "./chat-settlement";

function fixture(t:TestContext) {
  const directory=realpathSync(mkdtempSync("/tmp/task-settlement-"));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const conversation=randomUUID(),id=randomUUID(),branch=taskBranch(conversation);
  const config={root:"/root",checkout:"/ask",projectId:"project",directory,fullAccess:true};
  const job={conversation,id,claim:randomUUID(),thread:"root",run:"done",model:"gpt-6.3-astra",
    count:3,access:"full-access",stopped:false,children:[] as string[]};
  const local={runtimeMode:job.access,task:true,branch,checkout:"/task",model:job.model,
    thread:job.thread,run:job.run,count:3};
  const writes:string[]=[],settled=new Set<string>(),reports:boolean[]=[];
  const controls={extra:false,child:false,lost:false,noChange:false,changed:false};
  const patch:Record<string,unknown>={};
  async function run() {
    writePrivateJson(directory+"/"+(job.stopped?id+".stopped":conversation)+".json",local,"replace");
    if(controls.child) {
      job.children=[randomUUID()];
      writePrivateJson(directory+"/"+job.children[0]+".child.json",
        {parent:"root",thread:"reviewer",run:"review",model:job.model},"create");
    }
    await settleClosedTask(config,async(tool,args)=>{
      if(tool==="t3_thread_list") return {threads:[{threadId:"root",projectId:"project",parentThreadId:null},
        ...((controls.child || controls.extra)?[{threadId:"reviewer",projectId:"project",parentThreadId:"root"}]:[])],nextCursor:null};
      assert.equal(tool,"t3_thread_read");
      const child=args.threadId==="reviewer",status=job.stopped?"interrupted":"completed";
      const runId=child?"review":"done";
      return {thread:{projectId:"project",providerInstanceId:"codex",runtimeMode:"full-access",model:job.model,
        threadId:args.threadId,branch,worktreePath:"/task",latestRunId:runId,runCount:child?1:3,
        parentThreadId:child?"root":null,...(child?{relationshipToParent:"subagent",createdBy:"agent"}:{}),
        status,activeRunId:null,pendingRequestCount:0,interactionMode:"default",archived:false,snoozed:false,
        settled:settled.has(String(args.threadId)),...patch},
        recentRuns:[{runId,model:job.model,providerInstanceId:"codex",status}]};
    },async input=>{
      if(input.action==="settle-next") return job;
      if(input.action==="settle-check") return controls.changed?{...job,run:"new"}:job;
      assert.equal(input.action,"settle-result");
      reports.push(input.settled);
    },async thread=>{
      writes.push(thread);
      if(!controls.noChange) settled.add(thread);
      if(controls.lost) throw Error("lost reply");
    });
  }
  return {run,job,local,controls,patch,settled,reports,writes};
}

test("A lost organization reply is verified by reading the child and then the original task",async t=>{
  const f=fixture(t);
  f.controls.child=f.controls.lost=true;
  await f.run();
  assert.deepEqual(f.writes,["reviewer","root"]);
  assert.deepEqual(f.reports,[true]);
});
test("A manual T3 settlement is observed without repeating it",async t=>{
  const f=fixture(t);
  f.settled.add("root");
  await f.run();
  assert.deepEqual(f.writes,[]);
  assert.deepEqual(f.reports,[true]);
});
test("A confirmed stop requires its separate interruption receipt",async t=>{
  const f=fixture(t);
  f.job.stopped=true;
  await f.run();
  assert.deepEqual(f.writes,["root"]);
  assert.deepEqual(f.reports,[true]);
});
test("An uncertain response cannot trigger another write",async t=>{
  const f=fixture(t);
  f.controls.lost=f.controls.noChange=true;
  await f.run();
  assert.deepEqual(f.writes,["root"]);
  assert.deepEqual(f.reports,[false]);
});
for(const patch of [{status:"running"},{activeRunId:"new"},{latestRunId:"other"},{pendingRequestCount:1},
  {pendingBackgroundTasks:[{}]},{queuedMessageCount:1},{pinned:true},{archived:true},{snoozed:true},
  {blockedOnThreadWait:true},{projectId:"elsewhere"},{branch:"other"},{runCount:4},{worktreePath:"/other"}]) {
  test("Leave the T3 thread alone on "+Object.keys(patch)[0],async t=>{
    const f=fixture(t);
    Object.assign(f.patch,patch);
    await f.run();
    assert.deepEqual(f.writes,[]);
    assert.deepEqual(f.reports,[false]);
  });
}
test("A changed release authorization, unrelated child or mismatched local receipt blocks settlement",async t=>{
  for(const kind of ["changed","extra","local"] as const) {
    const f=fixture(t);
    if(kind==="local") f.local.thread="other";
    else f.controls[kind]=true;
    await f.run();
    assert.deepEqual(f.writes,[]);
    assert.deepEqual(f.reports,[false]);
  }
});
