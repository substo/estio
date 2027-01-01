import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import test from "node:test";
import { release } from "../../app/(main)/dearbuild/compare-owner-journey.test.fixture";
import { taskWorkspace } from "../../app/(main)/dearbuild/owner-task.test.fixture";
import { locationId, origin } from "./review-authority.test.fixture";
import { feedbackPath, feedbackOffer } from "./library-feedback-api";
import { scanSources } from "./scanner";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const id = "pilot-20261220-studio-source-import";
const target = "studio.library.add-source";
const previous = { ...release, revision: "c".repeat(40), slot: "green" } as const;

test("A different release still permits explicit filing against an intact owner link, never a removed link",
  {skip:!bin}, async t => {
  const {db, web, request, prepare, sql, admin} = await taskWorkspace(t, bin!);
  Object.assign(process.env, {
    DEARBUILD_OWNER_HISTORY_ENABLED:"1", DEARBUILD_OWNER_FEEDBACK_ENABLED:"1", DEARBUILD_OWNER_FILING_ENABLED:"1",
    DEARBUILD_ASSOCIATION_REVIEW_KEY:randomBytes(32).toString("hex"), DEARBUILD_OWNER_LIBRARY_LINKS_ENABLED:"1",
  });
  await web.publish(previous,release);
  sql("-f","prisma/migrations/20261223030000_dearbuild_library_link_removal/migration.sql");
  const { reconcile } = await import("./store");
  await reconcile(admin.project, scanSources(previous.revision, ["app/(main)/studio/(tenant)/library/page.tsx"],
    () => "export default function Library(){return null}"));
  const fingerprint = async () => (await (await prepare({action:"review-library-links", manage:true})).json()).fingerprint;
  assert.equal((await prepare({action:"confirm-library-link", fingerprint:await fingerprint(), manage:true,id})).status,200);

  await web.publish(release,previous);
  const {feedbackPage} = await import("./library-feedback");
  const {POST} = await import("../../app/api/build/library-feedback/route");
  const headers = {"sec-fetch-site":"same-origin","x-forwarded-host":"estio.co","x-forwarded-proto":"https",
    "x-forwarded-port":"443","x-studio-tenant":null,cookie:"__session=fixture"};
  request({headers});
  const page = await feedbackPage(admin.clerkUserId, locationId);
  assert.ok(page);
  const post = (body:object) => POST(request({url:origin+feedbackPath,headers,body:JSON.stringify({page,...body})}));
  const inspect = async () => (await (await post({action:"inspect"})).json())[target];
  const offer = feedbackOffer.parse(await inspect());
  assert.ok(offer && !offer.verified);
  assert.equal(offer.name,"Import video");
  assert.equal(offer.differentRelease,true);
  const draft={target,eventId:randomUUID(),comment:"Mark the supported source types.",viewport:"narrow",filing:offer.fingerprint};
  const intent=await (await post({...draft,action:"prepare"})).json();
  assert.equal((await post({...draft,action:"save",intent})).status,200);
  assert.equal((await db.buildReviewNoteAssociation.findFirstOrThrow()).featureId,id);
  assert.equal((await db.buildReviewNote.findFirstOrThrow()).releaseRevision,release.revision);

  const next={...draft,eventId:randomUUID()};
  const pending=await (await post({...next,action:"prepare"})).json();
  assert.equal((await prepare({action:"remove-library-link", fingerprint:await fingerprint(), manage:true,id})).status,200);
  assert.equal(await inspect(),undefined);
  assert.equal((await post({...next,action:"save",intent:pending})).status,409);
  assert.equal(await db.buildReviewNote.count(),1);
  assert.equal(await db.buildReviewNoteAssociation.count(),1);
});

test("Only a complete unchanged first-parent path can carry verified Library placement",async t=>{
  const {webFixture}=await import("./serving-review-evidence.test.fixture");
  const web=await webFixture(t);
  await web.publish(release,previous);
  const {sameLibraryPlacement}=await import("./release-evidence");
  const {revision:head, buildId, fingerprint}=release;
  const older=previous.revision, middle="e".repeat(40);
  const graph=(areas:Record<string,string[]>, parents=[head+" "+middle,middle+" "+older,older].join("\n"))=>
    writeFile(web.artifact("dearbuild-parents.json"),JSON.stringify({head,buildId,fingerprint,parents,areas}));
  const check=()=>sameLibraryPlacement(release,older);
  assert.equal(await check(),false);
  await graph({[head]:["crm"],[middle]:[]});
  assert.equal(await check(),true);
  assert.equal(await sameLibraryPlacement({...release,buildId:"other"},older),false);
  await graph({[head]:["crm"]});
  assert.equal(await check(),false);
  for(const area of ["library","studio","feedback"]) {
    await graph({[head]:["crm"],[middle]:[area]});
    assert.equal(await check(),false);
  }
  await graph({[head]:[],[middle]:[]},[head+" "+middle+" "+older,middle,older].join("\n"));
  assert.equal(await check(),false);
});
