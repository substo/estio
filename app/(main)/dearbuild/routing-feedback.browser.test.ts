import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import {
  associationCommandFor, associationReceiptFor, associationReviewFor,
} from "@/lib/build/review-note-association-api";
import { auditCommand, auditResponseFor } from "@/lib/build/routing-audit-api";
import { importVideo, memory, note, openCompareOwner, search } from "./compare-owner-journey.test.fixture";
import { denied } from "./offline-browser";

const bin=process.env.DEARBUILD_TEST_PG_BIN;
test("Phone owner rates a preview, recovers a lost reply and corrects feedback independently of delivery",
  {skip:!bin,timeout:70000},async t=>{
  const flag="DEARBUILD_OWNER_ROUTING_AUDIT_ENABLED";
  for (const [k,v] of Object.entries({
    DEARBUILD_ASSOCIATION_REVIEW_KEY:randomBytes(32).toString("hex"),
    DEARBUILD_OWNER_ROUTING_READ_ENABLED:"1",DEARBUILD_OWNER_ROUTING_WRITE_ENABLED:"0",[flag]:"0",
  })) {
    const old=process.env[k];
    process.env[k]=v;
    t.after(()=>{if(old===undefined) delete process.env[k];else process.env[k]=old;});
  }
  const {db,page,post,state,next,revokeOwner,noMoreCalls,dispatch,project}=await openCompareOwner(t,bin!);
  page.setDefaultTimeout(7500);
  const {eventId}=note;
  const route="POST /api/build/review-note-association";
  const send=(data:unknown,status:number|number[]=200)=>dispatch(route,{
    method:"POST",url:"/api/build/review-note-association",body:JSON.stringify(data),
    headers:{"content-type":"application/json","x-dearbuild-routing":"audit-v1"},
  },status);
  async function file(revision:number,target:string) {
    const snapshot=associationReviewFor(eventId,revision).parse(await post(route,{action:"review",eventId}));
    assert.ok(snapshot);
    const option=snapshot.options.find(o=>o.target?.id===target);
    const cmd=associationCommandFor(snapshot).parse({...option,eventId,disposition:"request"});
    assert.equal(associationReceiptFor(cmd).parse(await post(route,cmd))?.revision,revision+1);
  }
  await next("GET /api/build");
  await file(0,importVideo.id);
  const read={action:"read-routing-feedback",eventId};
  await send(read,404);
  const status=await post(memory,{action:"read-review-note-routing",eventId});
  assert.ok(status && typeof status==="object" && !("routingFeedback" in status));
  process.env[flag]="1";
  await send({...read,comment:"cannot accept private text"},400);
  const snapshot=async()=>[await state(),await db.buildReviewNoteAssociation.findMany(),
    await db.buildRoutingInbox.count(),await db.buildRoutingAttempt.count(),await db.buildRoutingReceipt.count()];
  const before=await snapshot();
  const press=(name:string)=>page.getByRole("button",{name,exact:true}).press("Enter");
  await press("Saved comments");
  await next(memory);
  await page.getByRole("button",{name:/Add source in the Library header/}).press("Enter");
  await next(memory);
  await press("Check delivery");
  await next(memory);
  await press("Preview routing");
  await next(memory);
  await press("Routing feedback");
  await next(route);
  const choice=page.getByRole("combobox",{name:"Your assessment"});
  await choice.selectOption("missed");
  assert.equal(await db.buildRoutingAudit.count(),0);
  await press("Save feedback");
  const lost=await next(route,{loseReceipt:true});
  assert.equal(lost.headers["x-dearbuild-routing"],"audit-v1");
  const cmd=auditCommand.parse(lost.input);
  assert.ok(cmd.action==="record-routing-feedback");
  assert.equal(cmd.assessment,"missed");
  assert.equal(cmd.classificationRevision,1);
  assert.equal(cmd.delivery,"no-evidence");
  await press("Retry same feedback");
  const recovered=await next(route);
  assert.equal(recovered.body,lost.body);
  assert.deepEqual(recovered.output,lost.output);
  await page.getByText("Feedback saved.",{exact:true}).waitFor();
  assert.equal(await db.buildRoutingAudit.count(),1);
  const saved=await db.buildRoutingAudit.findFirstOrThrow();
  assert.equal(saved.serverAdvice,cmd.reportedAdvice);
  assert.ok(saved.previewedAt);
  await send({...cmd,serverAdvice:"suggest"},400);
  await send({...cmd,assessment:"duplicate"},409);
  await send({...cmd,changeId:randomUUID(),expectedRevision:1,delivery:"held"},409);
  await choice.selectOption("blocked");
  await press("Update feedback");
  await next(route);
  await page.getByText("Feedback history",{exact:true}).press("Enter");
  const list=page.getByRole("list",{name:"Feedback, newest first"});
  await list.waitFor();
  assert.match(await list.innerText(),/Work blocked[\s\S]*Missed a match/);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  const race=await Promise.all(["right","duplicate"].map(assessment=>
    send({...cmd,changeId:randomUUID(),expectedRevision:2,assessment},[200,409])));
  assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
  assert.equal(await db.buildRoutingAudit.count(),3);
  assert.deepEqual(await snapshot(),before);
  await send({...cmd,assessment:"withdrawn",expectedRevision:3,changeId:randomUUID()});
  await send({...cmd,assessment:"withdrawn",expectedRevision:4,changeId:randomUUID()},409);
  await file(1,search.id);
  await send({...cmd,changeId:randomUUID(),expectedRevision:4},409);
  const retry=auditResponseFor(cmd).parse((await send(cmd)).output);
  assert.equal(retry.receipt?.revision,1);
  assert.equal(retry.history[0].revision,4);
  assert.equal(retry.history[0].assessment,"withdrawn");
  assert.equal(retry.receipt?.previewedAt,saved.previewedAt.toISOString());
  assert.doesNotMatch(JSON.stringify(retry),/changeId|projectId|thread|authorId|Keep my original notes/);
  await press("Refresh delivery");
  await next(memory);
  await press("Routing feedback");
  await next(route);
  await page.getByText("Feedback history",{exact:true}).press("Enter");
  await list.waitFor();
  assert.match(await list.innerText(),/Earlier filing/);
  await noMoreCalls();
  await assert.rejects(db.buildRoutingAudit.deleteMany());
  const rows=await db.buildRoutingAudit.findMany();
  const {projectId}=project;
  await db.buildRoutingAudit.createMany({data:Array.from({length:96},(_,i)=>({
    ...rows[0],projectId,changeId:randomUUID(),revision:i+5,
  }))});
  await send({...cmd,changeId:randomUUID(),expectedRevision:100,classificationRevision:2},429);
  assert.equal(auditResponseFor(cmd).parse((await send(cmd)).output).history.length,20);
  await revokeOwner();
  await send(cmd,403);
  await press("Hide routing feedback");
  await press("Routing feedback");
  await next(route,{status:403});
  await denied(page);
  assert.equal(await list.count(),0);
});
