import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { inspectionFixture } from "./routing-inspection.test.fixture";
import { importVideo } from "./test-fixtures/library-routing.test.data";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("one owner instruction waits for its discussion, survives a restart and delivers at most one reference",
  {skip:!bin,timeout:60000}, async t=>{
  const {db,pg,dir,entry,receipt,talk,fixture,event,run,network}=await inspectionFixture(t,bin!);
  const {associationUrl}=await import("../auth/association-request");
  const {receiptFingerprint}=await import("./routing-destination");
  const {postgresRoutingReceiver,postgresRoutingArchive,routingPermitDigest}=await import("./routing-postgres");
  const {eventId,projectId}=event;
  const {publicKey,privateKey}=generateKeyPairSync("ed25519");
  const scope={...event,classificationRevision:1,subject:importVideo,
    authorId:entry.actor.internalUserId,recordedAt:receipt.recordedAt};
  const proof=(value:unknown,target:object=scope)=>({scope:target,value,verified:true,expiresAtMs:Date.now()+60000});
  const assigned=fixture();
  const target={...scope,talkId:talk.id,threadId:talk.threadId,assignmentId:"a1",admissionId:"m1",
    latestRunId:"run-1",policyRevision:7,workerId:"mac",environmentId:"local",t3ProjectId:"project"};
  const version=run('SELECT xmin::text FROM "BuildTalk"');
  const work={talkId:talk.id,threadId:talk.threadId,updatedAt:(await db.buildTalk.findFirstOrThrow()).updatedAt.toISOString(),jobs:[]};
  const input={action:"preview-review-note-routing",eventId,classificationRevision:1} as const;
  const readers={
    history:()=>proof("verified-unsent"),coverage:()=>proof({complete:true,open:[work]}),
    eligibility:()=>proof("eligible-online",target),inspection:()=>assigned,
    confirmedPurpose:()=>proof({state:"owner-confirmed",confirmedBy:scope.authorId,revision:1,text:"Retain my chapters"},
      {...target,work,version}),
  };

  run('UPDATE "BuildControl" SET paused=false');
  run(readFileSync("lib/build/test-fixtures/routing-host.sql","utf8"));
  const install=readFileSync("scripts/postgres/dearbuild-routing-receiver.sql","utf8");
  run(install);
  run(readFileSync("scripts/postgres/dearbuild-routing-queue.sql","utf8"));
  const generation=randomUUID(),grantId=randomUUID();
  const signer=receiptFingerprint(publicKey);
  const permit={projectId,eventId,authorId:scope.authorId,recordedAt:receipt.recordedAt,
    classificationRevision:1,policyRevision:7,talkId:talk.id,threadId:talk.threadId,
    assignmentId:"a1",admission:"m1",workerId:"mac",previousRun:"run-1",profile:"approved",
    purposeRevision:1,purposeDigest:createHash("sha256").update("Retain my chapters").digest("hex"),
    environment:"local",remoteProject:"project"};
  const binding=routingPermitDigest(permit);
  const receiver=postgresRoutingReceiver(db,generation,privateKey);
  const archive=postgresRoutingArchive(db,[publicKey]);
  const deadline=Date.now()+45000;
  run(`INSERT INTO dearbuild_destination.enrollment(project,generation,signer,daily_limit)
    VALUES ('estio-pilot','${generation}','${signer}',1);
    INSERT INTO dearbuild_host.permission(sender,generation,scope,proof,expires)
      VALUES(session_user,'${generation}','${binding}','${grantId}',${deadline});
    INSERT INTO dearbuild_host.discussion(thread,latest,assignment,admission,policy,purpose)
      VALUES('private-thread','run-1','a1','m1',7,'${permit.purposeDigest}')`);
  assert.equal(await receiver.authorize(permit),null);
  run("UPDATE dearbuild_destination.enrollment SET paused=false,daily_limit=20");
  // The host can expose only these functions to the queue process.
  run(`CREATE ROLE wait_writer NOLOGIN;
    GRANT USAGE ON SCHEMA dearbuild_destination TO wait_writer`);
  assert.equal(run(`SELECT has_function_privilege('wait_writer','dearbuild_destination.waiting(uuid,uuid)','EXECUTE')`),"f");
  run(`GRANT EXECUTE ON FUNCTION dearbuild_destination.wait_window(uuid,text,boolean),
    dearbuild_destination.waiting(uuid,uuid),dearbuild_destination.wait_summary(uuid,uuid,text),
    dearbuild_destination.wait_once(uuid,text,uuid,uuid,text,text,integer,text,text,text,bigint,text),
    dearbuild_destination.end_wait(uuid,uuid,text,uuid) TO wait_writer`);
  await db.$transaction(async tx=>{
    await tx.$executeRawUnsafe("SET LOCAL ROLE wait_writer");
    const tableAccess=await tx.$queryRaw<{allowed:boolean}[]>`SELECT
      has_table_privilege(oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AS allowed FROM pg_class
      WHERE relnamespace='dearbuild_destination'::regnamespace AND relkind='r'`;
    assert.equal(tableAccess.length,4);
    assert.ok(tableAccess.every(row=>!row.allowed));
    const key=randomUUID(),target=randomUUID();
    const [window]=await tx.$queryRaw<{expires:bigint}[]>`
      SELECT dearbuild_destination.wait_window(${generation}::uuid,${signer},true) AS expires`;
    const create=()=>tx.$queryRaw<{ok:boolean}[]>`SELECT dearbuild_destination.wait_once(
      ${generation}::uuid,${signer},${key}::uuid,${target}::uuid,'test','test',1,repeat('a',64),
      repeat('b',64),repeat('c',64),${window.expires},repeat('A',86)) AS ok`;
    assert.deepEqual(await create(),[{ok:true}]);
    assert.deepEqual(await create(),[{ok:false}]);
    assert.deepEqual(await tx.$queryRaw`SELECT id FROM dearbuild_destination.waiting(
      ${generation}::uuid,${target}::uuid)`,[{id:key}]);
    assert.deepEqual(await tx.$queryRaw`SELECT dearbuild_destination.end_wait(
      ${generation}::uuid,${key}::uuid,'accepted',gen_random_uuid()) AS ok`,[{ok:false}]);
    assert.deepEqual(await tx.$queryRaw`SELECT dearbuild_destination.end_wait(
      ${generation}::uuid,${key}::uuid,'cancelled',NULL) AS ok`,[{ok:true}]);
  });
  const {POST}=await import("../../app/api/build/review-note-association/route");
  const {registerRoutingDestination,routingEntry}=await import("./routing-entry");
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
  const flags={DEARBUILD_OWNER_LOOKUP_ONLY:"1",DEARBUILD_OWNER_FILING_ENABLED:"1",DEARBUILD_OWNER_HISTORY_ENABLED:"1",
    DEARBUILD_OWNER_ROUTING_READ_ENABLED:"1",DEARBUILD_ASSOCIATION_REVIEW_KEY:"a".repeat(64)};
  const original=Object.keys(flags).map(name=>[name,process.env[name]] as const);
  function restore(){for(const [name,value] of original) if(value===undefined) delete process.env[name];else process.env[name]=value;}
  t.after(restore);
  Object.assign(process.env,flags);
  const {sessionDigest}=await import("./routing-queue");
  let busy=true,active=true;
  assigned.response.observe=async()=>busy ? {...assigned.metadata,status:"running",activeRunId:"run-1"} : assigned.metadata;
  const policy={signing:privateKey, active:(author:string,digest:string)=>
    active && author===scope.authorId && digest===sessionDigest(entry.sessionId)};
  const enroll=()=>registerRoutingDestination({readers,receiver,archive,queue:policy});
  const drain=()=>routingEntry()!.queue!.drain();
  assert.throws(()=>registerRoutingDestination({readers,receiver:{...receiver},archive,queue:policy}));
  let stop=enroll();
  t.after(()=>stop());
  async function offer(){
    const shown=await post(compare);
    assert.equal(shown.advice,"outcome",JSON.stringify(shown));
    const wait=await post({operation:"choose",input,answer:{choice:shown.choices[0].choice}});
    assert.equal(wait.advice,"wait");
    assert.ok(wait.reservation && wait.recheck!==wait.reservation);
    return wait;
  }
  const defer=(reservation:string)=>post({operation:"defer",input,answer:{reservation}});
  const cancel=(id:string)=>post({operation:"cancel-wait",input,id});
  const {POST:memory}=await import("../../app/api/build/product-memory/route");
  const check=async()=>{
    const response=await memory(new Request("https://estio.co/api/build/product-memory",{method:"POST",
      headers:entry.request.headers,body:JSON.stringify({action:"read-review-note-routing",eventId})}));
    assert.equal(response.status,200);
    return (await response.json()).queue;
  };
  // An old deadline cannot be renewed by reopening the comment.
  run(`INSERT INTO dearbuild_destination.deferred (id,generation,event,author,revision,talk,authority,session_digest,binding,expires,signature,created)
    VALUES(gen_random_uuid(),'${generation}','${eventId}','${scope.authorId}',1,'local',repeat('a',64),repeat('b',64),repeat('c',64),
    floor(extract(epoch FROM clock_timestamp())*1000)-5000,repeat('A',86),clock_timestamp()-interval '10 minutes')`);
  assert.equal((await check()).state,"expired");
  await drain();
  const before=await db.buildReviewNote.findFirstOrThrow();
  const invalid=await offer();
  assert.equal(await defer(invalid.recheck),"changed");
  assert.equal(await defer(invalid.reservation),"changed");
  const ready=await offer();
  busy=false;
  assert.equal(await defer(ready.reservation),"changed");
  busy=true;
  busy=false;
  const immediate=await post(compare);
  const immediateOffer=await post({operation:"choose",input,answer:{choice:immediate.choices[0].choice}});
  assert.equal(immediateOffer.advice,"suggest");
  busy=true;
  const first=await offer();
  const waiting=await defer(first.reservation);
  assert.equal(waiting.advice,"deferred",JSON.stringify(waiting));
  assert.equal(waiting.revision,1);
  assert.ok(waiting.until>Date.now() && waiting.until<=Date.now()+600000);
  assert.equal(await defer(first.reservation),"changed");
  busy=false;
  assert.equal(await post({operation:"confirm",input,answer:{
    action:"confirm-reference",confirmation:immediateOffer.confirmation}}),"held");
  assert.equal(await db.buildRoutingAttempt.count(),0);
  busy=true;
  assert.deepEqual(await post(compare),waiting);
  assert.deepEqual(await check(),{state:"waiting",revision:1,until:waiting.until});
  assert.equal(await cancel(waiting.id),"cancelled");
  assert.equal(await cancel(waiting.id),"changed");
  assert.equal((await check()).state,"cancelled");
  const next=await defer((await offer()).reservation);
  assert.equal(await cancel(waiting.id),"changed");
  active=false;
  await drain();
  active=true;
  assert.equal(await cancel(next.id),"changed");
  assert.equal((await check()).state,"held");
  assert.equal(run("SELECT count(*) FROM dearbuild_destination.deferred_end WHERE state='held'"),"1");

  // Pausing, a changed purpose or sign-out must leave no reusable consent.
  await defer((await offer()).reservation);
  run("UPDATE dearbuild_destination.enrollment SET paused=true");
  await drain();
  run("UPDATE dearbuild_destination.enrollment SET paused=false");
  await defer((await offer()).reservation);
  const oldPurpose=readers.confirmedPurpose;
  readers.confirmedPurpose=()=>proof({state:"owner-confirmed",confirmedBy:scope.authorId,revision:2,text:"Different result"},
    {...target,work,version});
  await drain();
  readers.confirmedPurpose=oldPurpose;
  await defer((await offer()).reservation);
  const observe=assigned.response.observe;
  assigned.response.observe=async()=>{ active=false; return assigned.metadata; };
  await drain();
  assigned.response.observe=observe;
  active=true;
  assert.equal(run("SELECT count(*) FROM dearbuild_destination.deferred_end WHERE state='held'"),"4");
  // Cancel while a worker has an outstanding metadata query. Its late
  // idle answer has no authority to resurrect the cancelled instruction.
  const interrupted=await defer((await offer()).reservation);
  let entered!:()=>void,release!:()=>void;
  const started=new Promise<void>(resolve=>{entered=resolve;});
  const resume=new Promise<void>(resolve=>{release=resolve;});
  assigned.response.observe=async()=>{ entered(); await resume; return assigned.metadata; };
  const probing=drain();
  await started;
  assert.equal(await cancel(interrupted.id),"cancelled");
  release();
  await probing;
  assigned.response.observe=observe;
  assert.equal(await db.buildRoutingAttempt.count(),0);
  await defer((await offer()).reservation);
  assigned.response.observe=()=>new Promise<never>(()=>{});
  await drain();
  assigned.response.observe=observe;
  assert.equal((await check()).state,"held");
  const queued=await defer((await offer()).reservation);
  assert.equal(queued.advice,"deferred");
  await assert.rejects(db.$executeRawUnsafe("DELETE FROM dearbuild_destination.deferred"),/append only/);
  stop();
  await db.$disconnect();
  pg("pg_ctl","-D",dir+"/db","-m","fast","-w","-l",dir+"/log","restart");
  stop=enroll();
  assert.deepEqual(await post(compare),queued);
  await drain();
  assert.equal(await db.buildRoutingAttempt.count(),0);
  assert.equal(run("SELECT count(*) FROM dearbuild_host.native_run"),"0");
  busy=false;
  await Promise.all([drain(),drain()]);
  await drain();
  assert.equal(run("SELECT count(*) FROM dearbuild_destination.deferred_end WHERE state='accepted'"),"1");
  assert.equal(run("SELECT count(*) FROM dearbuild_host.native_run"),"1");
  assert.deepEqual(JSON.parse(run("SELECT reference FROM dearbuild_host.native_run")),
    {kind:"library-request-reference",...event,classificationRevision:1});
  assert.equal(await db.buildRoutingAttempt.count(),1);
  assert.equal(await cancel(queued.id),"changed");
  assert.equal(await post({operation:"recover",eventId}),"confirmed");
  assert.equal(await db.buildRoutingReceipt.count(),1);
  assert.equal(await check(),undefined);
  assert.deepEqual(await db.buildReviewNote.findFirstOrThrow(),before);
  assert.equal(await db.buildJob.count(),0);
  assert.equal(network.mock.callCount(),0);
});
