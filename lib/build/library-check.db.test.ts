import test from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import { promises as fs } from "node:fs";
import { buildTestAdmin, buildTestDatabase } from "./test-postgres";
import { webFixture } from "./serving-review-evidence.test.fixture";
import { pilotCatalog, pilotNodeSpec } from "./pilot/setup-catalog";
import { defaults, reportText, routeIds, type Report } from "./chat-task";
import { differences } from "./library-check-api";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Ask AI checks an independently signed Library observation against the approved pair", {skip:!bin}, async t=>{
  const fixture = await buildTestDatabase(t,bin!);
  const {db,sql,dir} = fixture;
  const {admin} = await buildTestAdmin(t,fixture);
  const web = await webFixture(t);
  const now=Date.now();
  const release = {revision:"a".repeat(40),buildId:"sample_1",fingerprint:"1".repeat(64),slot:"green",
    at:new Date(now-30000).toISOString().replace(/\.\d+Z$/,"+00:00")} as const;
  const previous = {...release,revision:"b".repeat(40),slot:"blue",at:"2026-01-01T12:00:00+00:00"} as const;
  await web.publish(release,previous);
  sql("-f","prisma/migrations/20261220120000_dearbuild_owner_chat/migration.sql");
  sql("-f","prisma/migrations/20261220130000_dearbuild_chat_tasks/migration.sql");
  sql("-f","prisma/migrations/20261221170000_dearbuild_chat_input/migration.sql");
  sql("-c",`INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','owner','OWNER')`);
  const item=pilotCatalog.features.find(f=>f.name==="Import video")!;
  const spec = pilotNodeSpec(item,"owner",new Date().toISOString());
  await db.buildNode.create({data:{id:item.id,projectId:admin.project.projectId,revision:1,spec:JSON.parse(JSON.stringify(spec))}});
  process.env.DEARBUILD_OWNER_MEMORY_ENABLED="1";
  const { POST }=await import("../../app/api/build/product-memory/route");
  const target={subjectId:item.id,app:"estio",kind:"feature",nodeRevision:1};
  const text="Use a separate source for each new request.";
  async function write(command:object) {
    const response=await POST(new Request("https://estio.co/api/build/product-memory",{
      method:"POST",headers:{host:"estio.co",origin:"https://estio.co","content-type":"application/json"},
      body:JSON.stringify({action:"write",target,command})
    }));
    assert.equal(response.status,200,await response.text());
  }
  await write({action:"feedback",recordId:"feedback",eventId:"capture",submissionId:"entry",
    expectedRevision:0,text:"Private project feedback",reason:"Original"});
  await write({action:"draft",recordId:"rule",eventId:"draft",expectedRevision:0,
    feedbackRecordId:"feedback",feedbackRevision:1,kind:"decision",text,reason:"Draft"});
  await write({action:"accept",eventId:"accept",recordId:"rule",expectedRevision:1,activeRevision:null,
    draftEventId:"draft",reason:"Separate research records."});
  const owner=generateKeyPairSync("ed25519"),operator=generateKeyPairSync("ed25519");
  const key=(pair:typeof owner)=>pair.publicKey.export({format:"der",type:"spki"}).toString("base64url");
  const scope={project:"estio-pilot",feature:item.id,revision:1,edition:"estio",scenario:"library-video-import"};
  const mapping={...scope,kind:"owner-criteria-v1",decision:{recordId:"rule",revision:2},feedback:{recordId:"feedback",revision:1},
    scope:"estio",textDigest:createHash("sha256").update(text).digest("hex"),
    criteria:{source:"separate",notes:"retained",retry:"unspecified"}};
  const sample={...scope,kind:"serving-test-v1",release,checkedAt:new Date(now).toISOString(),test:"c".repeat(40),
    activeSources:1,returnedOriginal:true,notesRetained:true,retryReturnedSame:true,retryRowsUnchanged:true};
  const proof=(input:object,pair:typeof owner)=>sign(null,Buffer.from(JSON.stringify(input)),pair.privateKey).toString("base64url");
  const raw=JSON.stringify({mapping,ownerSignature:proof(mapping,owner),sample,testSignature:proof(sample,operator)});
  const file=dir+"/observation.json";
  await fs.writeFile(file,raw,{mode:0o600});
  const open=fs.open;
  t.mock.method(fs,"open",(path:string,...args:Parameters<typeof fs.open> extends [unknown,...infer A]?A:never)=>
    open(path==="/home/martin/.deploy-state/dearbuild-checks/estio.json"?file:path,...args));
  const {checkBundle}=await import("./library-check");
  const valid=checkBundle(raw,key(owner),key(operator),"estio",release,now);
  assert.ok(valid);
  assert.deepEqual(differences(valid.result),["source"]);
  for (const bad of [raw+" ",raw.replace('"retained"','"changed"'),raw.replace('"activeSources":1','"activeSources":2')])
    assert.equal(checkBundle(bad,key(owner),key(operator),"estio",release,now),undefined);
  assert.equal(checkBundle(raw,key(owner),key(owner),"estio",release,now),undefined);
  assert.equal(checkBundle(raw,key(owner),key(operator),"substo",release,now),undefined);
  assert.equal(checkBundle(raw,key(owner),key(operator),"estio",previous,now),undefined);
  assert.equal(checkBundle(raw,key(owner),key(operator),"estio",release,now+86400001),undefined);

  const model="gpt-6.2-sol";
  Object.assign(process.env,{DEARBUILD_OWNER_MEMORY_ENABLED:"0",DEARBUILD_OWNER_LOOKUP_ONLY:"1",
    DEARBUILD_OWNER_CHAT_ENABLED:"1",DEARBUILD_CHAT_TASKS_ENABLED:"1",DEARBUILD_CHAT_MODELS:model,
    DEARBUILD_CHAT_RELAY_SECRET:randomBytes(32).toString("hex"),DEARBUILD_LIBRARY_CHECKS_ENABLED:"1",
    DEARBUILD_CRITERIA_PUBLIC_KEY:key(owner),DEARBUILD_TEST_PUBLIC_KEY:key(operator)});
  const {chatPolicy,ownerChat,relayChat}=await import("./owner-chat-store");
  const config=chatPolicy()!;
  const {withOwnerLookup}=await import("./project-access");
  const headers={host:"estio.co",origin:"https://estio.co"};
  t.mock.method(require("next/headers"),"headers",async()=>new Headers(headers));
  const ask=(input:Parameters<typeof ownerChat>[0])=>withOwnerLookup(
    new Request("https://estio.co/api/build/owner-chat",{method:"POST",headers}),"POST",
    (actor,check)=>ownerChat(input,actor,check,config));
  const poll:Parameters<typeof relayChat>[0]={action:"poll",planner:true,models:[model],routes:routeIds,taskProtocol:2};
  assert.equal(await relayChat(poll,config),null);
  const threadId=randomUUID(), turnId=randomUUID();
  const input={action:"send",previous:null,threadId,turnId,app:"estio",question:"Import the same URL twice",
    model,product:{id:item.id,revision:1},task:{stage:"plan",planner:true,
      options:{mode:"auto",execution:"adaptive",push:true,models:defaults}}} as const;
  const observation=await (await import("./library-check")).currentLibraryCheck("estio",item.id);
  assert.ok(observation,"The probe must match the web slot");
  const plan=(await ask(input)).thread!.turns[0].workflow!;
  assert.equal(plan.guidance?.difference,true,JSON.stringify(plan.guidance));
  assert.equal(plan.options.mode,"review");
  assert.equal(plan.options.push,false);
  assert.equal((await ask(input)).thread!.turns.length,1);
  const queuedRead=await ask({action:"read",threadId});
  assert.equal(queuedRead.changes,undefined);
  assert.ok((await ask({action:"list"})).changes);
  const ticket=await relayChat(poll,config);
  assert.ok(ticket && "claim" in ticket);
  const claim={thread:"thread",claim:ticket.claim,id:ticket.id};
  const released=await relayChat({...claim,action:"release"},config);
  assert.ok(released && "prompt" in released && released.prompt);
  assert.match(released.prompt,/"differences":\["source"\]/);
  assert.doesNotMatch(released.prompt,/Private project feedback|textDigest|Signature|fingerprint/);
  const result:Report={ok:true,what:"Duplicate",why:"Intent",how:"Check",checks:"Pending",
    steps:[{title:"Check duplicates",difficulty:"easy"}],modelPlan:{steps:[{route:"sol-low",reason:"One change",delegate:false}],
      verify:{route:"sol-medium",reason:"Check retry"}}};
  await relayChat({...claim,action:"finish",run:"run",completion:{head:release.revision,result},answer:reportText(result)},config);
  assert.equal(await relayChat(poll,config),null);
  const read={action:"read",threadId} as const;
  const settled=await ask(read);
  assert.ok(settled.changes);
  const saved=settled.thread!.turns[0];
  assert.deepEqual(saved.guidance?.check,valid.result);
  const plain={action:"send",previous:null,threadId:randomUUID(),turnId:randomUUID(),app:input.app,
    question:input.question,model,product:input.product} as const;
  await ask(plain);
  const queued=await relayChat(poll,config);
  assert.ok(queued && "claim" in queued);
  const ticket2={claim:queued.claim,id:queued.id};
  await db.buildJob.create({data:{
    projectId:"estio-pilot", key:"other-task", spec:{nodeIds:["unrelated"],title:"Other task"},
  }});
  assert.equal((await ask(read)).thread!.turns[0].workflow?.guidanceChanged, undefined);
  const competing = await db.buildJob.create({data:{
    projectId:"estio-pilot", key:"new-import-task", spec:{nodeIds:[item.id],title:"Private competing work"},
  }});
  assert.equal((await ask(read)).thread!.turns[0].workflow?.guidanceChanged,true);
  await assert.rejects(relayChat({...ticket2,thread:"ordinary",action:"release"},config),
    (await import("./owner-chat-store")).ChatConflict);
  await relayChat({...ticket2,action:"stop"},config);
  await db.buildJob.update({where:{id:competing.id},data:{state:"revoked"}});
  assert.equal((await ask(read)).thread!.turns[0].workflow?.guidanceChanged,undefined);
  await ask({...plain,threadId:randomUUID(),turnId:randomUUID()});
  const another=await relayChat(poll,config);
  assert.ok(another && "claim" in another);
  const ticket3={claim:another.claim,id:another.id};
  await fs.unlink(file);
  await assert.rejects(relayChat({...ticket3,thread:"ordinary",action:"release"},config),
    (await import("./owner-chat-store")).ChatConflict);
  await relayChat({...ticket3,action:"stop"},config);
  assert.equal((await ask({action:"read",threadId:plain.threadId})).thread!.turns[0].status,"blocked");
  await ask({...plain,threadId:randomUUID(),turnId:randomUUID()});
  const fresh=await relayChat(poll,config);
  assert.ok(fresh && "claim" in fresh);
  const prompt=await relayChat({action:"release",claim:fresh.claim,id:fresh.id,thread:"updated"},config);
  assert.ok(prompt && "prompt" in prompt);
  assert.doesNotMatch(prompt.prompt!,/dearbuild-read-v1|library-video-import/);
  assert.match(prompt.prompt!,/Use a separate source/);
  assert.equal((await ask(read)).thread!.turns[0].workflow?.guidanceChanged,true);
  assert.equal(await db.buildMemoryEvent.count(),3);
});
