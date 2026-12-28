import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import test from "node:test";
import { provisionDiscussion, issueReferencePermission } from "./test-fixtures/routing-host.test.fixture";
import type { TransactionalReceiver } from "./routing-destination";
import { inspectionFixture } from "./routing-inspection.test.fixture";
import { importVideo } from "./test-fixtures/library-routing.test.data";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("the owner confirmation and native discussion append commit together, with public-key recovery after restart",
  {skip:!bin,timeout:60000}, async t=>{
  const {db,pg,dir,socket,entry,receipt,talk,fixture,event,run,network,search,fileUnder}=await inspectionFixture(t,bin!);
  const {associationUrl}=await import("../auth/association-request");
  const {reviewHandoff}=await import("./routing-handoff");
  const {conditionalDestination,receiptFingerprint}=await import("./routing-destination");
  const {postgresRoutingReceiver,postgresRoutingArchive}=await import("./routing-postgres");
  const {recoverRoutingReceipt}=await import("./routing-inbox");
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
  const readers={
    history:()=>proof("verified-unsent"),coverage:()=>proof({complete:true,open:[work]}),
    eligibility:()=>proof("eligible-online",target),inspection:()=>assigned,
    confirmedPurpose:()=>proof({state:"owner-confirmed",confirmedBy:scope.authorId,revision:1,text:"Retain my chapters"},
      {...target,work,version}),
  };

  run('UPDATE "BuildControl" SET paused=false');
  const host=readFileSync("scripts/postgres/dearbuild-routing-host.sql","utf8");
  const install=readFileSync("scripts/postgres/dearbuild-routing-receiver.sql","utf8");
  run("CREATE ROLE receipt_reader NOLOGIN; ALTER DEFAULT PRIVILEGES GRANT SELECT ON TABLES TO receipt_reader");
  assert.throws(()=>run(host),/Unexpected native discussion grants/);
  assert.throws(()=>run(install),/Unexpected routing grants/);
  run("ALTER DEFAULT PRIVILEGES REVOKE SELECT ON TABLES FROM receipt_reader");
  run(host);
  run(install);
  run(readFileSync("scripts/postgres/dearbuild-routing-queue.sql","utf8"));
  run(`INSERT INTO dearbuild_destination.deferred (id,generation,event,author,revision,talk,authority,session_digest,binding,expires,signature)
    VALUES(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'fixture',1,'local',repeat('a',64),repeat('b',64),repeat('c',64),
    floor(extract(epoch FROM clock_timestamp())*1000)+60000,repeat('A',86))`);
  run(`GRANT USAGE ON SCHEMA dearbuild_destination TO receipt_reader;
    GRANT EXECUTE ON FUNCTION dearbuild_destination.read_result(text,uuid) TO receipt_reader`);
  assert.equal(run(`SELECT has_table_privilege('receipt_reader','dearbuild_destination.result','SELECT'),
    has_function_privilege('receipt_reader','dearbuild_destination.accept(uuid,text,text,uuid,text,text,jsonb,uuid,uuid,text)','EXECUTE'),
    has_function_privilege('receipt_reader','dearbuild_destination.reserve(uuid,text,text)','EXECUTE')`),"f|f|f");
  const generation=randomUUID(),grantId=randomUUID();
  const signer=receiptFingerprint(publicKey);
  const permit={projectId,eventId,authorId:scope.authorId,recordedAt:receipt.recordedAt,
    classificationRevision:1,policyRevision:7,talkId:talk.id,threadId:talk.threadId,
    assignmentId:"a1",admission:"m1",workerId:"mac",previousRun:"run-1",profile:"approved",
    purposeRevision:1,purposeDigest:createHash("sha256").update("Retain my chapters").digest("hex"),
    environment:"local",remoteProject:"project"};
  const receiver=postgresRoutingReceiver(db,generation,privateKey);
  const archive=postgresRoutingArchive(db,[publicKey]);
  assert.throws(()=>postgresRoutingReceiver(db,generation,publicKey));
  assert.throws(()=>postgresRoutingArchive(db,[privateKey]));
  assert.equal(await receiver.authorize(permit),null);
  assert.equal(run(`SELECT has_schema_privilege('receipt_reader','dearbuild_host','USAGE'),
    has_table_privilege('receipt_reader','dearbuild_host.native_run','INSERT,UPDATE,DELETE'),
    has_function_privilege('receipt_reader','dearbuild_host.append_reference(text,uuid,text,jsonb,uuid)','EXECUTE')`),"f|f|f");
  const deadline=Date.now()+45000;
  run(`INSERT INTO dearbuild_destination.enrollment(project,generation,signer,daily_limit)
    VALUES ('estio-pilot','${generation}','${signer}',1)`);
  await provisionDiscussion(db,generation,permit,deadline,grantId);
  assert.equal(await receiver.authorize(permit),null);
  run("UPDATE dearbuild_destination.enrollment SET paused=false");
  assert.equal(await postgresRoutingReceiver(db,randomUUID(),privateKey).authorize(permit),null);
  assert.equal(await postgresRoutingReceiver(db,generation,alternate.privateKey).authorize(permit),null);
  for(const key of Object.keys(permit)) assert.equal(await receiver.authorize({...permit,[key]:"wrong"}),null,key);
  const grant={historyProofId:grantId,expires:deadline,limitPerDay:1};
  assert.deepEqual(await receiver.authorize(permit),grant);
  await assert.rejects(issueReferencePermission(db,generation,permit,deadline),/23505.*Key \(event\)/);
  const before=await db.buildReviewNote.findFirstOrThrow();
  async function prepare(custom:TransactionalReceiver, change?: "environment" | "remoteProject" | "profile" | "admission" | "assignmentId" | "purposeDigest"){
    const destination=conditionalDestination(custom);
    const view=reviewHandoff(readers,change ? {
      ...destination,stage:(tx,scope,operation,reference,expires)=>
        destination.stage(tx,{...scope,[change]:"different"},operation,reference,expires),
    } : destination);
    const shown=await view.compare(input,auth);
    assert.ok(shown && typeof shown!=="string" && shown.advice==="outcome",JSON.stringify(shown));
    const offer=await view.choose(input,auth,{choice:shown.choices[0].choice});
    assert.ok(offer && typeof offer!=="string" && "confirmation" in offer);
    return ()=>view.confirm(input,auth,{action:"confirm-reference",confirmation:offer.confirmation});
  }

  const empty=()=>{
    assert.equal(run(`SELECT (SELECT count(*) FROM "BuildRoutingAttempt"),
      (SELECT count(*) FROM "BuildRoutingDispatch"),(SELECT count(*) FROM dearbuild_destination.result),
      (SELECT count(*) FROM dearbuild_host.native_run),(SELECT consumed FROM dearbuild_host.permission)`),"0|0|0|0|f");
  };
  for (const [table,change,restore] of [
    ["dearbuild_destination.enrollment","paused=true","paused=false"],
    ["dearbuild_host.permission","allowed=false","allowed=true"],
    ["dearbuild_host.permission","expires=1","expires="+deadline],
    ["dearbuild_host.permission","sender='other'","sender=session_user"],
    ["dearbuild_host.discussion","busy=true","busy=false"],
    ["dearbuild_host.discussion","eligible=false","eligible=true"],
    ["dearbuild_host.discussion","author='other'","author='private-admin'"],
    ["dearbuild_host.discussion","purpose_revision=2","purpose_revision=1"],
    ["dearbuild_host.discussion","remote_project='foreign'","remote_project='project'"],
    ["dearbuild_host.discussion","profile='unapproved'","profile='approved'"],
    ["dearbuild_host.discussion","latest='new'","latest='run-1'"],
    ["dearbuild_host.discussion","policy=9","policy=7"],
    ["dearbuild_host.discussion","assignment='new'","assignment='a1'"],
  ]) {
    const confirm=await prepare({...receiver,authorize:async scope=>{
      const permission=await receiver.authorize(scope);
      assert.deepEqual(permission,grant);
      run("UPDATE "+table+" SET "+change);
      return permission;
    }});
    await assert.rejects(confirm());
    empty();
    run("UPDATE "+table+" SET "+restore);
  }
  for(const field of ["environment","remoteProject","profile","admission","assignmentId","purposeDigest"] as const){
    // Produce a consistent dispatch for a changed packet, then present the
    // old grant. The native host must reject even if the wrapper passes.
    const confirm=await prepare({...receiver,async append(tx,_scope,packet){
      await receiver.append(tx,permit,packet);
    }},field);
    await assert.rejects(confirm(),/Library discussion or permission changed/);
    empty();
  }
  let inserted=false;
  await assert.rejects((await prepare({...receiver,async append(tx,scope,packet){
    await receiver.append(tx,scope,packet);
    const [row]=await tx.$queryRaw<{n:number}[]>`SELECT count(*)::int AS n FROM dearbuild_destination.result`;
    inserted=row.n===1;
    throw new Error("interrupt after native acceptance");
  }}))());
  assert.equal(inserted,true);
  empty();
  for(const key of ["reference","historyProofId","condition"] as const){
    const confirm=await prepare({...receiver,async append(tx,scope,packet){
      const changed={reference:"{}",historyProofId:randomUUID(),condition:{...packet.condition,previousRun:"new"}};
      await receiver.append(tx,scope,{...packet,[key]:changed[key]});
    }});
    await assert.rejects(confirm());
    empty();
  }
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
  const unregister=registerRoutingDestination({readers,receiver,archive});
  t.after(unregister);
  const flags={DEARBUILD_OWNER_LOOKUP_ONLY:"1",DEARBUILD_OWNER_FILING_ENABLED:"1",DEARBUILD_OWNER_HISTORY_ENABLED:"1",
    DEARBUILD_OWNER_ROUTING_READ_ENABLED:"1",DEARBUILD_ASSOCIATION_REVIEW_KEY:"a".repeat(64)};
  const original=Object.keys(flags).map(name=>[name,process.env[name]] as const);
  function restore(){for(const [name,value] of original) if(value===undefined) delete process.env[name];else process.env[name]=value;}
  t.after(restore);
  Object.assign(process.env,flags);
  process.env.DEARBUILD_OWNER_ROUTING_READ_ENABLED="0";
  await post(compare,404);
  process.env.DEARBUILD_OWNER_ROUTING_READ_ENABLED="1";
  const shown=await post(compare);
  assert.equal(shown.advice,"outcome");
  const choose={operation:"choose",input,answer:{choice:shown.choices[0].choice}};
  const offer=await post(choose);
  assert.equal(offer.purpose,"Retain my chapters");
  assert.equal(await post(choose),"changed");
  const approved={operation:"confirm",input,answer:{action:"confirm-reference",confirmation:offer.confirmation}};
  await post({...approved,answer:{...approved.answer,threadId:"other"}},400);
  const next=await post(compare);
  const extra=await post({...choose,answer:{choice:next.choices[0].choice}});
  const other={...approved,answer:{...approved.answer,confirmation:extra.confirmation}};
  const results=await Promise.all([post(approved),post(approved),post(other)]);
  restore();
  assert.deepEqual(results.sort(),["changed","held","queued"]);
  assert.equal(run("SELECT count(*) FROM dearbuild_host.native_run"),"1");
  assert.deepEqual(JSON.parse(run("SELECT reference FROM dearbuild_host.native_run")),
    {kind:"library-request-reference",...event,classificationRevision:1});
  assert.equal(run("SELECT latest FROM dearbuild_host.discussion"),run("SELECT run FROM dearbuild_destination.result"));
  assert.equal(run("SELECT consumed FROM dearbuild_host.permission"),"t");
  assert.equal(await db.buildRoutingAttempt.count(),1);
  assert.equal(await db.buildRoutingReceipt.count(),0);
  await assert.rejects(db.$executeRawUnsafe("DELETE FROM dearbuild_destination.result"),/append only/);
  await assert.rejects(db.$executeRawUnsafe("DELETE FROM dearbuild_host.native_run"),/append only/);
  const previousRun=run("SELECT latest FROM dearbuild_host.discussion");
  const nextScope={...permit,previousRun};
  // Even a new proof on the new head cannot deliver the same event twice.
  await issueReferencePermission(db,generation,nextScope,deadline);
  const another={...nextScope,eventId:randomUUID()};
  await issueReferencePermission(db,generation,another,deadline);
  assert.equal(await receiver.authorize(another),null);
  run("UPDATE dearbuild_destination.enrollment SET daily_limit=2");
  assert.equal(await receiver.authorize(nextScope),null);
  assert.ok(await receiver.authorize(another));
  // Back up an enabled destination. Exercise the same filtered restore as the
  // pilot. The host and sending authority must not follow the public records.
  const migrations=[
    "20261220050000_dearbuild_publication_admission","20261220060000_dearbuild_guidance_admission",
    "20261220070000_dearbuild_guidance_evidence","20261220080000_dearbuild_guidance_share",
    "20261220090000_dearbuild_publication_map","20261221150000_dearbuild_review_ingress",
  ];
  for (const migration of migrations) pg("psql","-X",...socket,"-d","postgres","-v","ON_ERROR_STOP=1",
    "-f","prisma/migrations/"+migration+"/migration.sql");
  run(`CREATE ROLE recovery_owner NOLOGIN;
    CREATE TABLE public._prisma_migrations(migration_name text, finished_at timestamp DEFAULT now(), rolled_back_at timestamp);
    INSERT INTO public._prisma_migrations(migration_name) VALUES
      ${[...migrations,"20261221160000_dearbuild_routing_dispatch"].map(name=>"('"+name+"')").join(",")}`);
  const dump=dir+"/database.dump";
  pg("pg_dump",...socket,"-Fc","-f",dump,"postgres");
  const toc=pg("pg_restore","--list",dump).toString();
  pg("createdb",...socket,"-O","recovery_owner","recovery");
  run("REVOKE CONNECT ON DATABASE recovery FROM PUBLIC");
  pg("psql","-X",...socket,"-d","recovery","-c","CREATE SCHEMA studio AUTHORIZATION recovery_owner");
  pg("pg_restore",...socket,"-e","--no-owner","--no-acl","--role=recovery_owner",
    "--schema=public","--schema=studio","-d","recovery",dump);
  const restoreArchive=()=>execFileSync("/bin/bash",["-c",'set -eu; source scripts/postgres/dearbuild-restore.sh; restore_dearbuild "$1" recovery recovery_owner',
    "archive",dir],{env:{NODE_ENV:"test",PATH:bin+":/usr/bin:/bin",PGHOST:dir,PGUSER:"fixture",PGPORT:"55439"}});
  writeFileSync(dir+"/database.toc",toc.replace(" TABLE DATA dearbuild_destination result "," missing "));
  assert.throws(restoreArchive,/Missing DearBuild archive data/);
  writeFileSync(dir+"/database.toc",toc);
  restoreArchive();
  const restored=(query:string)=>pg("psql","-X",...socket,"-d","recovery","-Atc",query).toString().trim();
  assert.equal(restored("SELECT count(*) FROM dearbuild_destination.deferred"),"0");
  assert.equal(restored("SELECT count(*) FROM dearbuild_destination.enrollment"),"0");
  assert.equal(restored("SELECT to_regnamespace('dearbuild_host') IS NULL"),"t");
  assert.equal(restored("SELECT has_function_privilege('receipt_reader','dearbuild_destination.read_result(text,uuid)','EXECUTE')"),"f");
  const history="SELECT to_jsonb(r) FROM dearbuild_destination.result r";
  assert.equal(restored(history),run(history));
  const {PrismaClient}=await import("@prisma/client");
  const restoredDB=new PrismaClient({datasourceUrl:"postgresql://fixture@127.0.0.1:55439/recovery?host="+encodeURIComponent(dir)});
  try {
    const {dispatchBinding,readRoutingResult}=await import("./routing-destination");
    const {attemptId}=await restoredDB.buildRoutingAttempt.findFirstOrThrow();
    const key={projectId,attemptId};
    const dispatch=await dispatchBinding(restoredDB,key);
    assert.ok(dispatch);
    const recovered=await readRoutingResult(postgresRoutingArchive(restoredDB,[publicKey]),key,dispatch);
    assert.equal(recovered?.outcome,"confirmed");
    assert.equal(recovered?.runId,run("SELECT latest FROM dearbuild_host.discussion"));
  } finally { await restoredDB.$disconnect(); }
  run("DELETE FROM dearbuild_destination.enrollment");
  await fileUnder(1,search);
  await db.$disconnect();
  pg("pg_ctl","-D",dir+"/db","-m","fast","-w","-l",dir+"/log","restart");
  assert.equal(await recoverRoutingReceipt(auth.request,eventId,postgresRoutingArchive(db,[alternate.publicKey])),"held");
  const afterRestart=postgresRoutingArchive(db,[alternate.publicKey,publicKey]);
  const {attemptId}=await db.buildRoutingAttempt.findFirstOrThrow();
  assert.ok(await db.$transaction(async tx=>{
    await tx.$executeRawUnsafe("SET LOCAL ROLE receipt_reader");
    return postgresRoutingArchive(tx,[publicKey]).lookup({projectId,attemptId});
  }));
  assert.equal(await recoverRoutingReceipt(auth.request,eventId,afterRestart),"confirmed");
  Object.assign(process.env,flags);
  assert.equal(await post({operation:"recover",eventId}),"confirmed");
  restore();
  assert.equal(await db.buildRoutingReceipt.count(),1);
  assert.equal(run("SELECT count(*) FROM dearbuild_host.native_run"),"1");
  assert.deepEqual(await db.buildReviewNote.findFirstOrThrow(),before);
  assert.deepEqual((await db.buildTalk.findFirstOrThrow()).messages,talk.messages);
  const status=await readRoutingStatus(eventId,entry);
  assert.ok(status && typeof status!=="string");
  assert.deepEqual(status.delivery,{state:"confirmed",relation:"superseded",classificationRevision:1,sequence:1});
  assert.equal(status.current?.target?.id,search.id);
  assert.equal(await db.buildJob.count(),0);
  assert.equal(network.mock.callCount(),0);
});
