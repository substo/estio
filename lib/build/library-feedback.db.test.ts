import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { release } from "../../app/(main)/dearbuild/compare-owner-journey.test.fixture";
import { locationId, origin, reviewFixture } from "./review-authority.test.fixture";
import { webFixture } from "./serving-review-evidence.test.fixture";
import { feedbackPath, feedbackArea, feedbackSelection } from "./library-feedback-api";

test("Locate uses exact reviewer grid presets and refuses arbitrary region bounds",()=>{
  const area=feedbackSelection("studio.library.center","narrow");
  assert.ok(area.kind==="region");
  assert.equal(feedbackArea(area),"studio.library.center");
  assert.equal(feedbackArea({...area,bounds:{...area.bounds,left:area.bounds.left-1}}),undefined);
});

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Library feedback rechecks the owner, active Studio scope, intent and serving release", { skip: !bin }, async t => {
  const web = await webFixture(t);
  const { db, session, admin, request, sql, select, blocked } = await reviewFixture(t, bin!);
  sql("-c", `INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','private-admin','OWNER')`);
  const previous = {...release,revision:"c".repeat(40),slot:"green"} as const;
  await web.publish(release, previous);
  Object.assign(process.env,{ DEARBUILD_OWNER_HISTORY_ENABLED:"1", DEARBUILD_OWNER_LOOKUP_ONLY:"1" });
  const { POST } = await import("../../app/api/build/library-feedback/route");
  const { feedbackPage } = await import("./library-feedback");
  const headers = {"sec-fetch-site":"same-origin","x-forwarded-host":"estio.co","x-forwarded-proto":"https",
    "x-forwarded-port":"443","x-studio-tenant":null,cookie:"__session=fixture"};
  const post = (body:unknown, overrides: Record<string,string|null>={}) => POST(request({
    url:origin+feedbackPath,headers:{...headers,...overrides},body:JSON.stringify(body),
  }));
  request({headers});
  assert.equal(await feedbackPage(admin.clerkUserId,locationId),null);
  process.env.DEARBUILD_OWNER_FEEDBACK_ENABLED="1";
  const page = await feedbackPage(admin.clerkUserId,locationId);
  assert.ok(page);
  const draft={page,target:"studio.library.top-left",eventId:randomUUID(),comment:"A private observation",viewport:"wide",filing:null};
  const prepare={...draft,action:"prepare"};
  const invalidHeaders: Record<string,string|null>[] = [{"sec-fetch-site":"cross-site"},{origin:"https://substo.com"},{"x-forwarded-port":"3001"},
    {"x-forwarded-port":null},{"x-studio-tenant":"other-location"},{authorization:"Bearer other"}];
  for(const extra of invalidHeaders) {
    assert.equal((await post(prepare,extra)).status,403);
  }
  for(const changes of [{target:"studio.library.other"},{project:"another"},{locationId},{dom:"data"},{comment:""},
    {comment:"Bearer fake-value"},{comment:"customerId=example"},{goal:"<form>copied</form>"},{goal:"user@example.invalid"}])
    assert.equal((await post({...prepare,...changes})).status,400);
  const intent=await (await post(prepare)).json();
  assert.ok(intent.proof);
  const save={...draft,action:"save",intent};
  for (const changes of [{comment:"changed"},{target:"studio.library"},{eventId:randomUUID()},{intent:{...intent,expires:1}}])
    assert.equal((await post({...save,...changes})).status,403);
  const original=session.sessionId;
  session.sessionId="new-session";
  assert.equal((await post(save)).status,403);
  session.sessionId=original;
  session.actor={};
  assert.equal((await post(save)).status,403);
  session.actor=null;
  session.sessionStatus="expired";
  assert.equal((await post(save)).status,403);
  session.sessionStatus="active";
  for(const ids of [["foreign"],["other-location"],[locationId,locationId]]) {
    select(...ids);
    assert.equal((await post(save)).status,403);
  }
  select(locationId);
  await web.publish(previous, release);
  assert.equal((await post(save)).status,403);
  await web.publish(release, previous);
  const response=await blocked("SELECT pg_advisory_xact_lock(741903211)",()=>post(save),async tx=>{
    await tx.$executeRaw`UPDATE "BuildProjectMember" SET "revokedAt"=now()`;
  });
  assert.equal(response.status,403);
  assert.equal((await post(save)).status,403);
  sql("-c",'UPDATE "BuildProjectMember" SET "revokedAt"=NULL');
  assert.equal((await post(save)).status,403);
  assert.equal(await db.buildReviewNote.count(),0);
  const renewed={...save,intent:await (await post(prepare)).json()};
  for(const receipt of await Promise.all([post(renewed),post(renewed)])) {
    assert.equal(receipt.status,200);
    assert.deepEqual(await receipt.json(),{saved:draft.eventId});
  }
  assert.equal((await post({...prepare,comment:"replacement"})).status,409);
  const notes=await db.buildReviewNote.findMany();
  assert.equal(notes.length,1);
  assert.partialDeepStrictEqual(notes[0],{comment:draft.comment,selectionSource:"reviewer-reported",kind:"region",
    viewportClass:"wide",regionRight:333,regionBottom:333,releaseRevision:release.revision,reviewerId:admin.internalUserId});
  assert.equal(await db.buildReviewNoteAssociation.count(),0);
});
