import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {fixture} from "./work-release.test.fixture";
import {defaults,taskBranch} from "@/lib/build/chat-task";
const bin=process.env.DEARBUILD_TEST_PG_BIN;
test("native Work retries require the original successful handoff and a confirmed queue failure",
  {skip:!bin,timeout:65000},async t=>{
  const {post,relay,poll,plannerModel,sql,submit,worker,read}=await fixture(t);
  await relay(poll);
  const id=randomUUID(),turn=randomUUID(),thread="mcp:launch:"+"a".repeat(64),head="e".repeat(40);
  const options={execution:"adaptive",mode:"review",models:defaults,push:false};
  assert.equal((await post({action:"send",threadId:id,turnId:turn,previous:null,app:"estio",model:plannerModel,
    question:"Review deployment",product:null,task:{stage:"plan",planner:true,options}})).status,200);
  const item={id,source:"app",version:"a".repeat(64),state:"finished",settled:false,title:"Task",updated:new Date().toISOString()};
  const command=async(kind:string)=>({id,version:item.version,kind,threadRevision:turn,revision:(await read()).revision});
  const candidate={head,base:"b".repeat(40),binding:"c".repeat(64),branch:taskBranch(id),files:0,commits:0};
  const queue=async()=>submit({...await command("queue-release"),approval:candidate.binding,head,confirmed:true});
  sql("-c",`UPDATE "BuildChatTurn" SET status='answered',answer='Sent',"t3Thread"='${thread}',"t3Run"='run1',
    workflow='{"head":"${head}","stage":"push","result":{"ok":true}}' WHERE id='${turn}'`);
  await submit({kind:"scan"});
  const scan=await worker();
  await worker({action:"sync-result",sync:scan.sync,items:[item],verified:false});
  assert.equal((await submit(await command("review-release"))).status,409);
  sql("-c",`UPDATE "BuildChatTurn" SET workflow=workflow||'{"stage":"ship"}' WHERE id='${turn}'`);
  for(const state of ["verifying","failed"]){
    assert.equal((await submit(await command("review-release"))).status,200);
    const review=await worker();
    assert.equal(review.instruction.target.thread,thread);
    assert.ok(await worker({action:"sync-check",sync:review.sync}));
    await worker({action:"sync-result",sync:review.sync,items:[item],verified:true,release:{...candidate,job:{id:5,state}}});
    assert.equal((await queue()).status,state==="failed"?200:409);
  }
  const retry=await worker();
  assert.equal(retry.instruction.candidate.job.id,5);
  sql("-c",`UPDATE "BuildChatTurn" SET workflow=workflow||'{"declined":true}' WHERE id='${turn}'`);
  assert.equal(await worker({action:"sync-check",sync:retry.sync}),null);
  sql("-c",`UPDATE "BuildChatTurn" SET workflow=workflow-'declined' WHERE id='${turn}';
    UPDATE "BuildThreadSync" SET requested=clock_timestamp()-interval '95 seconds'`);
  assert.equal((await read()).releases[0].report,null);
  await submit({kind:"scan"});
  const refresh=await worker();
  assert.equal(refresh.instruction,null);
  await worker({action:"sync-result",sync:refresh.sync,items:[item],verified:false});
  assert.equal((await queue()).status,409);
});
