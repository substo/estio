import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { defaults } from "@/lib/build/chat-task";
import { inspectionFixture } from "@/lib/build/routing-inspection.test.fixture";
import { importVideo, preserveNotes } from "@/lib/build/test-fixtures/library-routing.test.data";
import { webFixture } from "@/lib/build/serving-review-evidence.test.fixture";
import { planningOffer, routingHeader } from "@/lib/build/routing-clarification-api";
import { taskHarness } from "./owner-task.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("An unmatched request can start one separately worded Review plan", {skip:!bin,timeout:90000}, async t=>{
  await webFixture(t);
  const fixture = await inspectionFixture(t,bin!);
  const {event,entry,receipt,db,talk,request,run} = fixture;
  const sent:unknown[]=[];
  const {post,relay,poll,session,model} = await taskHarness(t,fixture,{sent});
  Object.assign(process.env,{
    DEARBUILD_OWNER_HISTORY_ENABLED:"1",DEARBUILD_OWNER_FILING_ENABLED:"1",
    DEARBUILD_OWNER_ROUTING_AUDIT_ENABLED:"1",
    DEARBUILD_OWNER_ROUTING_READ_ENABLED:"1",DEARBUILD_OWNER_ROUTING_WRITE_ENABLED:"1",
    DEARBUILD_ASSOCIATION_REVIEW_KEY:"a".repeat(64),
  });
  const {publicKey}=generateKeyPairSync("ed25519");
  const {registerRoutingDestination}=await import("@/lib/build/routing-entry");
  const {associationUrl}=await import("@/lib/auth/association-request");
  const {POST}=await import("../../api/build/review-note-association/route");
  const scope={...event,classificationRevision:1,subject:importVideo,
    authorId:entry.actor.internalUserId,recordedAt:receipt.recordedAt};
  let history="verified-unsent", complete=true, policyRevision=7, limitPerDay=10, lifetime=60000;
  const proof=(value:unknown)=>({scope,value,verified:true,expiresAtMs:Date.now()+lifetime});
  const enrollment={
    readers:{
      history:()=>proof(history),coverage:()=>proof({complete,open:[]}),
      eligibility:()=>undefined,confirmedPurpose:()=>undefined,inspection:()=>assert.fail("no inspection"),
    },
    receiver:{receiptKey:publicKey,authorize:async()=>null,compareAndAccept:async()=>assert.fail("no handoff")},
    archive:{receiptKey:()=>publicKey,lookup:async()=>null},
  };
  const input={action:"preview-review-note-routing",eventId:event.eventId,classificationRevision:1};
  async function compare(){
    const response=await POST(request({url:associationUrl,headers:{"sec-fetch-site":"same-origin",
      "x-forwarded-host":"estio.co","x-forwarded-proto":"https","x-forwarded-port":"443",
      "x-studio-tenant":null,cookie:"__session=fixture",[routingHeader]:"v1"},
      body:JSON.stringify({operation:"compare",input})}));
    assert.equal(response.status,200);
    return response.json();
  }
  async function draft(){
    const {offer,product}=planningOffer.parse(await compare());
    return {action:"send",threadId:randomUUID(),turnId:randomUUID(),previous:null,model,
      app:"estio",question:"Make the import status easier to read.",product,fromFiling:offer,
      task:{stage:"plan",planner:true,options:{execution:"adaptive",models:defaults,mode:"review",push:false}}};
  }
  run('UPDATE "BuildControl" SET paused=false');
  assert.equal(await relay(poll),null);
  const unenroll=registerRoutingDestination(enrollment);
  await db.buildTalk.delete({where:{id:talk.id}});
  assert.notEqual((await compare()).advice,"plan");
  unenroll();
  t.after(registerRoutingDestination({...enrollment,
    planning:()=>proof({mode:"review",worker:"online",policyRevision,limitPerDay})}));
  await db.buildTalk.create({data:talk});
  assert.notEqual((await compare()).advice,"plan");
  await db.buildTalk.delete({where:{id:talk.id}});
  complete=false;
  assert.notEqual((await compare()).advice,"plan");
  complete=true;
  history="possible-send";
  assert.notEqual((await compare()).advice,"plan");
  history="verified-unsent";
  lifetime=-1;
  assert.notEqual((await compare()).advice,"plan");
  lifetime=60000;
  const stale=await draft();
  for (const options of [{mode:"auto"},{push:true}]) {
    assert.equal((await post({...stale,task:{...stale.task,options:{...stale.task.options,...options}}},"v2")).status,400);
  }
  assert.equal((await post({...stale,app:"substo"},"v2")).status,400);
  policyRevision++;
  assert.equal((await post(stale,"v2")).status,409);
  policyRevision--;
  assert.equal((await post(stale,"v2")).status,409);
  const paused=await draft();
  run('UPDATE "BuildControl" SET paused=true');
  assert.equal((await post(paused,"v2")).status,409);
  assert.notEqual((await compare()).advice,"plan");
  run('UPDATE "BuildControl" SET paused=false');
  const pending=await draft();
  await db.buildTalk.create({data:talk});
  assert.equal((await post(pending,"v2")).status,409);
  await db.buildTalk.delete({where:{id:talk.id}});
  // Different wording and new browser IDs still compete for the same feature.
  const a=await draft(), b={...await draft(),question:"Summarize the import state."};
  const attempts=await Promise.all([post(a,"v2"),post(b,"v2")]);
  assert.deepEqual(attempts.map(r=>r.status).sort(),[200,409]);
  const {threadId,turnId}=attempts[0].status===200?a:b;
  assert.equal((await post({action:"cancel",threadId,turnId},"v2")).status,200);
  assert.equal(await relay(poll),null);
  limitPerDay=1;
  assert.notEqual((await compare()).advice,"plan");
  limitPerDay=10;
  const other=await draft();
  const {page}=await session(390);
  page.setDefaultTimeout(7500);
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  const prompt=page.getByRole("textbox",{name:"Question",exact:true});
  await prompt.fill("My unsent unrelated draft");
  await button("Saved comments").click();
  await page.getByRole("button",{name:/^Library page/}).press("Enter");
  await button("Check delivery").click();
  await button("Preview routing").click();
  await button("Routing feedback").press("Enter");
  await page.getByRole("combobox",{name:"Your assessment"}).selectOption("missed");
  await button("Save feedback").press("Enter");
  await page.getByText("Feedback saved.",{exact:true}).waitFor();
  const report=await db.buildRoutingAudit.findFirstOrThrow();
  assert.equal(report.assessment,"missed");
  assert.equal(report.serverAdvice,"plan");
  assert.equal(report.reportedAdvice,"plan");
  assert.ok(report.previewedAt);
  const {recentRoutingPreview}=await import("@/lib/build/routing-audit-observation");
  assert.equal(recentRoutingPreview(entry,input)?.serverAdvice,"plan");
  assert.equal(recentRoutingPreview({...entry,sessionId:"another-session"},input),undefined);
  assert.equal(recentRoutingPreview({...entry,actor:{...entry.actor,internalUserId:"other"}},input),undefined);
  assert.equal(recentRoutingPreview(entry,{...input,classificationRevision:2}),undefined);
  assert.equal(recentRoutingPreview(entry,{...input,eventId:randomUUID()}),undefined);
  const clock=t.mock.method(Date,"now",()=>report.previewedAt!.getTime()+300_000);
  try { assert.equal(recentRoutingPreview(entry,input),undefined); }
  finally { clock.mock.restore(); }
  assert.equal(sent.length,0);
  assert.equal(await db.buildRoutingAttempt.count(),0);
  await button("Draft a review plan").press("Enter");
  const field=page.getByRole("textbox",{name:"New planning request"});
  assert.equal(await field.inputValue(),"");
  assert.equal(await db.buildChatTurn.count({where:{status:"queued"}}),0);
  const goal="Explain what changes during a video import.";
  await field.fill(goal);
  lifetime=-1;
  await button("Create plan").click();
  await button("Recheck routing").press("Enter");
  await page.getByText(/Routing is unavailable or the filing changed/).waitFor();
  assert.ok(await button("Create plan").isDisabled());
  lifetime=60000;
  await button("Recheck routing").click();
  await button("Recheck routing").waitFor({state:"hidden"});
  assert.equal(await field.inputValue(),goal);
  assert.equal(await db.buildChatTurn.count({where:{status:"queued"}}),0);
  await button("Create plan").click();
  await prompt.waitFor();
  assert.equal(await prompt.inputValue(),"My unsent unrelated draft");
  assert.equal(sent.length,1);
  assert.equal((await post(sent[0],"v2")).status,409);
  assert.equal((await post(other,"v2")).status,409);
  assert.notEqual((await compare()).advice,"plan");
  const turn=await db.buildChatTurn.findFirstOrThrow({where:{status:"queued"}});
  assert.equal(await db.buildChatTurn.count({where:{status:"queued"}}),1);
  assert.equal(turn.productId,importVideo.id);
  assert.equal(turn.question,goal);
  const ticket=await relay(poll);
  const released=await relay({action:"release",id:ticket.id,claim:ticket.claim,thread:"new-plan"});
  assert.ok(released.prompt.includes(goal));
  const {fromFiling,...submitted}=sent[0] as typeof other;
  assert.equal(submitted.task.options.mode,"review");
  assert.equal(submitted.task.options.push,false);
  for (const secret of [preserveNotes.comment,preserveNotes.goal,event.eventId,fromFiling])
    assert.ok(!JSON.stringify([turn,released,submitted]).includes(secret));
  assert.equal(await db.buildRoutingAttempt.count(),0);
  assert.equal(await db.buildJob.count(),0);
  assert.equal(await db.buildReviewNote.count(),1);
});
