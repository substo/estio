import test from "node:test";
import {writeFile} from "node:fs/promises";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { defaults, reportText, type Workflow } from "@/lib/build/chat-task";
import { inspectionFixture } from "@/lib/build/routing-inspection.test.fixture";
import { importVideo, preserveNotes } from "@/lib/build/test-fixtures/library-routing.test.data";
import { webFixture } from "@/lib/build/serving-review-evidence.test.fixture";
import { planningOffer, routingHeader } from "@/lib/build/routing-clarification-api";
import { taskHarness } from "./owner-task.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("An unmatched request can start one separately worded Review plan", {skip:!bin,timeout:90000}, async t=>{
  const web=await webFixture(t);
  const fixture = await inspectionFixture(t,bin!);
  const {event,entry,receipt,db,talk,request,run} = fixture;
  const sent:unknown[]=[];
  const {post,relay,poll,session,plannerModel:model} = await taskHarness(t,fixture,{sent});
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
  async function compare(operation = "compare", classificationRevision = 1){
    const response=await POST(request({url:associationUrl,headers:{"sec-fetch-site":"same-origin",
      "x-forwarded-host":"estio.co","x-forwarded-proto":"https","x-forwarded-port":"443",
      "x-studio-tenant":null,cookie:"__session=fixture",[routingHeader]:"v1"},
      body:JSON.stringify({operation,input:{...input,classificationRevision}})}));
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
  // An unavailable link store must roll back the plan and leave no relay work.
  const interrupted=await draft();
  run('ALTER TABLE "BuildReviewPlanLink" ADD CONSTRAINT unavailable CHECK (false)');
  try { assert.equal((await post(interrupted,"v3")).status,503); }
  finally { run('ALTER TABLE "BuildReviewPlanLink" DROP CONSTRAINT unavailable'); }
  assert.equal(await db.buildChatTurn.count({where:{id:interrupted.turnId}}),0);
  assert.equal(await relay(poll),null);
  // Different wording and new browser IDs still compete for the same feature.
  const a=await draft(), b={...await draft(),question:"Summarize the import state."};
  assert.equal(await compare("find-plan"),null);
  const attempts=await Promise.all([post(a,"v2"),post(b,"v2")]);
  assert.deepEqual(attempts.map(r=>r.status).sort(),[200,409]);
  const {threadId,turnId}=attempts[0].status===200?a:b;
  assert.equal(await db.buildReviewPlanLink.count(),1);
  assert.deepEqual(await compare("find-plan"),{kind:"filing-plan",threadId,turnId,product:a.product,classificationRevision:1});
  process.env.DEARBUILD_CHAT_TASKS_ENABLED="0";
  try { assert.equal(await compare("find-plan"),null); }
  finally { process.env.DEARBUILD_CHAT_TASKS_ENABLED="1"; }
  assert.equal((await post({action:"cancel",threadId,turnId},"v2")).status,200);
  assert.equal(await relay(poll),null);
  const replay=await draft();
  assert.equal((await post({...replay,threadId,turnId,question:attempts[0].status===200?a.question:b.question},"v3")).status,409);
  assert.equal(await db.buildReviewPlanLink.count(),1);
  limitPerDay=1;
  assert.notEqual((await compare()).advice,"plan");
  limitPerDay=10;
  await t.test("Only a confirmed stop clears the filing hold",async()=>{
    const plan=await draft();
    assert.equal((await post(plan,"v3")).status,200);
    const {id,claim}=await relay(poll);
    assert.equal(id,plan.turnId);
    const active={thread:"private-stopped-plan",run:"private-stopped-run"};
    await relay({action:"release",id,claim,thread:active.thread});
    const heartbeat={action:"heartbeat",id,claim,active};
    await relay(heartbeat);
    assert.equal((await post({action:"interrupt",threadId:plan.threadId,turnId:id},"v3")).status,200);
    assert.notEqual((await compare()).advice,"plan");
    assert.deepEqual((await relay(heartbeat)).interrupt,{...active,id});
    assert.notEqual((await compare()).advice,"plan");
    await relay({action:"stop",id,claim,interrupted:{...active,run:"wrong-run"}},409);
    assert.notEqual((await compare()).advice,"plan");
    await relay({action:"stop",id,claim,interrupted:active});
    assert.equal((await compare()).advice,"plan","the owner stopped this exact run");
    assert.equal(await relay(poll),null);
  });
  await t.test("A claim that spans expiry still blocks a different request for this feature",async()=>{
    const first=await draft();
    assert.equal((await post(first,"v3")).status,200);
    assert.notEqual((await compare()).advice,"plan");
    run(`UPDATE "BuildChatTurn" SET created=clock_timestamp()-interval '121 seconds' WHERE id='${first.turnId}'`);
    const next={...await draft(),question:"Check import progress again."};
    const response=await fixture.blocked(async tx=>{
      await tx.$executeRaw`UPDATE "BuildChatTurn" SET status='sending',claim=gen_random_uuid()
        WHERE id=${first.turnId}::uuid`;
    },()=>post(next,"v3"),async()=>{});
    assert.equal(response.status,409);
    assert.equal(await db.buildChatTurn.count({where:{id:next.turnId}}),0);
    const claimed=await db.buildChatTurn.findUniqueOrThrow({where:{id:first.turnId}});
    await relay({action:"stop",id:claimed.id,claim:claimed.claim});
    const expired=await draft();
    assert.equal((await post(expired,"v3")).status,200);
    run(`UPDATE "BuildChatTurn" SET created=clock_timestamp()-interval '121 seconds' WHERE id='${expired.turnId}'`);
    const replacement=await draft();
    assert.equal((await post(replacement,"v3")).status,200);
    assert.equal((await post({action:"cancel",threadId:replacement.threadId,turnId:replacement.turnId},"v3")).status,200);
    assert.equal(await relay(poll),null);
    const browse={action:"browse",app:"estio",product:first.product,before:null};
    const history=await (await post({...browse,kind:"chats"},"v3")).json();
    for (const request of [first,expired]) assert.ok(history.threads.some((row:{id:string})=>row.id===request.threadId));
    const tasks=await (await post({...browse,kind:"product-tasks"},"v3")).json();
    assert.deepEqual(tasks.threads,[]);
    assert.equal((await post({action:"cancel",threadId:expired.threadId,turnId:expired.turnId},"v3")).status,200);
  });
  const issuedBeforeHandoff=await draft();
  // This older task is for the same feature. The release keeper accepted a
  // request but has not yet published its commit.
  const head="e".repeat(40);
  const completed:Workflow={
    stage:"implement",route:"sol-low",options:{models:defaults,execution:"adaptive",mode:"review",push:false},
    automatic:false,index:0,steps:[{title:"Explain the import state",difficulty:"easy"}],head,
    result:{ok:true,what:"Show import progress",why:"Reduce repeat imports",how:"Show the source state",
      checks:"Checked the import form",steps:[]}
  };
  const earlier=randomUUID();
  run(`INSERT INTO "BuildChatTurn"
    (id,"threadId","projectId","userId","ownerVersion","accountVersion",ordinal,app,model,policy,
      "productId",revision,question,evidence,updated,status,"t3Thread","t3Run",workflow,answer)
    SELECT gen_random_uuid(),'${earlier}',"projectId","userId","ownerVersion","accountVersion",n,app,
      model,policy,"productId",revision,'Explain the source import status','private-test-evidence',
      updated+n*interval '1 second','answered','earlier-task','run-'||n,
      jsonb_set('${JSON.stringify(completed)}'::jsonb,'{stage}',to_jsonb(stage)),'${reportText(completed.result!)}'
    FROM "BuildChatTurn" CROSS JOIN (VALUES (1,'plan'),(2,'implement'),(3,'verify'),(4,'push'),(5,'ship')) AS steps(n,stage)
    WHERE id='${turnId}'`);
  assert.notEqual((await compare()).advice,"plan","a handoff cannot prove publication");
  const past=await db.buildChatTurn.findFirstOrThrow({where:{threadId:earlier,ordinal:1}});
  await assert.rejects(db.buildReviewPlanLink.create({data:{turnId:past.id,projectId:event.projectId,
    eventId:event.eventId,classificationRevision:1}}),/Invalid filing plan source/);
  assert.equal((await post(issuedBeforeHandoff,"v3")).status,409);
  const release=(n:number)=>({revision:String(n).repeat(40),buildId:"fixture-"+n,fingerprint:"f".repeat(64),
    slot:n%2 ? "blue" as const : "green" as const, at:"2026-12-21T1"+n+":00:00+00:00"});
  await web.publish(release(3),release(2));
  await writeFile(web.artifact("dearbuild-parents.json"),JSON.stringify({
    head:release(3).revision,buildId:release(3).buildId,fingerprint:release(3).fingerprint,
    parents:[release(3).revision+" "+release(2).revision,release(2).revision].join("\n")
  }));
  assert.notEqual((await compare()).advice,"plan","a different publication cannot clear the hold");
  const {page}=await session(390);
  page.setDefaultTimeout(7500);
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  const prompt=page.getByRole("textbox",{name:"Question",exact:true});
  await prompt.fill("My unsent unrelated draft");
  const featureReads:string[]=[];
  page.on("request",r=>{
    if (r.url().endsWith("/api/build/owner-chat") && ["browse","changes","read"].includes(r.postDataJSON()?.action))
      featureReads.push(r.postData()!);
  });
  const work=page.getByRole("region",{name:"Feature work and releases"});
  const activity=work.getByRole("region",{name:"Recent changes"});
  await button("Saved comments").click();
  await page.getByRole("button",{name:/^Library page/}).press("Enter");
  await button("Review filing").click();
  await button("Check work and releases").waitFor();
  assert.equal(featureReads.length,0);
  const reason=page.getByRole("textbox",{name:"Why (optional)"});
  await reason.fill("Private filing draft");
  await button("Check work and releases").press("Enter");
  await activity.getByText("Show import progress",{exact:true}).waitFor();
  assert.match(await activity.innerText(),/Release requested/);
  assert.match(await work.innerText(),/Awaiting publication/);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.equal(sent.length,0);
  await web.publishAfter(release(4),[release(4).revision+" "+head,head].join("\n"));
  const other=await draft();
  await button("Refresh work and releases").click();
  await activity.getByText(/In current release/).waitFor();
  await work.getByText(/No open Ask AI tasks linked/).waitFor();
  await activity.locator("summary").filter({hasText:"Show import progress"}).press("Enter");
  await activity.getByText("Reduce repeat imports",{exact:true}).waitFor();
  await activity.getByRole("button",{name:"Open task"}).press("Enter");
  const heading=page.getByRole("heading",{name:"Explain the source import status",exact:true});
  await heading.waitFor();
  assert.ok(featureReads.some(value=>JSON.parse(value).threadId===earlier));
  for (const secret of [event.eventId,preserveNotes.comment,preserveNotes.goal,"My unsent unrelated draft"])
    assert.ok(featureReads.every(value=>!value.includes(secret)));
  assert.ok(await heading.evaluate(node=>node===document.activeElement));
  await button("Back to chats").click();
  await button("Back to Product").click();
  await page.getByRole("heading",{name:"Import video",exact:true}).waitFor();
  await button("Home").click();
  assert.equal(await prompt.inputValue(),"My unsent unrelated draft");
  await button("Saved comments").click();
  await page.getByRole("button",{name:/^Library page/}).press("Enter");
  await button("Review filing").click();
  await reason.waitFor();
  assert.equal(await reason.inputValue(),"Private filing draft");
  await button("Back to features").click();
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

  const linkCount=await db.buildReviewPlanLink.count();
  const turnCount=await db.buildChatTurn.count();
  const expected={kind:"filing-plan",threadId:turn.threadId,turnId:turn.id,classificationRevision:1,product:other.product};
  assert.deepEqual(await compare("find-plan"),expected);
  assert.equal(await compare("find-plan",2),null);
  await assert.rejects(db.buildReviewPlanLink.delete({where:{turnId:turn.id}}));
  // A new browser must find the submitted task after a lost reply. Do not
  // guess from the other plans and published work for this same feature.
  const reopen=(await session(390)).page;
  reopen.setDefaultTimeout(7500);
  const press=(name:string)=>reopen.getByRole("button",{name,exact:true}).press("Enter");
  await press("Saved comments");
  await reopen.getByRole("button",{name:/^Library page/}).press("Enter");
  await press("Review filing");
  await press("Check work and releases");
  const findPlan="Find latest plan from this filing";
  const readTask=reopen.waitForRequest(r=>r.url().endsWith("/api/build/owner-chat") && r.postDataJSON().action==="read");
  await press(findPlan);
  assert.equal((await readTask).postDataJSON().threadId,turn.threadId);
  await reopen.getByRole("heading",{name:goal,exact:true}).waitFor();
  assert.equal(await db.buildChatTurn.count(),turnCount);
  assert.equal(await db.buildReviewPlanLink.count(),linkCount);
  await reopen.close();

  // The dialog can close while access is being checked. A late denial still clears the private Workspace.
  const desktop=(await session(1440)).page;
  const click=(name:string)=>desktop.getByRole("button",{name,exact:true}).click();
  let deny!:()=>void;
  const pendingDenial=new Promise<void>(resolve=>{deny=resolve;});
  await desktop.route("**/api/build/owner-chat", async route=>{
    if (route.request().postDataJSON().action!=="changes") return route.fallback();
    await pendingDenial;
    await route.fulfill({status:403,body:""});
  });
  await click("Saved comments");
  await desktop.getByRole("button",{name:/^Library page/}).click();
  await click("Review filing");
  const started=desktop.waitForRequest(r=>r.url().endsWith("/api/build/owner-chat")&&r.postDataJSON().action==="changes");
  await click("Check work and releases");
  await started;
  await desktop.getByRole("region",{name:"Open Ask AI tasks"}).getByText(goal,{exact:true}).waitFor();
  await click("Hide work and releases");
  deny();
  await desktop.getByText("DearBuild access denied",{exact:true}).waitFor();
  assert.ok(!(await desktop.locator("body").innerText()).includes(goal));

  // A correction in another session must prevent navigation even from a visible task.
  await button("Saved comments").click();
  await page.getByRole("button",{name:/^Library page/}).click();
  await button("Review filing").click();
  await button("Check work and releases").click();
  await activity.getByText(/In current release/).waitFor();
  const task=work.getByRole("region",{name:"Open Ask AI tasks"}).getByText(goal,{exact:true});
  await task.waitFor();
  await fixture.fileUnder(1,fixture.search);
  assert.equal(await compare("find-plan"),null);
  await task.click();
  await page.getByText(/The filing or feature changed/).waitFor();
  assert.equal(await work.count(),0);
  assert.equal(await page.getByRole("heading",{name:goal}).count(),0);
  await button("Refresh filing").click();
  await button("Check work and releases").click();
  await activity.getByText(/No completed edits linked/).waitFor();
  await work.getByText(/No open Ask AI tasks linked/).waitFor();
  assert.doesNotMatch(await work.innerText(),/Show import progress|Explain what changes/);
  await button(findPlan).click();
  await work.getByText(/No plan link is available/).waitFor();
  assert.equal(await db.buildReviewPlanLink.count(),linkCount);
  assert.equal(sent.length,1);
  assert.equal(await db.buildRoutingAttempt.count(),0);
  run(`UPDATE "BuildProjectMember" SET "revokedAt"=now() WHERE "userId"='${entry.actor.internalUserId}'`);
  const denied=await POST(request({url:associationUrl,headers:{"sec-fetch-site":"same-origin",
    "x-forwarded-host":"estio.co","x-forwarded-proto":"https","x-forwarded-port":"443",
    "x-studio-tenant":null,cookie:"__session=fixture",[routingHeader]:"v1"},
    body:JSON.stringify({operation:"find-plan",input})}));
  assert.equal(denied.status,403);
  assert.ok(!(await denied.text()).includes(turn.threadId));
});
