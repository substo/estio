import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { reportText } from "@/lib/build/chat-task";
import { taskWorkspace } from "./owner-task.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Only an unsent or unsuccessful planning request can be closed", {skip:!bin}, async t => {
  const {session,relay,poll,db,sql,post} = await taskWorkspace(t,bin!);
  for (const kind of ["expired","blocked","clarification","failed","uncertain"] as const) await t.test(kind, async () => {
    const count=await db.buildChatTurn.count();
    await relay(poll);
    const {page} = await session(kind==="expired" || kind==="clarification" ? 390 : 1440);
    const button = (name:string) => page.getByRole("button",{name,exact:true});
    const auto = kind==="failed";
    await page.getByRole("combobox",{name:"Edition",exact:true}).selectOption("estio");
    await page.getByRole("combobox",{name:"Task mode"}).selectOption(auto?"auto":"review");
    const question = "Improve the Platform overview for phones.";
    await page.getByRole("textbox",{name:"Question",exact:true}).fill(question);
    await button(auto?"Start autonomous task":"Create plan").click();
    await page.getByText("Waiting for the Mac…").waitFor();
    const {threadId,id:turnId} = await db.buildChatTurn.findFirstOrThrow({orderBy:{created:"desc"}});
    const row = () => db.buildChatTurn.findUniqueOrThrow({where:{id:turnId}});
    assert.equal(await db.buildChatTurn.count(),count+1);
    const close = {action:"close-request",threadId,turnId,head:null};
    const head = "a".repeat(40);
    const active = async () => (await (await post({action:"browse",kind:"active",app:null,before:null},"v3")).json()).threads;
    const control = button("Close request");
    assert.equal((await post(close,"v3")).status,409);
    if (kind==="expired") {
      sql("-c",`UPDATE "BuildChatTurn" SET created=clock_timestamp()-interval '3 minutes' WHERE id='${turnId}'`);
    } else if (kind==="blocked") {
      const task = await relay(poll);
      await relay({action:"stop",id:task.id,claim:task.claim});
    } else {
      const task = await relay(poll);
      assert.equal((await post(close,"v3")).status,409);
      const ticket = {id:task.id,claim:task.claim,thread:randomUUID()};
      await relay({...ticket,action:"release"});
      if (kind==="uncertain") {
        await relay({action:"stop",id:task.id,claim:task.claim});
        await page.clock.runFor(3500);
        await page.getByText("The Mac could not confirm delivery.").waitFor();
        assert.equal(await control.count(),0);
        assert.equal((await post(close,"v3")).status,409);
        assert.equal((await post({...close,head},"v3")).status,409);
        assert.equal((await active()).length,1);
        return;
      }
      const result = {ok:false,steps:[],what:"No plan yet",why:"Scope unclear",how:"Check layout",checks:"No edits",
        ...(kind==="clarification" ? {question:"Which area?"} : {})};
      await relay({...ticket,action:"finish",run:randomUUID(),answer:reportText(result),completion:{head,result}});
    }
    await page.clock.runFor(3500);
    assert.equal((await active()).length,1);
    await control.waitFor({timeout:3500});
    const inbox = page.getByRole("region",{name:"Ask AI requests"});
    await inbox.waitFor();
    const draft = page.getByRole("textbox",{name:"Question",exact:true});
    await draft.fill("Keep this draft");
    const before = await row();
    const unsent = kind==="expired" || kind==="blocked";
    const command = {...close,head:unsent ? null : head};
    assert.equal((await post({...close,head:"b".repeat(40)},"v3")).status,409);
    assert.equal((await post({...command,turnId:randomUUID()},"v3")).status,409);
    assert.deepEqual(await row(),before);
    let attempts=0;
    await page.route("**/api/build/owner-chat", async route => {
      const input = route.request().postDataJSON();
      if(input.action!=="close-request") return route.fallback();
      assert.deepEqual(input,command);
      ++attempts;
      assert.equal((await post(input,"v3")).status,200);
      return route.abort("connectionreset");
    });
    await control.press("Enter");
    await page.getByText(unsent ? /Cancelled before delivery\./ : /Request closed\./).waitFor();
    await inbox.waitFor({state:"hidden"});
    assert.equal(attempts,1);
    assert.equal(await control.count(),0);
    assert.equal(await draft.inputValue(),"Keep this draft");
    assert.equal((await active()).length,0);
    const saved = await row();
    assert.equal(saved.question,question);
    assert.equal(saved.answer,before.answer);
    assert.equal(saved.t3Run,before.t3Run);
    assert.equal((await post(command,"v3")).status,200);
    assert.deepEqual(await row(),saved);
    assert.equal((await (await post({action:"read",threadId},"v3")).json()).thread.turns.length,1);
    assert.equal(await relay(poll),null);
    assert.equal(await db.buildChatTurn.count(),count+1);
    await page.close();
  });
});
