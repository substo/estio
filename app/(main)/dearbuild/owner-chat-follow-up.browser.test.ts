import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { defaults, reportText, type Report } from "@/lib/build/chat-task";
import { settlementJob } from "@/lib/build/owner-chat-protocol";
import { taskWorkspace } from "./owner-task.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Phone follow-up reads pending receipts until the Mac confirms settlement or a hold", {skip:!bin}, async t => {
  const { session, post, relay, poll, plannerModel:model, db, sql } = await taskWorkspace(t,bin!);
  const head="a".repeat(40);
  const result:Report = {
    ok:true,what:"Library list",why:"Reduce scrolling",how:"Use rows",checks:"Check keyboard navigation",
    steps:[{title:"Use rows",difficulty:"easy"}],
    modelPlan:{steps:[{route:"sol-low",reason:"One page",delegate:false}],verify:{route:"sol-high",reason:"Keyboard checks"}},
  };
  await relay(poll);
  const close=async(question:string)=>{
    const threadId=randomUUID(), turnId=randomUUID();
    const request = {
      action:"send", threadId, turnId, previous:null, question, app:"estio", product:null, model,
      task:{stage:"plan",planner:true,options:{execution:"adaptive",mode:"review",models:defaults,push:false}},
    };
    assert.equal((await post(request)).status,200);
    const {id,claim}=await relay({...poll,settleTasks:true});
    const delivery={id,claim,thread:randomUUID()};
    await relay({...delivery,action:"release"});
    await relay({...delivery,action:"finish",run:randomUUID(),answer:reportText(result),completion:{head,result}});
    assert.equal((await post({action:"decline",threadId,turnId,head},"v3")).status,200);
    const job=settlementJob.parse(await relay({action:"settle-next"}));
    assert.equal(job.conversation,threadId);
    return {action:"settle-result",conversation:threadId,id,claim:job.claim};
  };
  const keep=await close("Check Studio spacing");
  const done=await close("Check Library list");
  const {page}=await session(390);
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await button("Chats").click();
  const reads:unknown[]=[];
  page.on("request",r=>{
    if(r.url().endsWith("/owner-chat")) reads.push(r.postDataJSON());
  });
  await button("T3 follow-up").press("Enter");
  const rows=page.locator("[data-chat-id]");
  await rows.getByText(/Waiting for the Mac/).nth(1).waitFor({timeout:5000});
  await page.locator('[data-chat-id="' + done.conversation + '"]').focus();
  await relay({...keep,settled:false,hold:"pinned"});
  await relay({...done,settled:true});
  const records=()=>db.buildChatTurn.findMany({orderBy:{id:"asc"}});
  const before=await records();
  await page.clock.runFor(12_500);
  await rows.getByText(/Pinned in T3/).waitFor({timeout:3000});
  assert.equal(await rows.count(),1);
  assert.equal(await page.evaluate(()=>document.activeElement?.textContent),"Chats");
  assert.equal(await rows.getAttribute("data-chat-id"),keep.conversation);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.clock.runFor(36_000);
  const browse={action:"browse",kind:"settlement",app:null,before:null};
  assert.deepEqual(reads,[browse,browse],"Stop after the last pending row. Never issue an organization command.");
  assert.deepEqual(await records(),before);

  // The list must stop checking while hidden. Returning rechecks the
  // selected edition. Losing owner access must clear the list on its own.
  await close("Review Studio headings");
  const edition=page.getByRole("combobox",{name:"Edition",exact:true});
  await edition.selectOption("estio");
  await rows.getByText(/Waiting for the Mac/).waitFor({timeout:5000});
  assert.deepEqual(reads.at(-1),{...browse,app:"estio"});
  const hidden=(value:boolean)=>page.evaluate(value=>{
    Object.defineProperty(document,"hidden",{configurable:true,value});
    document.dispatchEvent(new Event("visibilitychange"));
  },value);
  const count=reads.length;
  await hidden(true);
  await page.clock.runFor(24_500);
  assert.equal(reads.length,count);
  const restored=page.waitForResponse(r=>r.url().endsWith("/owner-chat") &&
    r.request().postDataJSON().kind==="settlement" && r.request().postDataJSON().app==="estio",{timeout:5000});
  await hidden(false);
  assert.equal((await restored).status(),200);
  await rows.getByText(/Waiting for the Mac/).waitFor({timeout:5000});
  sql("-c",`UPDATE "BuildProjectMember" SET "revokedAt"=now() WHERE "userId"='private-admin'`);
  await page.clock.runFor(12_500);
  await page.getByText("DearBuild access denied",{exact:true}).waitFor({timeout:5000});
  assert.equal(await rows.count(),0);
});
