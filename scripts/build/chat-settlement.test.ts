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
  const local={binding:"checked-tree",runtimeMode:job.access,task:true,branch,checkout:"/task",model:job.model,
    thread:job.thread,run:job.run,count:3};
  const writes:string[]=[],settled=new Set<string>(),reports:boolean[]=[];
  const holds:string[]=[];
  const controls={opening:false,dirty:false,extra:false,child:false,lost:false,noChange:false,changed:false};
  const patch:Record<string,unknown>={};
  const listed:Record<string,unknown>={},listedChild:Record<string,unknown>={};
  const afterChild:Record<string,unknown>={};
  async function run() {
    writePrivateJson(directory+"/"+(job.stopped?id+".stopped":conversation)+".json",local,"replace");
    if(controls.child) {
      job.children=[randomUUID()];
      writePrivateJson(directory+"/"+job.children[0]+".child.json",
        {parent:"root",thread:"reviewer",run:"review",model:job.model},"create");
    }
    await settleClosedTask(config,async(tool,args)=>{
      if(tool==="t3_thread_list") {
        const common={projectId:"project",pinned:false,pendingBackgroundTasks:[],blockedOnThreadWait:false,
          waitingForInput:false,snoozed:false};
        return {threads:[
          {...common,threadId:"root",parentThreadId:null,latestRunId:"done",status:job.stopped?"interrupted":"completed",
            settled:settled.has("root"),...listed,...(settled.has("reviewer")?afterChild:{})},
          ...((controls.child || controls.extra)?[{...common,threadId:"reviewer",parentThreadId:"root",
            latestRunId:"review",status:"completed",settled:settled.has("reviewer"),...listedChild}]:[])
        ],nextCursor:null};
      }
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
      if (controls.opening) {
        const grant={...job,reopen:true};
        if(input.action==="settle-next" && input.allowReopen) return grant;
        if(input.action==="reopen-check") return controls.changed?{...grant,run:"new"}:grant;
        assert.equal(input.action,"reopen-result");
        reports.push(input.open);
        return;
      }
      if(input.action==="settle-next") return job;
      if(input.action==="settle-check") return controls.changed?{...job,run:"new"}:job;
      assert.equal(input.action,"settle-result");
      reports.push(input.settled);
      if(input.hold) holds.push(input.hold);
    },async thread=>{
      writes.push(thread);
      if(!controls.noChange) settled.add(thread);
      if(controls.lost) throw Error("lost reply");
    },controls.opening ? {
      binding:()=>controls.dirty?"different-checkout":"checked-tree",
      open:async thread=>{
        writes.push("open-"+thread);
        if(!controls.noChange) settled.delete(thread);
        if(controls.lost) throw Error("lost reply");
      }
    }:undefined);
  }
  return {run,job,local,controls,patch,listed,listedChild,afterChild,settled,reports,writes,holds};
}

// T3 can expose these signals in the project inventory only. A normal
// thread read still reports a completed run with no pending requests.
for (const flag of [{pinned:true},{waitingForInput:true},{blockedOnThreadWait:true},{pendingBackgroundTasks:[{}]},
  {pinned:undefined},{pendingBackgroundTasks:null},{snoozed:true},{latestRunId:"changed"},{status:"running"},
  {parentThreadId:"another"},{settled:true}]) {
  test("Check parent and child inventory for "+Object.keys(flag)[0]+" = "+String(Object.values(flag)[0]),async t=>{
    for (const role of ["listed","listedChild"] as const) {
      const f=fixture(t);
      f.controls.child=true;
      Object.assign(f[role],flag);
      await f.run();
      assert.deepEqual(f.writes,[],role);
      assert.deepEqual(f.reports,[false]);
      const hold=flag.pinned ? "pinned" : flag.snoozed ? "snoozed" : flag.waitingForInput ? "waiting" :
        flag.blockedOnThreadWait || flag.pendingBackgroundTasks ? "busy" : null;
      assert.deepEqual(f.holds,hold?[hold]:[]);
    }
  });
}
test("An unrelated run or incomplete inventory cannot explain a hold",async t=>{
  for (const change of [{latestRunId:"new"},{parentThreadId:"other"},{pendingBackgroundTasks:null},{settled:true}]) {
    const f=fixture(t);
    Object.assign(f.listed,{pinned:true,...change});
    await f.run();
    assert.deepEqual(f.writes,[]);
    assert.deepEqual(f.holds,[]);
    assert.deepEqual(f.reports,[false]);
  }
});

test("A parent pinned during child settlement stays open",async t=>{
  const f=fixture(t);
  f.controls.child=true;
  f.afterChild.pinned=true;
  await f.run();
  assert.deepEqual(f.holds,["pinned"]);
  assert.deepEqual(f.writes,["reviewer"]);
  assert.deepEqual(f.reports,[false]);
});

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

test("Only reopen the exact parent, read back a lost reply and leave the reviewer settled",async t=>{
  const f=fixture(t);
  f.controls.opening=f.controls.child=f.controls.lost=true;
  f.settled.add("root").add("reviewer");
  await f.run();
  assert.deepEqual(f.writes,["open-root"]);
  assert.deepEqual([...f.settled],["reviewer"]);
  assert.deepEqual(f.reports,[true]);
});
test("A parent reopened manually needs no write",async t=>{
  const f=fixture(t);
  f.controls.opening=true;
  await f.run();
  assert.deepEqual(f.writes,[]);
  assert.deepEqual(f.reports,[true]);
});
test("A failed reopen sends one report without repeating the write",async t=>{
  const f=fixture(t);
  f.controls.opening=f.controls.noChange=f.controls.lost=true;
  f.settled.add("root");
  await f.run();
  assert.deepEqual(f.writes,["open-root"]);
  assert.deepEqual(f.reports,[false]);
});
for(const kind of ["dirty","changed","extra","pin","child-pin","other-run","snooze","waiting","wrong-parent","other-checkout"] as const) {
  test("Refuse to reopen a task with "+kind,async t=>{
    const f=fixture(t);
    f.controls.opening=true;
    f.settled.add("root");
    if(kind==="pin") f.listed.pinned=true;
    else if(kind==="child-pin") f.controls.child=f.listedChild.pinned=true;
    else if(kind==="other-run") f.patch.latestRunId="other";
    else if(kind==="snooze") f.listed.snoozed=true;
    else if(kind==="waiting") f.listed.waitingForInput=true;
    else if(kind==="wrong-parent") f.patch.parentThreadId="another";
    else if(kind==="other-checkout") f.patch.worktreePath="/different";
    else f.controls[kind]=true;
    await f.run();
    assert.deepEqual(f.writes,[]);
    assert.deepEqual(f.reports,[false]);
  });
}
