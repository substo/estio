import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {defaults, reportText, revisionRequest, type Report} from "@/lib/build/chat-task";
import {scopeMessage, chatSnapshot} from "@/lib/build/owner-chat-api";
import {taskWorkspace} from "./owner-task.test.fixture";

const bin=process.env.DEARBUILD_TEST_PG_BIN;
const head="b".repeat(40);
const result:Report={
  ok:true,what:"Account settings",why:"Find the current Location",how:"Show its name",checks:"Check both editions",
  steps:[{title:"Show the Location",difficulty:"easy"}],
  modelPlan:{steps:[{route:"sol-low",reason:"One label",delegate:false}],
    verify:{route:"sol-high",reason:"Check two sizes"}},
};

test("Review shared and Estio rules for one task only, then approve a fresh plan in the original thread",
  {skip:!bin,timeout:90000},async t=>{
  const {session,relay,poll,plannerModel:model,post,db,prepare,digest,decisions}=await taskWorkspace(t,bin!);
  process.env.DEARBUILD_OWNER_PRODUCT_RULES_ENABLED="1";
  await relay(poll);
  const target={subjectId:"pilot-20261220-platform-accounts",kind:"feature",app:"estio",nodeRevision:1};
  const shared="Use one Location for both products.";
  const local="Display the active Location in Estio.";
  const reason="Keep the current business visible.";
  const name="Account and Location access";
  async function approveShared(index:number,text:string) {
    assert.equal((await prepare({action:"approve-decision",digest,decisionId:decisions[index].id,text,
      reason:"Keep business access consistent across the customer workspace."})).status,200);
  }
  await approveShared(0,shared);
  const draft={requestId:randomUUID(),target,name,kind:"decision",text:local,reason,replaces:null};
  const review=await prepare({action:"review-rule",draft});
  assert.equal(review.status,200);
  const preview=await review.json();
  assert.deepEqual(preview.impact,{entry:"included",shared:true,otherOmissions:0});
  assert.ok(!JSON.stringify(preview).includes(shared));
  assert.equal((await prepare({action:"approve-rule",draft,version:preview.version})).status,200);
  const threadId=randomUUID();
  const first={action:"send",threadId,turnId:randomUUID(),previous:null,model,app:"estio",
    product:{id:target.subjectId,revision:1},question:"Make the current business easier to find.",
    task:{stage:"plan",planner:true,options:{models:defaults,execution:"adaptive",mode:"auto",push:true}}};
  assert.equal((await post(first,"v3")).status,200);
  let prior="";
  const complete=async (held:boolean)=>{
    const turn=await relay(poll);
    assert.equal(turn.workflow.stage,"plan");
    assert.equal(turn.workflow.guidance.review,held);
    assert.equal(turn.conversation,threadId);
    if (prior) assert.deepEqual(turn.prior,{thread:"scope-thread",run:prior});
    const ticket={id:turn.id,claim:turn.claim,thread:"scope-thread"};
    const {prompt}=await relay({...ticket,action:"release"});
    assert.ok(prompt.includes(local) && prompt.includes(shared));
    if (!held) {
      assert.equal(turn.workflow.options.mode,"review");
      assert.equal(turn.workflow.options.push,false);
      assert.ok(prompt.endsWith(scopeMessage));
    }
    prior=randomUUID();
    await relay({...ticket,action:"finish",run:prior,answer:reportText(result),completion:{head,result}});
    assert.equal(await relay(poll),null);
    return turn;
  };
  await complete(true);
  const read=async (opt?:string)=>{
    const response=await post({action:"read",threadId},"v3",undefined,undefined,opt);
    assert.equal(response.status,200);
    return chatSnapshot.parse(await response.json()).thread!.turns.at(-1)!;
  };
  assert.equal((await read("v1")).scopeReview,undefined);
  process.env.DEARBUILD_OWNER_SCOPE_REVIEW_ENABLED="1";
  assert.equal((await read()).scopeReview,undefined);
  const saved=await read("v1");
  assert.ok(saved.scopeReview);
  assert.equal(saved.scopeReview.reasons.length,2);
  // A malformed or partial snapshot cannot invite the owner to resolve the hold.
  const {reviewScopes}=await import("@/lib/build/owner-scope-review");
  const raw=await db.buildChatTurn.findUniqueOrThrow({where:{id:first.turnId}});
  const base={...saved,app:first.app,evidence:raw.evidence,workflow:saved.workflow!};
  const inspect=(evidence:string)=>reviewScopes(raw.projectId,raw,{...base,evidence});
  assert.deepEqual(inspect(raw.evidence),saved.scopeReview);
  assert.equal(reviewScopes("other",raw,base),undefined);
  assert.equal(reviewScopes(raw.projectId,{...raw,revision:2},base),undefined);
  assert.equal(reviewScopes(raw.projectId,raw,{...base,app:"substo"}),undefined);
  assert.notEqual(reviewScopes(raw.projectId,raw,{...base,id:randomUUID()})?.version,saved.scopeReview.version);
  for (const [from,to] of [['"omitted":0','"omitted":1'],['"explicit"','"advisory"'],
      ['"shared-overlap"','"omissions"'],['"reason":"Keep the current business visible."','"reason":""']]) {
    const changed=raw.evidence.replace(from,to);
    assert.notEqual(changed,raw.evidence);
    assert.equal(inspect(changed),undefined);
  }
  assert.notEqual(inspect(raw.evidence.replace(reason,"New reason."))?.version,saved.scopeReview.version);
  const revision={...first,previous:first.turnId,turnId:randomUUID(),product:null,question:scopeMessage,
    task:{...revisionRequest(saved.workflow!),scopeReview:saved.scopeReview.version}};
  const submit=(input:unknown)=>post(input,"v3",undefined,undefined,"v1");
  assert.equal((await post(revision,"v3")).status,409);
  assert.equal((await submit({...revision,task:{...revision.task,scopeReview:"f".repeat(64)}})).status,409);
  assert.equal((await submit({...revision,question:"Proceed."})).status,409);
  assert.equal((await submit({...revision,task:revisionRequest(saved.workflow!)})).status,409);
  assert.equal((await submit({...first,threadId:randomUUID(),turnId:randomUUID(),
    task:{...first.task,scopeReview:saved.scopeReview.version}})).status,409);
  process.env.DEARBUILD_OWNER_SCOPE_REVIEW_ENABLED="0";
  assert.equal((await submit(revision)).status,409);
  process.env.DEARBUILD_OWNER_SCOPE_REVIEW_ENABLED="1";
  await approveShared(1,"Show the Location name on the account page.");
  assert.equal((await submit(revision)).status,409);
  assert.equal((await read("v1")).scopeReview,undefined);
  assert.equal(await db.buildChatTurn.count(),1);
  // Refresh the stale plan from the phone. This must not confirm both sets.
  const {page}=await session(390);
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await button("Chats").click();
  await page.getByRole("button",{name:/Make the current business/}).first().click();
  await button("Update plan").waitFor();
  assert.equal(await page.getByText("Review both sets of rules").count(),0);
  await button("Update plan").click();
  await page.getByText("Waiting for the Mac…").waitFor();
  await complete(true);
  await page.clock.runFor(3500);
  await page.getByText("Review both sets of rules",{exact:true}).press("Enter");
  await page.getByText(reason,{exact:false}).first().waitFor();
  assert.equal(await button("Approve plan and models").count(),0);
  assert.equal(await button("Replan with both sets").isDisabled(),true);
  await page.getByRole("checkbox",{name:/I checked all 3 rules/}).check();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  const sent=page.waitForRequest(r=>r.url().endsWith("/owner-chat") && r.postDataJSON()?.action==="send");
  await button("Replan with both sets").press("Enter");
  const input=(await sent).postDataJSON();
  await page.getByText("Waiting for the Mac…").waitFor();
  assert.equal((await submit(input)).status,200);
  assert.equal((await submit({...input,task:{...input.task,scopeReview:"a".repeat(64)}})).status,409);
  const reviewed=await complete(false);
  await page.clock.runFor(3500);
  await button("Approve plan and models").waitFor();
  assert.equal((await read("v1")).scopeReview,undefined);
  assert.equal(await db.buildChatTurn.count(),3);
  assert.equal(await relay(poll),null);
  await page.setViewportSize({width:1440,height:900});
  await button("Approve plan and models").click();
  await page.getByText("Waiting for the Mac…").waitFor();
  const edit=await relay(poll);
  assert.equal(edit.workflow.stage,"implement");
  assert.equal(edit.workflow.options.push,false);
  assert.equal(edit.conversation,reviewed.conversation);
  const {prompt}=await relay({id:edit.id,claim:edit.claim,thread:"scope-thread",action:"release"});
  assert.ok(prompt.includes(local) && prompt.includes(shared));
  assert.equal(await db.buildJob.count(),0);
  const completed={ok:true,what:"Updated label",why:"Find Location",how:"Use current name",checks:"Passed",steps:[]};
  const finishEdit={id:edit.id,claim:edit.claim,thread:"scope-thread",action:"finish",run:randomUUID(),
    answer:reportText(completed),completion:{head:"c".repeat(40),result:completed}};
  await relay(finishEdit);
  const verify=await relay(poll);
  assert.equal(verify.workflow.stage,"verify");
  const verifier={id:verify.id,claim:verify.claim,thread:"scope-thread"};
  await relay({...verifier,action:"release"});
  await relay({...finishEdit,...verifier,run:randomUUID()});
  assert.equal(await relay(poll),null,"The original automatic push was not renewed");

  const other={...first,threadId:randomUUID(),turnId:randomUUID(),question:"Check the business account label."};
  await relay(poll);
  assert.equal((await post(other,"v3")).status,200);
  const second=await relay(poll);
  assert.equal(second.workflow.guidance.review,true);
  const ticket={id:second.id,claim:second.claim,thread:"second-scope-thread"};
  await relay({...ticket,action:"release"});
  await relay({...ticket,action:"finish",run:randomUUID(),answer:reportText(result),completion:{head,result}});
  assert.equal(await relay(poll),null);
  const {page:another}=await session(390);
  await another.getByRole("button",{name:"Chats",exact:true}).click();
  await another.getByRole("button",{name:/Check the business account label/}).first().click();
  await another.getByRole("button",{name:"Decline held plan",exact:true}).click();
  await another.getByText("Plan declined. No changes started.",{exact:true}).waitFor();
  assert.equal(await another.getByText("Review both sets of rules").count(),0);
  assert.equal(await relay(poll),null);
});
