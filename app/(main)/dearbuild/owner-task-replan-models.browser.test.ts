import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { defaults, reportText, type Report } from "@/lib/build/chat-task";
import { taskWorkspace } from "./owner-task.test.fixture";

const bin=process.env.DEARBUILD_TEST_PG_BIN;
test("A phone owner can replace an unavailable planner in the same chat with current saved models only", {skip:!bin}, async t=>{
  const {session,relay,poll,db,post,model}=await taskWorkspace(t,bin!);
  await relay(poll);
  const options={mode:"review",models:{...defaults,plan:"sol-medium"},push:false,execution:"adaptive",independent:true,maxSteps:2};
  const start={action:"send",turnId:randomUUID(),threadId:randomUUID(),previous:null,model,app:"estio",product:null,
    question:"Improve the Platform overview on phones.",task:{stage:"plan",planner:true,options}};
  assert.equal((await post(start,"v3")).status,200);
  const first=await relay(poll);
  const thread="same-task", head="b".repeat(40);
  const result:Report={ok:true,what:"Mobile overview",why:"Readable rows",how:"Use a responsive layout",checks:"Check both widths",
    steps:[{title:"Check phone layout",difficulty:"easy"}],modelPlan:{steps:[{route:"sol-low",reason:"CSS only",delegate:false}],
      verify:{route:"sol-high",reason:"Inspect both layouts"}}};
  const finish=(id:string,claim:string,run:string)=>relay({id,claim,thread,action:"finish",run,completion:{head,result},answer:reportText(result)});
  await relay({id:first.id,claim:first.claim,thread,action:"release"});
  await finish(first.id,first.claim,"first-run");
  const reduced={...poll,routes:poll.routes.filter(r=>r!==options.models.plan)};
  assert.equal(await relay(reduced),null);
  const profile=async()=> (await (await post({action:"list",preferences:true},"v3")).json()).preferences;
  const save=async(plan:string)=>{
    const settings={mode:"auto",models:{...defaults,standard:"sol-low",plan},independent:false,maxSteps:6,chatModel:null};
    assert.equal((await post({action:"save-preferences",version:(await profile()).version,settings},"v3")).status,200);
    return profile();
  };
  await save("astra-low");
  const {page}=await session(390);
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await page.getByRole("button",{name:/Review plan and models.*Improve the Platform/}).click();
  await button("Request changes").click();
  const note=page.getByRole("textbox",{name:/What should change/});
  const correction="Include both keyboard and phone checks.";
  await note.fill(correction);
  const revise=button("Revise plan");
  assert.equal(await revise.isDisabled(),true);
  const useSaved=page.getByRole("checkbox",{name:/Use saved model preferences/});
  assert.equal(await useSaved.count(),1,"Missing recovery when the original planner disappears");
  assert.equal(await useSaved.isChecked(),false);
  await useSaved.check();
  await button("Cancel").click();
  await button("Request changes").click();
  assert.equal(await useSaved.isChecked(),false);
  assert.equal(await note.inputValue(),correction);
  await useSaved.check();
  const current=await save("astra-high");
  await revise.click();
  await page.getByText(/Saved models changed/).waitFor();
  assert.equal(await db.buildChatTurn.count(),1);
  assert.equal(await relay(reduced),null);
  assert.equal(await note.inputValue(),correction);
  assert.equal(await useSaved.isChecked(),false);
  assert.equal(await revise.isDisabled(),true);
  await page.getByText("Planning · Astra 6.3 · high",{exact:true}).waitFor();
  const models=current.settings.models;
  const reviseInput={...start,turnId:randomUUID(),previous:start.turnId,model:"gpt-6.3-astra",question:correction,
    task:{...start.task,reviseFrom:head,savedModelsVersion:current.version,options:{...options,models}}};
  for (const change of [{models:{...models,easy:"astra-low"}},{mode:"auto"},{push:true},{independent:undefined},{maxSteps:6}]) {
    const task={...reviseInput.task,options:{...reviseInput.task.options,...change}};
    assert.equal((await post({...reviseInput,task},"v3")).status,409);
  }
  assert.equal((await post({...reviseInput,task:{...reviseInput.task,savedModelsVersion:undefined}},"v3")).status,409);
  assert.equal(await db.buildChatTurn.count(),1);
  await useSaved.check();
  const sent=page.waitForRequest(r=>r.url().endsWith("/owner-chat") && r.postDataJSON().action==="send");
  await revise.click();
  const body=(await sent).postDataJSON();
  assert.deepEqual(body,{...reviseInput,turnId:body.turnId});
  await page.getByText("Waiting for the Mac…").waitFor();
  const second=await relay(reduced);
  assert.deepEqual(second.prior,{thread,run:"first-run"});
  assert.equal(second.workflow.route,"astra-high");
  assert.equal(second.workflow.revising,true);
  assert.deepEqual(second.workflow.options,{...options,models});
  const {prompt}=await relay({id:second.id,claim:second.claim,thread,action:"release"});
  assert.match(prompt,/wait for fresh approval/);
  assert.ok(prompt.includes(correction));
  await finish(second.id,second.claim,"second-run");
  assert.equal(await relay(reduced),null);
  await page.clock.runFor(3500);
  await button("Approve plan and models").waitFor();
  await save("astra-low");
  assert.equal((await post(body,"v3")).status,200,"Recover the original receipt after preferences change");
  assert.equal(await db.buildChatTurn.count(),2);
  assert.equal(await relay(reduced),null);
  // With the original route available, saved defaults must remain optional.
  await page.close();
  const {page:desktop}=await session(1440);
  await desktop.getByRole("button",{name:/Review plan and models.*Improve the Platform/}).click();
  await desktop.getByRole("button",{name:"Request changes",exact:true}).click();
  assert.equal(await desktop.getByRole("checkbox",{name:/Use saved model preferences/}).isChecked(),false);
  await desktop.getByRole("textbox",{name:/What should change/}).fill("Add an empty state check.");
  assert.ok(await desktop.getByRole("button",{name:"Revise plan",exact:true}).isEnabled());
  assert.equal(await db.buildChatTurn.count(),2);
});
