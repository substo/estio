import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { reportText, type Report } from "@/lib/build/chat-task";
import { taskWorkspace } from "./owner-task.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("An expired Mac can deliver its exact result but cannot restart automatic edits", {skip:!bin}, async t => {
  const {session,relay,poll,db,sql,post,model} = await taskWorkspace(t,bin!);
  await relay(poll);
  const {page} = await session(390);
  const button = (name:string) => page.getByRole("button",{name,exact:true});
  await page.getByRole("combobox",{name:"Edition",exact:true}).selectOption("estio");
  await page.getByRole("combobox",{name:"Task mode"}).selectOption("auto");
  await page.getByRole("checkbox",{name:/Push the task branch/}).check();
  await page.getByRole("textbox",{name:"Question",exact:true}).fill("Make Platform overview work on phones and desktops.");
  await button("Start autonomous task").click();
  await page.getByText("Waiting for the Mac…").waitFor();
  const task = await relay(poll);
  assert.equal(task.workflow.options.push,true);
  const ticket = {id:task.id,claim:task.claim,thread:"expired-plan"};
  await relay({...ticket,action:"release"});
  sql("-c",`UPDATE "BuildChatTurn" SET updated=clock_timestamp()-interval '16 minutes' WHERE id='${task.id}'`);
  assert.deepEqual(await relay({...ticket,action:"resume"}),{ok:false});
  await page.clock.runFor(3500);
  await page.getByText("The Mac could not confirm delivery.").waitFor();
  await button("Refresh task").waitFor();
  // A fresh worker poll cannot renew the expired claim of an earlier process.
  assert.equal(await relay(poll),null);
  const head = "a".repeat(40);
  const result:Report = {ok:true,what:"Fix overflow",why:"Small screens",how:"Use cards",checks:"Check phone and desktop",
    steps:[{title:"Stack columns",difficulty:"easy"}],modelPlan:{steps:[{route:"sol-low",delegate:false,reason:"Local CSS"}],
      verify:{route:"sol-high",reason:"Review responsive behavior"}}};
  const run = randomUUID();
  const finish = {...ticket,action:"finish",run,answer:reportText(result),completion:{head,result}};
  await relay(finish);
  await relay(finish);
  await relay({...finish,run:randomUUID()},409);
  assert.equal(await db.buildChatTurn.count(),1);
  assert.equal(await relay(poll),null);
  const original = await db.buildChatTurn.findUniqueOrThrow({where:{id:task.id}});
  assert.equal(original.answer,finish.answer);
  assert.equal(original.status,"answered");
  assert.equal((original.workflow as {paused?:boolean}).paused,true);
  assert.equal((await post({action:"send",previous:task.id,threadId:task.conversation,turnId:randomUUID(),
    question:"Start the implementation",app:"estio",model,product:null,task:{stage:"implement",head,route:"sol-low"}})).status,409);
  await button("Refresh task").press("Enter");
  await page.getByText(/Paused. Request a revised plan/).waitFor();
  await button("Continue in Chats").click();
  await button("Request changes").click();
  await page.getByLabel("What should change?").fill("Recheck mobile layout before edits.");
  await button("Revise plan").click();
  await page.getByText("Waiting for the Mac…").waitFor();
  const revision = await relay(poll);
  assert.deepEqual(revision.prior,{thread:ticket.thread,run});
  assert.equal(revision.conversation,task.conversation);
  assert.equal(revision.workflow.base,head);
  assert.equal(revision.workflow.options.mode,"review");
  assert.equal(revision.workflow.options.push,false);
});
