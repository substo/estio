import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { taskWorkspace } from "./owner-task.test.fixture";

const bin=process.env.DEARBUILD_TEST_PG_BIN;
test("Add Astra high for new questions without losing Sol conversations on upgrade or rollback", {skip:!bin}, async t=>{
  const {poll,model,post,relay,session,db}=await taskWorkspace(t,bin!);
  const astra="gpt-6.3-astra";
  const high={...poll,modelCheck:true,astraInput:true};
  const list=async()=> (await post({action:"list"})).json();
  const answer=async(id:string, text:string)=>{
    const turn=await relay(high);
    assert.equal(turn.id,id);
    const ticket={id,claim:turn.claim,thread:"thread-"+id};
    await relay({...ticket,action:"release"});
    await relay({...ticket,action:"finish",run:"run-"+id,answer:text});
  };
  const read=async(threadId:string)=>(await (await post({action:"read",threadId})).json()).thread.turns[0];
  const send=(selected:string)=>({action:"send", threadId:randomUUID(),turnId:randomUUID(),previous:null,
    app:"estio",model:selected,question:"Which rules apply to this screen?",product:null});
  const flag="DEARBUILD_CHAT_ASTRA_INPUT";
  const saved=process.env[flag];
  t.after(()=>{if(saved===undefined) delete process.env[flag]; else process.env[flag]=saved;});
  delete process.env[flag];
  await relay(high);
  assert.deepEqual((await list()).models,[model]);
  assert.equal((await post(send(astra))).status,409);
  const old=send(model);
  assert.equal((await post(old)).status,200);
  await answer(old.turnId,"Original Sol response");
  const original=await read(old.threadId);
  assert.equal(original.answer,"Original Sol response");
  const stored=await db.buildChatTurn.findUniqueOrThrow({where:{id:old.turnId}});

  process.env[flag]="1";
  // A stale heartbeat, an earlier relay, or an incomplete capability cannot authorize Astra.
  assert.deepEqual((await list()).models,[]);
  for (const partial of [poll,{...high,modelCheck:undefined},{...high,routes:["astra-low"]},
    {...high,planner:undefined},{...high,models:[model]}]) {
    await relay(partial);
    assert.deepEqual((await list()).models,[model]);
    assert.equal((await post(send(astra))).status,409);
  }
  await relay(high);
  assert.deepEqual((await list()).models,[model,astra]);
  assert.equal((await read(old.threadId)).answer,original.answer);
  const {page}=await session(390);
  const selector=page.getByRole("combobox",{name:"Ask AI model"});
  await selector.waitFor({timeout:5000});
  assert.equal(await selector.inputValue(),astra);
  await page.getByRole("textbox",{name:"Question",exact:true}).fill("https://estio.co/admin/platform\nWhat does this page show?");
  const request=page.waitForResponse(r=>r.url().endsWith("/owner-chat") && r.request().postDataJSON().action==="send");
  await page.getByRole("button",{name:"Send question",exact:true}).click();
  const response=await request;
  assert.equal(response.status(),200);
  const input=response.request().postDataJSON();
  assert.equal(input.model,astra);
  assert.equal(input.task,undefined);
  await page.close();
  await answer(input.turnId,"New Astra response");
  assert.equal((await read(input.threadId)).answer,"New Astra response");

  const withdrawn=send(astra);
  assert.equal((await post(withdrawn)).status,200);
  const turn=await relay(high);
  assert.equal(turn.id,withdrawn.turnId);
  delete process.env[flag];
  await relay({action:"release",id:turn.id,claim:turn.claim,thread:"never-sent"},409);
  await relay(high);
  assert.deepEqual((await list()).models,[model]);
  assert.equal((await post(send(astra))).status,409);
  assert.equal((await read(input.threadId)).answer,"New Astra response");
  assert.equal((await read(old.threadId)).answer,original.answer);
  assert.deepEqual(await db.buildChatTurn.findUniqueOrThrow({where:{id:old.turnId}}),stored);
  assert.equal(await db.buildChatTurn.count(),3);
  assert.equal(await db.buildJob.count(),0);
});
