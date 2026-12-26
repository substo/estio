import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { libraryFixture } from "./library-check.test.fixture";
import { defaults, reportText, routeIds, type Report } from "./chat-task";
import { libraryReadHeader, readWithLibraryCheck } from "./library-owner-check-api";
import { ownerOverview } from "./product-overview-api";
import { ownerBriefingPreview } from "./briefing-preview-api";
import { differences } from "./library-check-api";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Ask AI checks an independently signed Library observation against the approved pair", {skip:!bin}, async t=>{
  const {db,sql,web,write,release,previous,item,now,file,raw,owner,operator,key,mapping,sample,proof,model,POST}=await libraryFixture(t,bin!,true);
  const {checkBundle}=await import("./library-check");
  const valid=checkBundle(raw,key(owner),key(operator),"estio",release,now);
  assert.ok(valid);
  assert.deepEqual(differences(valid.result),["source"]);
  assert.deepEqual(valid.result.observed,{source:"reuse",notes:"retained",retry:"unchanged"});
  for (const bad of [raw+" ",raw.replace('"retained"','"changed"'),raw.replace('"activeSources":1','"activeSources":2')])
    assert.equal(checkBundle(bad,key(owner),key(operator),"estio",release,now),undefined);
  assert.equal(checkBundle(raw,key(owner),key(owner),"estio",release,now),undefined);
  assert.equal(checkBundle(raw,key(owner),key(operator),"substo",release,now),undefined);
  assert.equal(checkBundle(raw,key(owner),key(operator),"estio",previous,now),undefined);
  assert.equal(checkBundle(raw,key(owner),key(operator),"estio",release,now+86400001),undefined);

  const {chatPolicy,ownerChat,relayChat}=await import("./owner-chat-store");
  const config=chatPolicy()!;
  const {withOwnerLookup}=await import("./project-access");
  const headers={host:"estio.co",origin:"https://estio.co","sec-fetch-site":"same-origin"};
  t.mock.method(require("next/headers"),"headers",async()=>new Headers(headers));
  const ask=(input:Parameters<typeof ownerChat>[0])=>withOwnerLookup(
    new Request("https://estio.co/api/build/owner-chat",{method:"POST",headers}),"POST",
    (actor,check)=>ownerChat(input,actor,check,config));
  const poll:Parameters<typeof relayChat>[0]={action:"poll",planner:true,models:[model],routes:routeIds,taskProtocol:2};
  assert.equal(await relayChat(poll,config),null);
  const threadId=randomUUID(), turnId=randomUUID();
  const input={action:"send",previous:null,threadId,turnId,app:"estio",question:"Import the same URL twice",
    model,product:{id:item.id,revision:1},task:{stage:"plan",planner:true,
      options:{mode:"auto",execution:"adaptive",push:true,models:{...defaults,plan:"sol-medium"}}}} as const;
  const observation=await (await import("./library-check")).currentLibraryCheck("estio",item.id);
  assert.ok(observation,"The probe must match the web slot");
  const selected={...input.product,app:"estio"};
  const overview={action:"overview",target:selected};
  const preview={action:"preview",selection:selected,app:"estio",question:input.question};
  const memory=async (body:object,version="v1")=>{
    const response=await POST(new Request("https://estio.co/api/build/product-memory",{
      method:"POST",headers:{...headers,"content-type":"application/json",...(version ? {[libraryReadHeader]:version} : {})},
      body:JSON.stringify(body),
    }));
    assert.equal(response.status,200);
    assert.equal(response.headers.get("cache-control"),"private, no-store");
    return response.json();
  };
  const {GET}=await import("../../app/api/build/owner-panels/route");
  const home=async (app="",version="v1")=>{
    const response=await GET(new Request("https://estio.co/api/build/owner-panels?view=home"+(app?"&app="+app:""),{
      headers:{...headers,...(version ? {[libraryReadHeader]:version} : {})},
    }));
    assert.equal(response.status,200);
    assert.equal(response.headers.get("cache-control"),"private, no-store");
    return response.json();
  };
  const hints=[{feature:item.id,revision:1,edition:"estio",checkedAt:sample.checkedAt}];
  const baseline=await home("","");
  assert.equal(baseline.libraryDifferences,undefined);
  assert.deepEqual(await home("","v2"),baseline);
  assert.deepEqual(await home(),{...baseline,libraryDifferences:hints});
  assert.deepEqual((await home("estio")).libraryDifferences,hints);
  assert.equal((await home("substo")).libraryDifferences,undefined);
  const agrees={...sample,activeSources:2,returnedOriginal:false};
  await fs.writeFile(file,JSON.stringify({mapping,ownerSignature:proof(mapping,owner),sample:agrees,testSignature:proof(agrees,operator)}));
  assert.deepEqual(await home(),baseline);
  await fs.writeFile(file,raw);
  const old=ownerOverview.parse(await memory(overview,""));
  assert.equal(old.status,"found");
  // Use the same build and commit with a new publication time. Even a
  // valid signature cannot move an earlier measurement into this release.
  const later={...release,at:sample.checkedAt.replace("Z","001+00:00")};
  await web.publish(later,previous);
  const early={...sample,release:later};
  await fs.writeFile(file,JSON.stringify({mapping,ownerSignature:proof(mapping,owner),sample:early,testSignature:proof(early,operator)}));
  assert.deepEqual(await home(),baseline);
  assert.deepEqual(await memory(overview),old);
  assert.deepEqual(await memory(preview),await memory(preview,""));
  assert.equal(await (await import("./library-check")).currentLibraryCheck("estio",item.id),undefined);
  await web.publish(release,previous);
  await fs.writeFile(file,raw);
  assert.deepEqual(await memory(overview,"v2"),old);
  const envelope=await memory(overview);
  const evidence=readWithLibraryCheck(ownerOverview,envelope);
  assert.deepEqual(evidence.guidance,old);
  assert.deepEqual(evidence.check,valid.result);
  assert.doesNotMatch(JSON.stringify(envelope),/Private project feedback|textDigest|Signature|fingerprint|buildId|private-admin/);
  const seen=readWithLibraryCheck(ownerBriefingPreview,await memory(preview));
  assert.deepEqual(seen.check,valid.result);
  assert.deepEqual(seen.guidance,await memory(preview,""));
  for (const sample of [
    {...envelope.sample,revision:2},{...envelope.sample,feature:"wrong"},
    ...[{edition:"substo",scope:"substo"},{feedback:{recordId:"other",revision:1}},
      {decision:{recordId:"rule",revision:3}},{scope:"both"},{unexpected:true}]
      .map(change=>({...envelope.sample,check:{...valid.result,...change}})),
  ]) assert.throws(()=>readWithLibraryCheck(ownerOverview,{guidance:old,sample}));
  assert.equal(readWithLibraryCheck(ownerOverview,await memory({...overview,target:{...selected,app:"substo"}})).check,undefined);
  await fs.writeFile(file,raw.replace('"activeSources":1','"activeSources":2'));
  assert.deepEqual(await home(),baseline);
  assert.deepEqual(await memory(overview),old);
  await fs.writeFile(file,raw);
  const changed={...mapping,textDigest:"0".repeat(64)};
  await fs.writeFile(file,JSON.stringify({mapping:changed,ownerSignature:proof(changed,owner),sample,testSignature:proof(sample,operator)}));
  assert.deepEqual(await memory(overview),old);
  await fs.writeFile(file,raw);
  assert.equal(await db.buildChatTurn.count(),0);
  assert.equal(await db.buildJob.count(),0);
  const plan=(await ask(input)).thread!.turns[0].workflow!;
  assert.equal(plan.guidance?.difference,true,JSON.stringify(plan.guidance));
  assert.equal(plan.options.mode,"review");
  assert.equal(plan.options.push,false);
  assert.equal((await ask(input)).thread!.turns.length,1);
  const queuedRead=await ask({action:"read",threadId});
  assert.equal(queuedRead.changes,undefined);
  assert.ok((await ask({action:"list"})).changes);
  const ticket=await relayChat(poll,config);
  assert.ok(ticket && "claim" in ticket && "id" in ticket);
  const claim={thread:"thread",claim:ticket.claim,id:ticket.id};
  await fs.writeFile(web.artifact("dearbuild-import-check.json"),JSON.stringify({
    head:release.revision,buildId:release.buildId,fingerprint:release.fingerprint,test:"repeat-video-v1",
  }));
  assert.equal(await (await import("./release-evidence")).isolatedImportCommit(),release.revision.slice(0,12));
  const released=await relayChat({...claim,action:"release"},config);
  assert.ok(released && "prompt" in released && released.prompt);
  assert.match(released.prompt,/"differences":\["source"\]/);
  assert.doesNotMatch(released.prompt,/Isolated import check/);
  assert.doesNotMatch(released.prompt,/Private project feedback|textDigest|Signature|fingerprint|Fixture0001|user_local|My notes for east|d34db001/);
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
  // A hint without a selection can surface the approved rule, the signed
  // difference and related task counts without linking the new conversation.
  const hinted = {...plain,threadId:randomUUID(),turnId:randomUUID(),product:null,
    question:"What should happen if I add the same video URL twice?"};
  // A separate read-only T3 client should see the same rule, signed test
  // and open plan, without submitting a duplicate task or copying its title.
  sql("-f","prisma/migrations/20261226100000_dearbuild_context/migration.sql");
  const {manageContext,projectContext}=await import("./context-store");
  const grant=(command:Parameters<typeof manageContext>[0])=>withOwnerLookup(
    new Request("https://estio.co/api/build/owner-chat",{method:"POST",headers}),"POST",
    (actor,check)=>manageContext(command,actor,check));
  const credential="dbctx_"+randomBytes(32).toString("hex");
  const enabled=await grant({kind:"enable",revision:(await grant({kind:"status"})).revision,
    digest:createHash("sha256").update(credential).digest("hex")});
  const lookup=(app:"estio"|"substo")=>projectContext(credential,{app,topic:hinted.question});
  const external=await lookup("estio");
  assert.match(external,/Use a separate source/);
  assert.doesNotMatch(external,/Isolated import check|No verified repeat-import result/);
  assert.match(external,/"differences":\["source"\]/);
  assert.match(external,/Other Ask AI tasks .*"plan":1/);
  assert.doesNotMatch(external,/Private project feedback|textDigest|Signature|fingerprint|Fixture0001|user_local|My notes for east|d34db001/);
  assert.ok(!external.includes(threadId) && !external.includes(credential));
  assert.doesNotMatch(await lookup("substo"),/Use a separate source|"differences"|Other Ask AI tasks/);
  await web.publish(previous,release);
  const rolledBack=await lookup("estio");
  assert.doesNotMatch(rolledBack,/"differences"|"sampled"/);
  assert.match(rolledBack,/Use a separate source/);
  assert.match(rolledBack,/No verified repeat-import result/);
  await ask({...hinted,threadId:randomUUID(),turnId:randomUUID()});
  const missingTurn=await relayChat(poll,config);
  assert.ok(missingTurn && "claim" in missingTurn && "id" in missingTurn);
  const missingTicket={claim:missingTurn.claim,id:missingTurn.id,thread:"missing"};
  const missingPrompt=await relayChat({...missingTicket,action:"release"},config);
  assert.ok(missingPrompt && "prompt" in missingPrompt && missingPrompt.prompt);
  assert.match(missingPrompt.prompt,/No verified repeat-import result/);
  assert.doesNotMatch(missingPrompt.prompt,/Isolated import check|"differences"|"sampled"/);
  await relayChat({...missingTicket,action:"finish",run:"missing-run",answer:"No result."},config);
  await web.publish(release,previous);
  await grant({kind:"revoke",revision:enabled.revision});
  await assert.rejects(lookup("estio"));
  assert.equal(await relayChat(poll,config),null);
  await ask(hinted);
  const hintedTurn=await relayChat(poll,config);
  assert.ok(hintedTurn && "claim" in hintedTurn && "id" in hintedTurn);
  const hintedTicket={claim:hintedTurn.claim,id:hintedTurn.id,thread:"advisory"};
  const hintedRelease=await relayChat({...hintedTicket,action:"release"},config);
  assert.ok(hintedRelease && "prompt" in hintedRelease);
  assert.match(hintedRelease.prompt,/"match":"advisory"/);
  assert.match(hintedRelease.prompt,/Other Ask AI tasks .*"plan":1/);
  assert.match(hintedRelease.prompt,/"differences":\["source"\]/);
  assert.match(hintedRelease.prompt,/Use a separate source/);
  assert.doesNotMatch(hintedRelease.prompt,/Private project feedback|dearbuild-read-v1|textDigest|fingerprint/);
  assert.ok(!hintedRelease.prompt.includes(threadId));
  assert.equal((await db.buildChatTurn.findUniqueOrThrow({where:{id:hinted.turnId}})).productId,null);
  await relayChat({...hintedTicket,action:"finish",run:"advisory-run",answer:"Check the separate source rule."},config);
  await ask(plain);
  const queued=await relayChat(poll,config);
  assert.ok(queued && "claim" in queued && "id" in queued);
  const ticket2={claim:queued.claim,id:queued.id};
  await db.buildJob.create({data:{
    projectId:"estio-pilot", key:"other-task", spec:{nodeIds:["unrelated"],title:"Other task",outcome:"Unrelated work",acceptance:["Check unrelated work"]},
  }});
  assert.equal((await ask(read)).thread!.turns[0].workflow?.guidanceChanged, undefined);
  const competing = await db.buildJob.create({data:{
    projectId:"estio-pilot", key:"new-import-task", spec:{nodeIds:[item.id],title:"Private competing work",outcome:"Duplicate import",acceptance:["Check imports"]},
  }});
  assert.equal((await ask(read)).thread!.turns[0].workflow?.guidanceChanged,true);
  await assert.rejects(relayChat({...ticket2,thread:"ordinary",action:"release"},config),
    (await import("./owner-chat-store")).ChatConflict);
  await relayChat({...ticket2,action:"stop"},config);
  await db.buildJob.update({where:{id:competing.id},data:{state:"revoked"}});
  assert.equal((await ask(read)).thread!.turns[0].workflow?.guidanceChanged,undefined);
  await ask({...plain,threadId:randomUUID(),turnId:randomUUID()});
  const another=await relayChat(poll,config);
  assert.ok(another && "claim" in another && "id" in another);
  const ticket3={claim:another.claim,id:another.id};
  await fs.unlink(file);
  assert.equal(readWithLibraryCheck(ownerOverview,await memory(overview)).check,undefined);
  await assert.rejects(relayChat({...ticket3,thread:"ordinary",action:"release"},config),
    (await import("./owner-chat-store")).ChatConflict);
  await relayChat({...ticket3,action:"stop"},config);
  assert.equal((await ask({action:"read",threadId:plain.threadId})).thread!.turns[0].status,"blocked");
  await ask({...hinted,threadId:randomUUID(),turnId:randomUUID()});
  const fresh=await relayChat(poll,config);
  assert.ok(fresh && "claim" in fresh && "id" in fresh);
  const prompt=await relayChat({action:"release",claim:fresh.claim,id:fresh.id,thread:"updated"},config);
  assert.ok(prompt && "prompt" in prompt);
  assert.doesNotMatch(prompt.prompt!,/dearbuild-read-v1|library-video-import/);
  assert.match(prompt.prompt!,/Use a separate source/);
  assert.match(prompt.prompt!,/"match":"advisory"/);
  assert.match(prompt.prompt!,/Isolated import check.*not a live measurement/);
  assert.equal((await ask(read)).thread!.turns[0].workflow?.guidanceChanged,true);
  assert.equal(await db.buildMemoryEvent.count(),3);

  // The same subject revision and feedback can have a new accepted rule.
  // Never reuse the previous measurement for a replacement decision.
  await fs.writeFile(file,raw,{mode:0o600});
  assert.ok(readWithLibraryCheck(ownerOverview,await memory(overview)).check);
  const updated="Reuse the existing source and keep the notes.";
  process.env.DEARBUILD_OWNER_LOOKUP_ONLY="0";
  process.env.DEARBUILD_OWNER_MEMORY_ENABLED="1";
  await write({action:"edit",eventId:"replace-draft",recordId:"rule",expectedRevision:2,
    feedbackRecordId:"feedback",feedbackRevision:1,text:updated,reason:"Keep the original."});
  await write({action:"supersede",eventId:"replace",recordId:"rule",expectedRevision:3,activeRevision:2,
    draftEventId:"replace-draft",reason:"Keep a single record."});
  process.env.DEARBUILD_OWNER_MEMORY_ENABLED="0";
  process.env.DEARBUILD_OWNER_LOOKUP_ONLY="1";
  const replaced=readWithLibraryCheck(ownerOverview,await memory(overview));
  assert.equal(replaced.guidance.subject.revision,1);
  assert.equal(replaced.guidance.scopes[0].accepted[0].text,updated);
  assert.equal(replaced.check,undefined);
  assert.equal((await home()).libraryDifferences,undefined);
  assert.equal(readWithLibraryCheck(ownerBriefingPreview,await memory(preview)).check,undefined);
  assert.deepEqual((await ask(read)).thread!.turns[0].guidance?.check,valid.result);
});
