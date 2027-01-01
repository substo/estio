import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {fixture} from "./work-release.test.fixture";
import {syncJob} from "@/lib/build/thread-sync";
import type {ReleaseCandidate} from "@/lib/build/work-release";
import {syncThreads} from "../../../scripts/build/thread-sync";
const bin=process.env.DEARBUILD_TEST_PG_BIN;
test("independent Work release requires a fresh review, one approval and a matching Mac receipt",
  {skip:!bin,timeout:120000},async t=>{
  const {worker,submit,read,session,relay,poll,sql,db}=await fixture(t);
  const id=randomUUID(),projectId=randomUUID(),environment=randomUUID(),title="Review Library changes";
  const updated="2026-12-30T12:00:00Z",branch="work/test";
  const snapshot={environment,title,updated,model:"astra",branch,status:"completed",runs:3,pending:0,settled:false,snoozed:false};
  const thread={threadId:id,projectId,parentThreadId:null,createdBy:"user",title,branch,worktreePath:"/fixture",
    latestRunId:"run",updatedAt:updated,snoozed:false,pinned:false,blockedOnThreadWait:false,waitingForInput:false,
    pendingBackgroundTasks:[],settled:false,status:"completed",archived:false,activeRunId:null,pendingRequestCount:0,
    link:`https://app.t3.codes/threads/${environment}/${id}`};
  const call=async(name:string)=>{
    if(name==="t3_thread_read")return {thread};
    assert.equal(name,"t3_thread_list");return {projectId,threads:[thread],total:1,nextCursor:null};
  };
  const candidate={head:"a".repeat(40),base:"b".repeat(40),binding:"c".repeat(64),branch,files:4,commits:2};
  let submits=0,accepted=false;
  const processJob=async()=>{
    const job=syncJob.parse(await worker());
    await syncThreads({directory:"",projectId,checkout:"",settle:async target=>{
      assert.equal(target,id);
      assert.ok(accepted);
      thread.settled=true;
    },workRelease:async(target,_call,approval):Promise<ReleaseCandidate>=>{
      assert.equal(target.id,id);
      if(!approval)return accepted?{...candidate,job:{id:42,state:"accepted"}}:candidate;
      assert.deepEqual(approval.candidate,candidate);
      submits++;
      return {...candidate,job:{id:42,state:"queued"}};
    }},job,call,worker);
    return job;
  };
  await relay(poll);
  await submit({kind:"scan"});
  await processJob();
  sql("-c",`UPDATE "BuildTrackedThread" SET requested=NULL,checked=clock_timestamp(),snapshot='${JSON.stringify(snapshot)}'
    WHERE "threadId"='${id}'`);
  const {page}=await session(390);
  page.setDefaultTimeout(15000);
  await page.getByRole("link",{name:new RegExp(title)}).click();
  await page.getByRole("heading",{name:title}).waitFor();
  await submit({kind:"scan",focus:id});
  await processJob();
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  async function send(name:string,kind:string){
    const sent=page.waitForResponse(r=>r.request().postData()?.includes('"kind":"'+kind+'"')===true);
    await button(name).click();
    const result=await sent;
    assert.equal(result.status(),200);
    return result.request().postDataJSON().command;
  }
  await send("Review deployment","review-release");
  assert.equal(await worker(poll,false),null);
  const review=await processJob();
  assert.equal(review.instruction?.operation,"review-release");
  assert.equal(submits,0);
  const reviewed=await read();
  assert.equal(reviewed.releases[0].report.head,candidate.head);
  await button("Deploy").click();
  const dialog=page.getByRole("dialog",{name:"Deploy this revision"});
  assert.ok(await button("Approve and queue").isDisabled());
  await dialog.getByRole("checkbox").check();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  const command=await send("Approve and queue","queue-release");
  assert.equal((await submit(command)).status,409);
  const queued=await processJob();
  assert.equal(submits,1);
  assert.deepEqual(await db.$queryRaw`SELECT claim,branch,head FROM "BuildWorkReleaseApproval"`,
    [{claim:queued.sync,branch,head:candidate.head}]);
  assert.equal(await worker({action:"sync-check",sync:queued.sync}),null);
  await page.getByText("Release #42 · Waiting").waitFor();
  assert.ok(await button("Finish & settle").isDisabled());
  assert.equal(await button("Deploy").count(),0);
  const latest=await read();
  assert.equal((await submit({...command,revision:latest.revision})).status,409);
  assert.equal((await submit({...command,head:"d".repeat(40),revision:latest.revision})).status,409);
  assert.equal(submits,1);
  accepted=true;
  await send("Check release","review-release");
  await processJob();
  await page.getByText("Release #42 · Accepted").waitFor();
  assert.equal(thread.settled,false);
  await button("Finish & settle").click();
  const finish=await send("Settle only","finish");
  assert.equal(finish.background,false);
  await processJob();
  assert.equal(thread.settled,true);
  assert.equal((await read()).items.find((item:{id:string})=>item.id===id).settled,true);
  assert.equal(submits,1);
});
