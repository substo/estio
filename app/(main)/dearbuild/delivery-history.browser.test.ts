import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import {
  associationCommandFor, associationReceiptFor, associationReviewFor,
} from "@/lib/build/review-note-association-api";
import { importVideo, memory, note, openCompareOwner } from "./compare-owner-journey.test.fixture";
import { denied } from "./offline-browser";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Phone checks the latest twenty recorded attempts after removal without changing the note or sending work",
  {skip:!bin,timeout:60000},async t=>{
  const key="DEARBUILD_ASSOCIATION_REVIEW_KEY";
  const old=process.env[key];
  process.env[key]=randomBytes(32).toString("hex");
  t.after(()=>{if(old===undefined) delete process.env[key];else process.env[key]=old;});
  const {db,page,project,post,state,next,revokeOwner,noMoreCalls}=await openCompareOwner(t,bin!);
  const {projectId}=project;
  const {eventId}=note;
  async function file(revision:number,target:string|null) {
    const route="POST /api/build/review-note-association";
    const snapshot=associationReviewFor(eventId,revision).parse(await post(route,{action:"review",eventId}));
    assert.ok(snapshot);
    const option=snapshot.options.find(o=>(o.target?.id??null)===target);
    const input=associationCommandFor(snapshot).parse({...option,eventId,disposition:target?"request":"undecided"});
    assert.equal(associationReceiptFor(input).parse(await post(route,input))?.revision,revision+1);
    return input.target;
  }
  await next("GET /api/build");
  const target=await file(0,importVideo.id);
  assert.ok(target);
  const talkId="private-talk", threadId="private-thread";
  await db.buildTalk.create({data:{projectId,id:talkId,title:"Private discussion",threadId,state:"idle",
    messages:[],plan:{subject:{...target,app:"estio"}}}});
  await db.buildRoutingInbox.create({data:{projectId,eventId}});
  let previousReceiptId:string|null=null;
  for(let sequence=1;sequence<=21;sequence++){
    const attemptId=randomUUID();
    await db.buildRoutingAttempt.create({data:{projectId,eventId,sequence,attemptId,talkId,
      threadDigest:createHash("sha256").update(threadId).digest("hex"),workerId:"private-worker",policyRevision:1,
      classificationRevision:1,historyProofId:randomUUID(),previousReceiptId}});
    if(sequence===21) await file(1,null);
    previousReceiptId=randomUUID();
    await db.buildRoutingReceipt.create({data:{projectId,attemptId,receiptId:previousReceiptId,
      outcome:sequence===21?"confirmed":"rejected"}});
  }
  const snapshot=async()=>[await state(),await db.buildRoutingAttempt.findMany({orderBy:{sequence:"asc"}}),
    await db.buildRoutingReceipt.findMany({orderBy:{receiptId:"asc"}})];
  const before=await snapshot();
  const press=(name:string)=>page.getByRole("button",{name,exact:true}).press("Enter");
  await press("Saved comments");
  await next(memory);
  await page.getByRole("button",{name:/Add source in the Library header/}).press("Enter");
  await next(memory);
  await press("Check delivery");
  await next(memory);
  await press("Show delivery history");
  const result=await next(memory);
  assert.deepEqual(result.input,{action:"read-review-note-routing",eventId,includeAttempts:true});
  assert.doesNotMatch(JSON.stringify(result.output),/private-|Private discussion|attemptId|threadDigest|receiptId/);
  const list=page.getByRole("list",{name:"Delivery attempts, newest first"});
  await list.waitFor({timeout:5000});
  await page.getByText("Showing the latest 20 attempts.").waitFor();
  await page.getByText("Unfiled · Assignment removed").waitFor();
  const items=list.getByRole("listitem");
  assert.equal(await items.count(),20);
  assert.match(await items.first().innerText(),/Attempt 21 · Filing change 1 · Earlier filing[\s\S]*Confirmed/);
  assert.match(await items.last().innerText(),/Attempt 2 · Filing change 1 · Earlier filing[\s\S]*Rejected/);
  await noMoreCalls();
  assert.deepEqual(await snapshot(),before);
  await revokeOwner();
  await press("Refresh delivery");
  await next(memory,{status:403});
  await denied(page);
  assert.equal(await list.count(),0);
});
