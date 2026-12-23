import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { defaults, mayInterrupt, type Workflow } from "@/lib/build/chat-task";
import { taskWorkspace } from "./owner-task.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Only a current owner can release one stop to the same active run", {skip:!bin}, async t => {
  const {post,relay,poll,plannerModel:model,sql} = await taskWorkspace(t,bin!);
  await relay(poll);
  const start=async (question:string)=>{
    const turnId=randomUUID(),threadId=randomUUID();
    const input={action:"send",turnId,threadId,previous:null,model,app:"estio",product:null,question,
      task:{stage:"plan",planner:true,options:{execution:"adaptive",models:defaults,mode:"auto",push:true}}};
    assert.equal((await post(input,"v2")).status,200);
    const task=await relay(poll);
    const w:Workflow=task.workflow;
    assert.equal(mayInterrupt(w),true);
    for(const stage of ["push","ship"] as const) assert.equal(mayInterrupt({...w,stage}),false);
    assert.equal(mayInterrupt({...w,stage:"verify",options:{...w.options,independent:true}}),false);
    assert.equal(mayInterrupt({...w,stage:"implement",options:{...w.options,execution:"agents"}}),false);
    const ticket={id:turnId,claim:task.claim};
    const active={thread:"private-"+threadId,run:"run-"+turnId};
    const heartbeat={...ticket,action:"heartbeat",active};
    const confirm={...ticket,action:"stop",interrupted:active};
    const stop={action:"interrupt",threadId,turnId};
    const expire=()=>sql("-c",`UPDATE "BuildChatTurn" SET updated=clock_timestamp()-interval '46 seconds' WHERE id='${turnId}'`);
    const status=async()=>{
      const snapshot=await (await post({action:"read",threadId},"v2")).json();
      assert.ok(!JSON.stringify(snapshot).includes(active.thread) && !JSON.stringify(snapshot).includes(active.run));
      return snapshot.thread.turns[0].workflow;
    };
    await relay({...ticket,action:"release",thread:active.thread});
    assert.equal((await post(stop,"v2")).status,409);
    await relay(heartbeat);
    return {heartbeat,confirm,stop,expire,status,active,turnId};
  };
  const a=await start("Stop the first plan");
  assert.equal((await a.status()).interrupt,"available");
  assert.equal((await post(a.stop)).status,409);
  assert.equal((await post({...a.stop,threadId:randomUUID()},"v2")).status,409);
  await relay({...a.heartbeat,active:{...a.active,run:"another-run"}},409);
  await relay(a.confirm,409);
  a.expire();
  assert.equal((await a.status()).interrupt,undefined);
  assert.equal((await post(a.stop,"v2")).status,409);
  await relay(a.heartbeat);
  const requests=await Promise.all([post(a.stop,"v2"),post(a.stop,"v2")]);
  assert.deepEqual(requests.map(r=>r.status).sort(),[200,409]);
  const grants=await Promise.all([relay(a.heartbeat),relay(a.heartbeat)]);
  assert.deepEqual(grants.filter(g=>g.interrupt),[{ok:true,interrupt:{...a.active,id:a.turnId}}]);
  await relay({...a.confirm,interrupted:{...a.active,run:"another-run"}},409);
  await relay(a.confirm);
  assert.equal((await a.status()).interrupt,"stopped");
  await relay(a.heartbeat,409);

  const b=await start("Expire the second stop");
  assert.equal((await post(b.stop,"v2")).status,200);
  b.expire();
  assert.deepEqual(await relay(b.heartbeat),{ok:true});
  assert.equal((await b.status()).interrupt,"expired");
  assert.equal((await b.status()).paused,true);
  await relay(b.confirm,409);
  await relay({...b.confirm,interrupted:undefined});

  const c=await start("Revoke after confirmation");
  assert.equal((await post(c.stop,"v2")).status,200);
  sql("-c",'UPDATE "BuildProjectMember" SET "revokedAt"=now()');
  await relay(c.heartbeat,409);
  assert.equal((await post(c.stop,"v2")).status,403);
});
