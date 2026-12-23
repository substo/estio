import test from "node:test";
import assert from "node:assert/strict";
import { advance, defaults, executionChecks, failedExecutionChecks, heldEditReport, nextCommand, pushCheck, releaseCheck, verificationRequest, canAutomate,
  secondReviewRequest, handoffRequest, completedPush, separatePublicationHead, unconfirmedPushHead, unconfirmedReleaseHead,
  routeIds, workflow, taskCommand, taskText, plannedRoutes, type Report, type Workflow } from "./chat-task";

const first = "a".repeat(40);
const tests = "Check both layouts and keyboard focus.";
const result: Report = {
  ok:true, what:"Responsive table", why:"Keep labels visible", how:"Wrap the actions", checks:tests,
  steps:[{title:"Wrap actions",difficulty:"easy"},{title:"Update help",difficulty:"standard"}],
  modelPlan:{
    steps:[{route:"sol-low",delegate:false,reason:"One wrapper"},{route:"astra-low",delegate:true,reason:"Help copy"}],
    verify:{route:"sol-high",reason:"Check both widths"},
  },
};
const task = workflow.parse({
  stage:"plan",options:{models:defaults,execution:"adaptive",mode:"review",push:false},
  candidates:routeIds,index:0,route:"sol-medium",steps:result.steps,modelPlan:result.modelPlan,
  base:first,head:first,result,automatic:false,
});
const receipt = (w:Workflow) => ({status:"answered",workflow:w});
const complete = (w:Workflow,head:string) => workflow.parse({
  ...w,head,delegation:w.stage==="implement" && w.index===1 ? "confirmed":undefined,
  result:{...result,modelPlan:undefined,steps:[],checks:"Ran the checks."},
});
const edit = advance(nextCommand(task)!,task);
const edited = complete(edit,"b".repeat(40));
const second = advance(nextCommand(edited)!,edited,true);
const changed = complete(second,"c".repeat(40));
const verify = advance(nextCommand(changed)!,changed,true);
const verified = complete(verify,changed.head!);
const pushed = complete(advance(nextCommand(verified)!,verified),changed.head!);
const sequence = [task,edited,changed].map(receipt);

test("A one-plan choice binds both edits and verification to the original checks and the owner's receipt",()=>{
  const command = taskCommand.parse({...nextCommand(task),route:"sol-medium",
    useRoutes:["sol-medium","astra-low","astra-high"]});
  const incoming = advance(command,task);
  const question = taskText(incoming,command);
  assert.match(question,/Step 1 · Sol 6.2 · medium.*Step 2 · Astra 6.3 · low.*Verification · Astra 6.3 · high/);
  assert.deepEqual(plannedRoutes(task.modelPlan!),["sol-low","astra-low","sol-high"]);
  assert.deepEqual(incoming.options,task.options);
  assert.deepEqual(incoming.modelPlan!.steps[1],task.modelPlan!.steps[1]);
  assert.equal(executionChecks([receipt(task)],incoming),undefined);
  assert.equal(executionChecks([receipt(task)],incoming,taskText(edit)),undefined);
  assert.equal(executionChecks([receipt(task)],incoming,question),tests);
  const one = complete(incoming,edited.head!);
  const two = complete(advance(nextCommand(one)!,one,true),changed.head!);
  const check = complete(advance(nextCommand(two)!,two,true),two.head!);
  assert.equal(check.route,"astra-high");
  const approval = {...receipt(one),question};
  const history = [receipt(task),approval,receipt(two)];
  assert.equal(executionChecks(history,check),tests);
  assert.equal(pushCheck([...history,receipt(check)])?.planned,tests);
  assert.equal(releaseCheck([...history,receipt(check),receipt(complete(advance(nextCommand(check)!,check),check.head!))])?.planned,tests);
  for (const invalid of [receipt(one), {...approval,question:question+"."},
    {...approval,workflow:{...one,automatic:true}}, {...approval,workflow:edited}])
    assert.equal(executionChecks([receipt(task),invalid,receipt(two)],check,question),undefined);
  for (const change of [{delegate:true},{reason:"New reason"}]) {
    const altered=structuredClone(incoming);
    Object.assign(altered.modelPlan!.steps[0],change);
    assert.equal(executionChecks([receipt(task)],altered,question),undefined);
  }
  assert.equal(executionChecks([receipt(task)],edit,question),undefined);
  const failure={...one,result:heldEditReport(incoming,one.head!)!};
  assert.equal(failedExecutionChecks([receipt(task)],failure,question),tests);
  assert.equal(failedExecutionChecks([receipt(task)],failure),undefined);
});

test("Only the initial reviewed approval can replace eligible routes",()=>{
  const command = {...nextCommand(task)!,useRoutes:["sol-low","astra-low","astra-high"]};
  const parse = (patch:object={})=>taskCommand.parse({...command,...patch});
  assert.throws(()=>advance(parse(),task,true));
  assert.throws(()=>advance(parse(),task,false,true));
  assert.throws(()=>advance(parse(),{...task,candidates:["sol-low","astra-low","sol-high"]}));
  assert.throws(()=>advance(parse(),{...task,options:{...task.options,execution:"single"}}));
  assert.throws(()=>advance(parse({approve:undefined}),{...task,options:{...task.options,mode:"auto"}},true));
  assert.throws(()=>advance(parse({...nextCommand(edited),approve:undefined}),edited));
  for (const patch of [{approve:undefined},{approve:{...task.modelPlan,verify:{route:"astra-high",reason:"Change"}}},
    {route:"sol-medium"},{useRoutes:["sol-low","sol-high"]},{useRoutes:plannedRoutes(task.modelPlan!)},
    {useRoutes:["sol-low","sol-low","sol-low","sol-high"]},{useRoutes:["sol-low","astra-low","unknown"]}])
    assert.throws(()=>advance(parse(patch),task));
  assert.equal(advance(parse(),task).modelPlan?.verify.route,"astra-high");
});

test("A failed task can close only against its own approved steps and confirmed delivery",()=>{
  const failure = {...verified.result!,ok:false};
  const failed = {...verified,result:failure};
  assert.equal(failedExecutionChecks(sequence,failed),tests);
  assert.equal(failedExecutionChecks(sequence.slice(1),failed),undefined);
  for (const other of [verified,pushed,task,verify,{...failed,head:first},{...failed,base:changed.head},
    {...failed,waiting:true},{...failed,cancelled:true},{...failed,interrupt:"requested"},
    {...failed,modelPlan:undefined},{...failed,delegation:"unconfirmed"}] as Workflow[])
    assert.equal(failedExecutionChecks(sequence,other),undefined);
  const closed = {...failed,declined:true} as const;
  assert.equal(verificationRequest(closed),undefined);
  assert.equal(nextCommand(closed),undefined);
  assert.equal(pushCheck([...sequence,receipt(closed)]),undefined);
  const held = {...edited,result:heldEditReport(edit,edited.head!)!};
  assert.equal(failedExecutionChecks([receipt(task)],held),tests);
  assert.equal(failedExecutionChecks([receipt(task)],{...held,result:failure}),undefined);
  const delegated = {...second,result:failure};
  assert.equal(failedExecutionChecks(sequence.slice(0,2),delegated),undefined);
  assert.equal(failedExecutionChecks(sequence.slice(0,2),{...delegated,delegation:"confirmed"}),tests);
});

test("Only an owner can renew an unsent push or deployment on the verified branch",()=>{
  const ready=[...sequence,receipt(verified)];
  const push=advance(nextCommand(verified)!,verified);
  const ship=advance(nextCommand(pushed)!,pushed);
  const held=(w:Workflow)=>({status:"blocked",workflow:w});
  for (const [w,other] of [[push,ship],[ship,push]]) {
    const request=handoffRequest(w)!;
    assert.equal(canAutomate(w,request),false);
    assert.throws(()=>advance(request,w));
    assert.throws(()=>advance(request,w,true,true));
    assert.throws(()=>advance({...request,head:first},w,false,true));
    assert.throws(()=>advance(request,other,false,true));
    assert.equal(advance(request,w,false,true).automatic,false);
    for (const denied of [pushed,verified,{...w,cancelled:true},{...w,paused:true},
      {...w,modelReported:true},{...w,guidanceChanged:true},{...w,modelPlan:undefined}] as Workflow[])
      assert.equal(handoffRequest(denied),undefined);
  }
  const blockedPush=[...ready,held(push)];
  const delivered=[...blockedPush,receipt(pushed)];
  const blockedShip=[...delivered,held(ship),held(ship)];
  assert.equal(pushCheck(blockedPush)?.head,verified.head);
  assert.equal(releaseCheck(blockedPush),undefined);
  assert.equal(releaseCheck(blockedShip)?.retries,3);
  assert.equal(separatePublicationHead(blockedPush),verified.head);
  assert.equal(separatePublicationHead(blockedShip),verified.head);
  assert.equal(unconfirmedPushHead([...blockedPush,{status:"uncertain",workflow:push}]),verified.head);
  assert.equal(unconfirmedReleaseHead([...blockedShip,{status:"uncertain",workflow:ship}]),verified.head);
  for (const status of ["answered","queued","sending","uncertain"]) {
    assert.equal(pushCheck([...ready,{status,workflow:push}]),undefined);
    assert.equal(releaseCheck([...delivered,{status,workflow:ship}]),undefined);
  }
  const changes:Partial<Workflow>[]=[{head:first},{route:"astra-high"},{automatic:true},{paused:true},
    {index:0},{result:verified.result},{options:{...push.options,push:true}}];
  for (const altered of changes) {
    assert.equal(pushCheck([...ready,held({...push,...altered})]),undefined);
    assert.equal(releaseCheck([...delivered,held({...ship,...altered})]),undefined);
  }
  const auto={...verified,options:{...verified.options,mode:"auto" as const,push:true}};
  const autoPush=advance(nextCommand(auto)!,auto,true);
  const renewed=advance(handoffRequest(autoPush)!,autoPush,false,true);
  assert.equal(renewed.automatic,false);
  assert.equal(canAutomate(auto,handoffRequest(autoPush)!),false);
  const automaticPlan=sequence.map(({workflow:w})=>receipt({...w,options:auto.options}));
  const expired=[...automaticPlan,receipt(auto),held(autoPush)];
  assert.equal(pushCheck(expired)?.head,verified.head);
  assert.equal(pushCheck([...expired,held(autoPush)]),undefined);
  assert.equal(pushCheck([...expired,held(renewed)])?.retries,2);
});

test("A second opinion binds a fresh reviewer to the same commit, checks and owner request",()=>{
  const command = secondReviewRequest(verified,"astra-high")!;
  const extra = workflow.parse(advance(command,verified));
  const question = taskText(extra,command);
  const before = [...sequence,receipt(verified)];
  assert.equal(extra.route,"astra-high");
  assert.equal(extra.options.independent,true);
  assert.equal(extra.options.push,false);
  assert.equal(extra.options.mode,"review");
  assert.equal(extra.delegation,undefined);
  assert.equal(extra.result,undefined);
  assert.equal(canAutomate(verified,command),false);
  assert.equal(executionChecks(before,extra,question),tests);
  assert.equal(executionChecks([receipt({...task,candidates:["sol-low","astra-low","sol-high"]}),
    ...before.slice(1)],extra,question),undefined);
  assert.equal(executionChecks(before,extra),undefined);
  assert.equal(executionChecks(before,extra,taskText(verify)),undefined);
  assert.equal(verificationRequest(verified),undefined);
  for (const bad of [{...extra,automatic:true},{...extra,options:verified.options},
    {...extra,route:"sol-low" as const},{...extra,head:first},{...extra,base:extra.head},
    {...extra,steps:extra.steps.slice(1)},{...extra,modelPlan:verified.modelPlan}])
    assert.equal(executionChecks(before,bad,question),undefined);
  const done:Workflow = {...extra,delegation:"confirmed",result:{...verified.result!,checks:"Checked again."}};
  const ready = [...before,{...receipt(done),question}];
  assert.equal(pushCheck(ready)?.checks,"Checked again.");
  assert.deepEqual(pushCheck(ready)?.reviews,[{route:"sol-high",checks:verified.result!.checks}]);
  assert.equal(pushCheck([...before,receipt(done)]),undefined);
  assert.equal(pushCheck([...before,{...receipt({...done,delegation:"unconfirmed"}),question}]),undefined);
  assert.equal(pushCheck([...sequence,{...receipt(done),question}]),undefined);
  const push = complete(advance(nextCommand(done)!,done),done.head!);
  assert.equal(releaseCheck([...ready,receipt(push)])?.planned,tests);
  assert.equal(releaseCheck([...ready,receipt({...push,automatic:true})]),undefined);
  assert.throws(()=>advance(command,verified,true));
  assert.throws(()=>advance({...command,recheck:true},verified));
  assert.throws(()=>advance({...command,head:first},verified));
  assert.throws(()=>advance(command,verify,true));
  const stale:Workflow[] = [changed,verify,push,{...verified,candidates:[]},{...verified,paused:true},
    {...verified,options:{...verified.options,push:true}},{...verified,guidanceChanged:true},
    {...verified,result:{...verified.result!,ok:false}},{...done,delegation:"unconfirmed"}];
  for (const w of stale) assert.equal(secondReviewRequest(w,"astra-high"),undefined);
  const failed = {...done,result:{...done.result!,ok:false}};
  const failures = [...before,{...receipt(failed),question}];
  assert.equal(pushCheck(failures),undefined);
  assert.equal(failedExecutionChecks(before,failed,question),tests);
  const retry=advance(verificationRequest(failed)!,failed);
  assert.equal(retry.route,"astra-high");
  assert.equal(retry.options.independent,true);
  assert.equal(executionChecks(failures,retry),tests);
  assert.equal(pushCheck([...failures,receipt(done)])?.failures?.length,1);
  assert.equal(pushCheck([...failures,receipt(done)])?.reviews?.length,1);
});

test("Only an owner can repeat a completed failed check on the approved model and commit",()=>{
  const failed:Workflow={...verified,result:{...verified.result!,ok:false}};
  const command=verificationRequest(failed)!;
  assert.equal(nextCommand(failed),undefined);
  assert.equal(canAutomate(failed,command),false);
  assert.throws(()=>advance(command,failed,true));
  assert.throws(()=>advance(command,failed,false,true));
  assert.throws(()=>advance({...command,head:first},failed));
  assert.throws(()=>advance({...command,route:"sol-low"},failed));
  assert.throws(()=>advance({...command,recheck:undefined},failed));
  assert.throws(()=>advance(command,changed));
  for (const w of [verified,verify,changed,{...failed,paused:true},{...failed,declined:true},
    {...failed,waiting:true},{...failed,guidanceChanged:true},{...failed,cancelled:true},
    {...failed,modelPlan:undefined},{...failed,result:{...failed.result!,question:"Clarify?"}},
    {...failed,options:{...failed.options,independent:true},delegation:"unconfirmed"}] as Workflow[]) {
    assert.equal(verificationRequest(w),undefined);
    assert.throws(()=>advance(command,w));
  }
  const independent:Workflow={...failed,options:{...failed.options,independent:true},delegation:"confirmed"};
  const next=advance(command,independent);
  assert.equal(next.options.independent,true);
  assert.equal(next.delegation,undefined);
  assert.equal(next.result,undefined);
  assert.equal(nextCommand(complete(next,next.head!)),undefined);
});

test("Only an unsent verification can lack a report before an owner recheck",()=>{
  const command=verificationRequest(verify,true)!;
  assert.ok(command);
  assert.throws(()=>advance(command,verify));
  assert.throws(()=>advance(command,verify,true,true));
  assert.throws(()=>advance({...command,head:first},verify,false,true));
  assert.throws(()=>advance({...command,route:"sol-low"},verify,false,true));
  for (const w of [verified,changed,{...verify,paused:true},{...verify,modelReported:true},
    {...verify,delegation:"confirmed"},{...verify,guidanceChanged:true},{...verify,waiting:true}] as Workflow[])
    assert.equal(verificationRequest(w,true),undefined);
  const blocked={status:"blocked",workflow:verify};
  const retry=advance(command,verify,false,true);
  const passed=complete(retry,verify.head!);
  const previous=[...sequence,blocked];
  assert.equal(executionChecks(previous,retry),tests);
  const proof=pushCheck([...previous,receipt(passed)])!;
  assert.equal(proof.retries,1);
  assert.equal(proof.failures,undefined);
  assert.equal(releaseCheck([...previous,receipt(passed),receipt(pushed)])?.planned,tests);
  for (const status of ["queued","sending","uncertain","answered"]) {
    const invalid=[...sequence,{...blocked,status}];
    assert.equal(executionChecks(invalid,retry),undefined);
    assert.equal(pushCheck([...invalid,receipt(passed)]),undefined);
  }
  const failed={...passed,result:{...passed.result!,ok:false}};
  const mixed=[...previous,receipt(failed),{...blocked,workflow:retry},receipt(passed)];
  assert.equal(pushCheck(mixed)?.retries,3);
  assert.equal(pushCheck(mixed)?.failures?.length,1);
  assert.equal(pushCheck([...previous,receipt({...passed,automatic:true})]),undefined);
  assert.equal(pushCheck([...previous,receipt({...passed,base:"f".repeat(40)})]),undefined);
});

test("Push and release retain every failed verification without borrowing a receipt",()=>{
  const failed:Workflow={...verified,result:{...verified.result!,ok:false}};
  const request=verificationRequest(failed)!;
  const retry=advance(request,failed);
  const again=complete(retry,failed.head!);
  const repeated={...again,result:{...failed.result!,checks:"Failed twice"}};
  const previous=[...sequence,receipt(failed),receipt(repeated)];
  assert.equal(executionChecks(previous,again),tests);
  const proof=pushCheck([...previous,receipt(again)])!;
  assert.equal(proof.edits.length,2);
  assert.equal(proof.failures?.length,2);
  assert.equal(proof.failures?.[1].checks,"Failed twice");
  assert.equal(proof.planned,tests);
  assert.equal(releaseCheck([...previous,receipt(again),receipt(pushed)])?.failures?.length,2);
  for(const middle of [
    {status:"uncertain",workflow:failed},receipt(verified),receipt({...failed,head:first}),
    receipt({...failed,paused:true}),receipt({...failed,route:"sol-low"}),
    receipt({...failed,options:{...failed.options,independent:true}}),
    receipt({...repeated,automatic:true}),receipt({...failed,base:"f".repeat(40)}),
  ]) {
    const wrong=[...sequence,receipt(failed),middle];
    assert.equal(executionChecks(wrong,again),undefined);
    assert.equal(pushCheck([...wrong,receipt(again)]),undefined);
    assert.equal(releaseCheck([...wrong,receipt(again),receipt(pushed)]),undefined);
  }
  const auto:Workflow={...failed,options:{...failed.options,mode:"auto",push:true}};
  const held=advance(request,auto);
  assert.equal(held.options.push,false);
  assert.equal(held.options.mode,"review");
  assert.throws(()=>advance({stage:"push",head:held.head!},complete(held,held.head!),true));
});

test("closing a pushed task preserves evidence without restoring deployment permission",()=>{
  const prior=[...sequence,receipt(verified)];
  for (const w of [workflow.parse({...pushed,declined:true}),workflow.parse({...pushed,guidanceChanged:true})]) {
    const history=[...prior,receipt(w)];
    assert.equal(completedPush(history)?.planned,tests);
    assert.equal(separatePublicationHead(history),changed.head);
    assert.equal(nextCommand(w),undefined);
    assert.equal(releaseCheck(history),undefined);
    assert.equal(completedPush([...sequence,receipt(w)]),undefined);
    assert.equal(completedPush([...prior,{workflow:w,status:"uncertain"}]),undefined);
    assert.equal(completedPush([...prior,receipt({...w,head:first})]),undefined);
    assert.equal(completedPush([...prior,receipt({...w,result:{...w.result!,ok:false}})]),undefined);
  }
});

test("the plan supplies checks through two edits, verification and both owner reviews",()=>{
  assert.equal(executionChecks([receipt(task)],edit),tests);
  assert.equal(executionChecks(sequence.slice(0,2),second),tests);
  assert.equal(executionChecks(sequence,verify),tests);
  const done = [...sequence,receipt(verified)];
  assert.equal(pushCheck(done)?.planned,tests);
  assert.equal(releaseCheck([...done,receipt(pushed)])?.planned,tests);
  assert.equal(releaseCheck([...done,receipt(pushed)])?.checks,"Ran the checks.");
  assert.equal(executionChecks(sequence,pushed),undefined);
  assert.equal(executionChecks([],task),undefined);
});

test("only the current uninterrupted plan can supply checks",()=>{
  const older = receipt({...task,result:{...result,checks:"Earlier request"}});
  assert.equal(executionChecks([older,...sequence],verify),tests);
  for (const bad of [
    sequence.slice(1),[...sequence,older],sequence.toReversed(),
    [receipt({...task,paused:true}),...sequence.slice(1)],
    [receipt({...task,result:{...result,steps:result.steps.slice(1)}}),...sequence.slice(1)],
    [receipt({...task,base:"e".repeat(40)}),...sequence.slice(1)],
    [sequence[0],{...sequence[1],status:"uncertain"},sequence[2]],
    [sequence[0],receipt({...edited,route:"astra-high"}),sequence[2]],
    [sequence[0],receipt({...edited,steps:[]}),sequence[2]],
    [sequence[0],sequence[1],receipt({...changed,delegation:"unconfirmed"})],
    [sequence[0],sequence[1],receipt({...changed,head:first})],
  ]) assert.equal(executionChecks(bad,verify),undefined);
  assert.equal(executionChecks(sequence,{...verify,index:0}),undefined);
  assert.equal(executionChecks(sequence,{...verify,route:"sol-low"}),undefined);
});
