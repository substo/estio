import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {taskWorkspace,trackingTables} from "./owner-task.test.fixture";
import {backgroundHeader,coverageHeader,trackingHeader,type TrackedThread} from "@/lib/build/tracked-threads";
import {queueState} from "@/lib/build/thread-queue";
import {rootHeader} from "@/lib/build/thread-identity";

const bin=process.env.DEARBUILD_TEST_PG_BIN;
test("background sections use bounded, revocable priority until Product has a verified final report",
  {skip:!bin,timeout:65000},async t=>{
  const {request,post,relay,poll,sql,secret}=await taskWorkspace(t,bin!);
  trackingTables(sql);
  const mac=await import("../../api/build/chat-relay/route");
  const owner=await import("../../api/build/owner-chat/route");
  const worker=async(modern=true,history=false)=>{
    const response=await mac.POST(new Request("https://estio.co/api/build/chat-relay",{method:"POST",
      headers:{host:"estio.co",authorization:"Bearer "+secret,"content-type":"application/json",[trackingHeader]:"v1",
        "x-dearbuild-analysis":"v1",[rootHeader]:"v1",...(history?{"x-dearbuild-backfill":"v1"}:{}),
        [coverageHeader]:"v1",...(modern?{[backgroundHeader]:"v1"}:{})},body:JSON.stringify(poll)}));
    assert.equal(response.status,200);return response.json();
  };
  const tracked=(command:object,modern=true)=>owner.POST(request({url:"https://estio.co/api/build/owner-chat",
    headers:{"sec-fetch-site":"same-origin","x-forwarded-host":"estio.co","x-forwarded-proto":"https",
      "x-forwarded-port":"443","x-studio-tenant":null,cookie:"__session=fixture",[rootHeader]:"v2",[coverageHeader]:"v1",
      [backgroundHeader]:modern?"v1":null},body:JSON.stringify({action:"tracked",command})}));
  await relay(poll);
  await post({action:"threads",command:{kind:"scan"}});
  const id="mcp:launch:"+"b".repeat(64),other="mcp:launch:"+"a".repeat(64),environment=randomUUID(),updated="2026-12-30T12:00:00Z";
  const snapshot={environment,title:"Independent work",updated,model:"gpt-6.3-astra",branch:null,status:"completed",runs:17,pending:0,settled:true,snoozed:false};
  const outcome={area:"Studio",feature:"Media",topic:"Study",featureId:null,pages:[],edition:"estio",
    status:"implemented",summary:"Change the layout",position:33,value:null,replaces:[]};
  const report=(section:number,sections=10)=>({updated,analyzed:updated,runs:17,messages:20,ownerMessages:1,agentBrief:true,
    partial:section<sections,model:"gpt-6.2-sol",intent:{position:0,text:"Change the study layout"},decisions:[],stages:[],open:[],outcomes:[outcome],
    coverage:{source:22,owner:1,assistant:19,agent:2,system:0,excluded:2,included:section===sections?20:section,
      shortened:0,section,sections,fingerprint:"c".repeat(64),unmatched:[],limited:false,releases:[],commits:[]}});
  const seed=(threadId:string)=>sql("-c",`INSERT INTO "BuildTrackedThread" ("projectId","userId","ownerVersion","accountVersion","threadId","launchId",app,requested,snapshot)
    SELECT "projectId","userId","ownerVersion","accountVersion",gen_random_uuid(),'${threadId}','estio',NULL,
    '${JSON.stringify(snapshot)}' FROM "BuildThreadSync"`);
  seed(id);
  const row=async(modern=true):Promise<TrackedThread>=>(await (await tracked({kind:"list"},modern)).json()).find((r:TrackedThread)=>r.threadId===id);
  const recall=async()=>(await tracked({kind:"recall",app:"estio"})).json();
  const act=async(mode="start",status=200)=>{
    const command={kind:"background",mode,threadId:id,revision:(await row()).revision};
    assert.equal((await tracked(command)).status,status);
    return command;
  };
  const receipt=(job:{inspect:string;claim:string;analyze:string;analysisRuns:number},section:number,sections=10)=>({
    action:"tracked-result",inspect:job.inspect,claim:job.claim,analyze:job.analyze,analysisRuns:job.analysisRuns,snapshot,knowledge:report(section,sections)});
  assert.equal((await tracked({kind:"background",mode:"start",threadId:id,revision:(await row()).revision},false)).status,400);
  const start=await act();
  assert.equal((await tracked(start)).status,409,"no duplicate allowance");
  assert.equal((await row(false)).background,undefined);
  assert.equal(await worker(false),null,"an old relay cannot claim a paid section");
  sql("-c",`UPDATE "BuildTrackedThread" SET requested=clock_timestamp()-interval '10 minutes'`);
  assert.equal(queueState(await row(),undefined),"waiting");
  await act("stop");
  assert.equal(await worker(),null,"unclaimed work is cancelled");
  await act();
  seed(other);
  sql("-c",`UPDATE "BuildTrackedThread" SET requested=clock_timestamp()-interval '1 minute',analysis='queued' WHERE "launchId"='${other}'`);
  const first=await worker();
  assert.equal(first.inspect,id,"explicit priority wins over another queued section");
  assert.equal(first.environment,environment);
  assert.equal(first.analysisRuns,17);
  assert.equal(await relay({...receipt(first,1),analysisRuns:18}),null);
  assert.equal(await relay({...receipt(first,1),snapshot:{...snapshot,environment:randomUUID()}}),null);
  assert.equal(await relay({...receipt(first,1),snapshot:{...snapshot,settled:false}}),null);
  sql("-c",`DELETE FROM "BuildTrackedThread" WHERE "launchId"='${other}'`);
  await act("stop");
  assert.deepEqual(await relay(receipt(first,1)),{ok:true});
  assert.equal((await row()).background,-1);
  assert.equal(await worker(),null,"stopping during a call retains its checkpoint without starting another");
  await act();
  const lost=await worker();
  assert.equal(lost.previous.coverage.section,1);
  assert.equal(await worker(),null,"no concurrent claim");
  sql("-c",`UPDATE "BuildTrackedThread" SET requested=clock_timestamp()-interval '4 minutes',"claimAt"=clock_timestamp()-interval '4 minutes'`);
  assert.equal(await worker(),null,"no automatic retry of a lost model result");
  assert.equal(await relay(receipt(lost,2)),null);
  assert.equal((await row()).analysis,"failed");
  await act();
  // No owner requests while the browser is closed.
  for(let section=2;section<=9;section++){
    const job=await worker();
    assert.equal(job.previous.coverage.section,section-1);
    const input=receipt(job,section);
    assert.deepEqual(await relay(input),{ok:true});
    assert.equal(await relay(input),null);
  }
  assert.equal(await worker(),null);
  assert.equal((await row()).background,0);
  assert.deepEqual(await recall(),[],"Product must not read an unfinished report");
  await act();
  assert.equal((await row()).background,1);
  const last=await worker();
  const result=receipt(last,10);
  assert.equal(await relay({...result,knowledge:{...result.knowledge,coverage:{...result.knowledge.coverage,fingerprint:"f".repeat(64)}}}),null);
  assert.deepEqual(await relay(result),{ok:true});
  assert.equal((await row()).background,undefined);
  assert.equal((await recall())[0].outcomes[0].summary,outcome.summary);
  await act("start",409);
  assert.equal(await worker(),null);
  assert.equal((await row()).oneTime,true);
  assert.equal((await row(false)).oneTime,undefined);
  // The selected conversation was not previously following future runs.
  // A saved one-off report cannot grant that permission on a new run.
  const next={...snapshot,runs:18,updated:"2026-12-30T12:05:00Z",settled:false};
  sql("-c",`UPDATE "BuildTrackedThread" SET requested=clock_timestamp()`);
  const read=await worker();
  assert.equal(read.analyze,undefined);
  assert.deepEqual(await relay({action:"tracked-result",...read,snapshot:next}),{ok:true});
  assert.equal(await worker(),null);
  await act();
  const pending=await worker();
  assert.equal(pending.analysisRuns,18);
  const later={...next,runs:19,updated:"2026-12-30T12:10:00Z"};
  const {hints:ignored,...ticket}=pending;
  assert.deepEqual(await relay({action:"tracked-result",...ticket,snapshot:later}),{ok:true});
  assert.equal((await row()).background,undefined);
  assert.equal(await worker(),null,"a changed thread cannot inherit an old run's remaining allowance");

  // Even a confirmed one-off request must honor revoked history consent.
  sql("-c",`UPDATE "BuildTrackedThread" SET snapshot='${JSON.stringify(snapshot)}',knowledge=NULL,historical=true`);
  await act("start",409);
  sql("-c",`UPDATE "BuildThreadSync" SET "historyEnabled"=true`);
  await act();
  const paused=await worker(true,true);
  sql("-c",`UPDATE "BuildThreadSync" SET "historyEnabled"=false`);
  assert.equal(await relay(receipt(paused,1)),null);
  sql("-c",`UPDATE "BuildThreadSync" SET "historyEnabled"=true`);
  assert.equal(await worker(true,true),null);
  assert.equal((await row()).progress,null);
  sql("-c",`UPDATE "BuildTrackedThread" SET historical=false,snapshot=jsonb_set(snapshot,'{status}','"running"')`);
  await act("start",409);
  sql("-c",`UPDATE "BuildTrackedThread" SET snapshot='${JSON.stringify(snapshot)}'`);
  await act();
  const revoked=await worker();
  sql("-c",`UPDATE "BuildProjectMember" SET "revokedAt"=now() WHERE "userId"='private-admin'`);
  assert.equal(await relay(receipt(revoked,1)),null);
  assert.equal((await tracked({kind:"list"})).status,403);
});
