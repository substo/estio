import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import test from "node:test";
import type { RoutingPacket, ConditionalReceiver } from "./routing-destination";
import { inspectionFixture } from "./routing-inspection.test.fixture";
import { importVideo } from "./test-fixtures/library-routing.test.data";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("one committed conditional reference, lost acknowledgement and fresh recovery after correction",
  {skip:!bin,timeout:60000}, async t=>{
  const {db,pg,dir,socket,entry,session,receipt,talk,fixture,event,run,network,search,fileUnder}=await inspectionFixture(t,bin!);
  const {associationUrl}=await import("../auth/association-request");
  const {reviewHandoff}=await import("./routing-handoff");
  const {conditionalDestination,dispatchDigest,routingReceiptBytes}=await import("./routing-destination");
  const {recoverRoutingReceipt,libraryRoutingInbox,reconcileLibraryRouting}=await import("./routing-inbox");
  const {readRoutingStatus}=await import("./routing-owner-status");
  const {eventId,projectId}=event;
  const auth={...entry,request:new Request(associationUrl,{method:"POST",headers:entry.request.headers})};
  const {publicKey,privateKey}=generateKeyPairSync("ed25519");
  const alternate=generateKeyPairSync("ed25519");
  const scope={...event,classificationRevision:1,subject:importVideo,
    authorId:entry.actor.internalUserId,recordedAt:receipt.recordedAt};
  const proof=(value:unknown,target:object=scope)=>({scope:target,value,verified:true,expiresAtMs:Date.now()+60000});
  const assigned=fixture();
  const target={...scope,talkId:talk.id,threadId:talk.threadId,assignmentId:"a1",admissionId:"m1",
    latestRunId:"run-1",policyRevision:7,workerId:"mac",environmentId:"local",t3ProjectId:"project"};
  const version=run('SELECT xmin::text FROM "BuildTalk"');
  const work={talkId:talk.id,threadId:talk.threadId,updatedAt:(await db.buildTalk.findFirstOrThrow()).updatedAt.toISOString(),jobs:[]};
  const input={action:"preview-review-note-routing",eventId,classificationRevision:1} as const;
  const heard:RoutingPacket[]=[];
  let lifetime=70000;
  const receiver:ConditionalReceiver={
    receiptKey:publicKey,
    authorize:async()=>({historyProofId:randomUUID(),expires:Date.now()+lifetime,limitPerDay:1}),
    async compareAndAccept(packet){
      heard.push(packet);
      throw new Error("lost reply");
    },
  };
  const destination=conditionalDestination(receiver);
  let purposeRevision=1;
  const readers={
    history:()=>proof("verified-unsent"),coverage:()=>proof({complete:true,open:[work]}),
    eligibility:()=>proof("eligible-online",target),inspection:()=>assigned,
    confirmedPurpose:()=>proof({state:"owner-confirmed",confirmedBy:scope.authorId,revision:purposeRevision,text:"Retain my chapters"},
      {...target,work,version}),
  };
  const create=()=>reviewHandoff(readers,destination);
  async function prepare(){
    const view=create();
    const shown=await view.compare(input,auth);
    assert.ok(shown && typeof shown!=="string" && shown.advice==="outcome",JSON.stringify(shown));
    const offer=await view.choose(input,auth,{choice:shown.choices[0].choice});
    assert.ok(offer && typeof offer!=="string" && "confirmation" in offer);
    return ()=>view.confirm(input,auth,{action:"confirm-reference",confirmation:offer.confirmation});
  }
  run('UPDATE "BuildControl" SET paused=false');
  await assert.rejects((await prepare())());
  assert.equal(heard.length,0);
  assert.equal(await db.buildRoutingAttempt.count(),0);
  lifetime=10000;
  const {POST}=await import("../../app/api/build/review-note-association/route");
  const {registerRoutingDestination}=await import("./routing-entry");
  const {routingHeader}=await import("./routing-clarification-api");
  const post=async(command:unknown,status=200)=>{
    const headers=new Headers(entry.request.headers);
    headers.set(routingHeader,"v1");
    const response=await POST(new Request(associationUrl,{method:"POST",headers,body:JSON.stringify(command)}));
    assert.equal(response.status,status);
    assert.equal(response.headers.get("cache-control"),"private, no-store");
    return response.json();
  };
  const compare={operation:"compare",input};
  const flag="DEARBUILD_OWNER_ROUTING_WRITE_ENABLED";
  const old=process.env[flag];
  t.after(()=>{if(old===undefined)delete process.env[flag];else process.env[flag]=old;});
  process.env[flag]="1";
  await post(compare,404);
  let reply:unknown;
  const unregister=registerRoutingDestination({readers,receiver,archive:{receiptKey:()=>publicKey,lookup:async()=>reply}});
  t.after(unregister);
  process.env[flag]="0";
  await post(compare,404);
  process.env[flag]="1";
  await post({...compare,threadId:"override"},400);
  const flags={DEARBUILD_OWNER_LOOKUP_ONLY:"1",DEARBUILD_OWNER_FILING_ENABLED:"1",DEARBUILD_OWNER_HISTORY_ENABLED:"1",
    DEARBUILD_OWNER_ROUTING_READ_ENABLED:"1",DEARBUILD_ASSOCIATION_REVIEW_KEY:"a".repeat(64)};
  const original=Object.keys(flags).map(name=>[name,process.env[name]] as const);
  function restore(){for(const [name,value] of original) if(value===undefined) delete process.env[name];else process.env[name]=value;}
  t.after(restore);
  Object.assign(process.env,flags);
  process.env.DEARBUILD_OWNER_ROUTING_READ_ENABLED="0";
  await post(compare,404);
  process.env.DEARBUILD_OWNER_ROUTING_READ_ENABLED="1";
  await assert.rejects(libraryRoutingInbox(auth.request,{...event,recordedAt:receipt.recordedAt,action:"recover"}));
  const shown=await post(compare);
  assert.equal(shown.advice,"outcome");
  const choose={operation:"choose",input,answer:{choice:shown.choices[0].choice}};
  const idle=assigned.response.observe;
  assigned.response.observe=async()=>({...assigned.metadata,status:"running",activeRunId:"run-1"});
  const busy=await post(choose);
  assert.equal(busy.advice,"wait");
  assert.ok(busy.recheck && !busy.confirmation);
  assert.equal(await post({operation:"confirm",input,answer:{action:"confirm-reference",confirmation:busy.recheck}}),"held");
  const previous=await post(compare);
  const superseded=await post({...choose,answer:{choice:previous.choices[0].choice}});
  purposeRevision++;
  assert.equal((await post({...choose,answer:{choice:superseded.recheck}})).advice,"stale-choice");
  purposeRevision--;
  const fresh=await post(compare);
  const waiting=await post({...choose,answer:{choice:fresh.choices[0].choice}});
  const retry={...choose,answer:{choice:waiting.recheck}};
  const again=await post(retry);
  assert.equal(again.advice,"wait");
  assert.notEqual(again.recheck,waiting.recheck);
  assert.equal(await post(retry),"changed");
  assigned.response.observe=idle;
  const offer=await post({...choose,answer:{choice:again.recheck}});
  assert.equal(offer.advice,"suggest");
  assert.equal(await db.buildRoutingAttempt.count(),0);
  assert.equal(heard.length,0);
  assert.equal(offer.purpose,"Retain my chapters");
  assert.equal(await post(choose),"changed");
  const approved={operation:"confirm",input,answer:{action:"confirm-reference",confirmation:offer.confirmation}};
  await post({...approved,answer:{...approved.answer,threadId:"other"}},400);
  const next=await post(compare);
  const extra=await post({...choose,answer:{choice:next.choices[0].choice}});
  const other={...approved,answer:{...approved.answer,confirmation:extra.confirmation}};
  const results=await Promise.all([post(approved),post(approved),post(other)]);
  restore();
  assert.deepEqual(results.sort(),["changed","held","uncertain"]);
  assert.equal(heard.length,1);
  const [packet]=heard;
  assert.equal(packet.condition.previousRun,"run-1");
  assert.deepEqual(JSON.parse(packet.reference),{kind:"library-request-reference",...event,classificationRevision:1});
  assert.doesNotMatch(JSON.stringify(packet),/Retain my chapters|Keep my notes|private-admin|ownerId|sessionId/);
  const digest=dispatchDigest(packet);
  assert.equal(run('SELECT digest FROM "BuildRoutingDispatch"'),digest);
  await assert.rejects(db.$executeRawUnsafe('DELETE FROM "BuildRoutingDispatch"'),/append only/);
  assert.equal(await db.buildRoutingAttempt.count(),1);
  const {projectId:_p,eventId:_e,sequence:_s,recordedAt:_r,...attempt}=await db.buildRoutingAttempt.findFirstOrThrow();
  const result={outcome:"confirmed",receiptId:randomUUID(),runId:"run-2"} as const;
  const signed=(d=digest,body:Parameters<typeof routingReceiptBytes>[1]=result)=>({
    result:body,signature:sign(null,routingReceiptBytes(d,body),privateKey).toString("base64url"),
  });
  assert.equal(await libraryRoutingInbox(auth.request,{...event,recordedAt:receipt.recordedAt,
    action:"receipt",attempt,receiptId:result.receiptId,outcome:"confirmed"}),null);
  const legacy=t.mock.fn(async()=>null);
  assert.equal(await reconcileLibraryRouting(auth.request,eventId,legacy),"held");
  assert.equal(legacy.mock.callCount(),0);
  await fileUnder(1,search);
  await db.$disconnect();
  pg("pg_dump",...socket,"-Fc","-f",dir+"/dispatch.dump","postgres");
  pg("pg_ctl","-D",dir+"/db","-m","fast","-w","-l",dir+"/log","restart");
  pg("createdb",...socket,"restored");
  pg("pg_restore",...socket,"-e","-d","restored",dir+"/dispatch.dump");
  assert.equal(pg("psql","-X",...socket,"-d","restored","-Atc",
    'SELECT digest FROM "BuildRoutingDispatch"').toString().trim(),digest);
  const recover=(reply:unknown,key=publicKey)=>recoverRoutingReceipt(auth.request,eventId,
    {receiptKey:()=>key,lookup:async()=>reply});
  for(const answer of [null,{...signed(),extra:true},signed("f".repeat(64)),signed(digest,{...result,runId:"run-1"}),
    {...signed(),result:{...result,receiptId:randomUUID()}}]) assert.equal(await recover(answer),"held");
  assert.equal(await recover(signed(),alternate.publicKey),"held");
  await assert.rejects(recoverRoutingReceipt(auth.request,eventId,{receiptKey:()=>publicKey,
    lookup:async()=>{session.sessionId="replaced";return signed();}}));
  session.sessionId=entry.sessionId;
  assert.equal(await db.buildRoutingReceipt.count(),0);
  const lookup=t.mock.fn(async(key:unknown)=>{assert.deepEqual(key,{projectId,attemptId:packet.attemptId});return signed();});
  const check=()=>recoverRoutingReceipt(auth.request,eventId,{receiptKey:()=>publicKey,lookup});
  assert.deepEqual(await Promise.all([check(),check()]),["confirmed","confirmed"]);
  reply=signed();
  Object.assign(process.env,flags);
  assert.equal(await post({operation:"recover",eventId}),"confirmed");
  restore();
  const reads=lookup.mock.callCount();
  assert.equal(await check(),"confirmed");
  assert.equal(lookup.mock.callCount(),reads);
  assert.equal(await db.buildRoutingReceipt.count(),1);
  const status=await readRoutingStatus(eventId,entry);
  assert.ok(status && typeof status!=="string");
  assert.deepEqual(status.delivery,{state:"confirmed",relation:"superseded",classificationRevision:1,sequence:1});
  assert.equal(status.current?.target?.id,search.id);
  assert.equal(await db.buildJob.count(),0);
  assert.equal(heard.length,1);
  assert.equal(network.mock.callCount(),0);
});
