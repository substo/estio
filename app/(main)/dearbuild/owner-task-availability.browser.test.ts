import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { advance, defaults, nextCommand, reportText, taskText, type Report } from "@/lib/build/chat-task";
import { taskWorkspace } from "./owner-task.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("a direct-only relay keeps questions usable and preserves the owner's verification requirement", {skip:!bin}, async t => {
  const {session,post,relay,poll,plannerModel,model,db}=await taskWorkspace(t,bin!);
  const direct={...poll,subagents:undefined};
  await relay(direct);
  assert.equal((await (await post({action:"list"},"v2")).json()).directOnly,true);
  assert.ok(!("directOnly" in await (await post({action:"list"})).json()));
  const question="https://estio.co/admin/platform\nImprove the mobile overview.";
  const {page}=await session(390);
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  const mode=page.getByRole("combobox",{name:"Task mode"});
  const draft=page.getByRole("textbox",{name:"Question",exact:true});
  await draft.fill(question);
  await mode.selectOption("review");
  await page.getByText("T3 will work directly. Subagents are unavailable.").waitFor();
  assert.ok(await button("Create plan").isEnabled());
  await button("Settings").click();
  const preference=page.getByRole("checkbox",{name:/fresh review agent/});
  await preference.check();
  await button("Home").click();
  await mode.selectOption("review");
  await page.getByText(/T3 cannot start your fresh reviewer/).waitFor();
  assert.ok(await button("Create plan").isDisabled());
  await mode.selectOption("ask");
  assert.ok(await button("Send question").isEnabled());
  await mode.selectOption("review");
  const options={execution:"adaptive",mode:"review",models:defaults,push:false};
  const send={action:"send",threadId:randomUUID(),turnId:randomUUID(),previous:null,model:plannerModel,app:"estio",product:null,
    question,task:{stage:"plan",planner:true,options}};
  assert.equal((await post({...send,task:{...send.task,options:{...options,independent:true}}},"v2")).status,409);
  assert.equal(await db.buildChatTurn.count(),0);
  await relay(poll);
  await button("Check connection").click();
  await page.getByText(/T3 cannot start your fresh reviewer/).waitFor({state:"detached"});
  assert.ok(await button("Create plan").isEnabled());
  assert.equal(await draft.inputValue(),question);
  await button("Settings").click();
  assert.ok(await preference.isChecked());
  await page.close();

  // Bind the planner to what the Mac can do at claim, even when it changes again before finish.
  assert.equal((await post(send,"v2")).status,200);
  const {id,claim}=await relay(direct);
  const delivery={id,claim,thread:"direct-only"};
  const {prompt}=await relay({...delivery,action:"release"});
  assert.match(prompt,/delegate=false for every step/);
  assert.doesNotMatch(prompt,/delegate=true/);
  await relay(poll);
  const result:Report={ok:true,what:"Mobile overview",why:"Readability",how:"Responsive rows",checks:"Check at phone width",
    steps:[{title:"Compact rows",difficulty:"easy"}],modelPlan:{steps:[{route:"sol-low",reason:"CSS only",delegate:true}],
      verify:{route:"sol-high",reason:"Inspect both layouts"}}};
  const head="a".repeat(40);
  const finish=()=>({...delivery,action:"finish",run:"plan-run",completion:{head,result},answer:reportText(result)});
  await relay(finish(),409);
  result.modelPlan!.steps[0].delegate=false;
  const reported=(executedModel:string)=>({...finish(),completion:{...finish().completion,executedModel}});
  await relay(reported(model),409);
  await relay(reported(plannerModel));
  await relay(reported(plannerModel));
  await relay(finish(),409);
  await relay(reported(model),409);
  const read={action:"read", threadId:send.threadId};
  assert.equal((await (await post(read,"v2")).json()).thread.turns[0].workflow.modelReported,true);
  assert.ok(!("modelReported" in (await (await post(read)).json()).thread.turns[0].workflow));
  assert.equal(await db.buildChatTurn.count(),1);

  // The reviewer is required even if every implementation step runs directly.
  const second={...send,question:question+" Check both menu states.",threadId:randomUUID(),turnId:randomUUID(),task:{...send.task,options:{...options,independent:true,mode:"auto"}}};
  assert.equal((await post(second,"v2")).status,200);
  const ticket=await relay(poll);
  const next={id:ticket.id,claim:ticket.claim,thread:"new-reviewer"};
  await relay({...next,action:"release",directOnly:true},409);
  await relay({...next,action:"release"});
  await relay(direct);
  await relay({...finish(),...next,run:"second-run"});
  assert.equal(await db.buildChatTurn.count(),2);
  assert.equal(await relay(direct),null);
  const snapshot=await (await post({action:"read", threadId:second.threadId},"v2")).json();
  const prior=snapshot.thread.turns[0].workflow;
  assert.equal(prior.modelReported,undefined);
  const task=nextCommand(prior)!;
  assert.equal(task.stage,"implement");
  const edit={action:"send",threadId:second.threadId,turnId:randomUUID(),previous:ticket.id,
    question:taskText(advance(task,prior)),task,model,app:"estio",product:null};
  assert.equal((await post(edit,"v2")).status,409);
  await relay({...poll,routes:poll.routes.filter(r=>r!=="sol-high")});
  assert.equal((await post(edit,"v2")).status,409);
  await relay(poll);
  assert.equal((await post(edit,"v2")).status,200);
  assert.equal(await relay(direct),null);
  const blocked=await db.buildChatTurn.findUniqueOrThrow({where:{id:edit.turnId}});
  assert.equal(blocked.status,"blocked");
  assert.equal(blocked.t3Thread,null);
  assert.equal(await relay(poll),null);
});
