import test from "node:test";
import assert from "node:assert/strict";
import { libraryFixture } from "@/lib/build/library-check.test.fixture";
import { libraryLinks } from "@/lib/build/pilot/library-links-api";
import { scanSources } from "@/lib/build/scanner";
import { associationReviewFor } from "@/lib/build/review-note-association-api";
import { note, release } from "./compare-owner-journey.test.fixture";
import { openOwnerVisit, ownerSession } from "./offline-owner.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const setup = "POST /api/build/pilot-setup";
const filing = "POST /api/build/review-note-association";
const inspect = { action: "review-library-links" };
test("the owner links the imported feature to Library, then checks the exact approved rule from a filing",
  {skip:!bin, timeout:90000}, async t => {
  const owner = await ownerSession(t,()=>libraryFixture(t,bin!));
  const {post, admin, db, project, fixture:{item, session}} = owner;
  Object.assign(process.env,{
    DEARBUILD_OWNER_HISTORY_ENABLED:"1", DEARBUILD_OWNER_FILING_ENABLED:"1",
    DEARBUILD_REVIEW_ENVIRONMENT:"production", DEARBUILD_OWNER_PILOT_SETUP_ENABLED:"1",
    DEARBUILD_ASSOCIATION_REVIEW_KEY:"a".repeat(64),
  });
  const {reconcile} = await import("@/lib/build/store");
  const {reviewNoteColumns}=await import("@/lib/build/review-note-storage");
  const data=reviewNoteColumns(Buffer.from(JSON.stringify(note)),{
    projectId: project.projectId, reviewerId: admin.internalUserId, editionKey:"estio", origin:"https://estio.co",
    environment:"production", sessionVerifier:"d".repeat(64), release,
  });
  assert.ok(data);
  await db.buildReviewNote.create({data});
  const read = async () => associationReviewFor(note.eventId).parse(await post(filing,{action:"review",eventId:note.eventId}));
  await post(setup,inspect,404);
  process.env.DEARBUILD_OWNER_LIBRARY_LINKS_ENABLED="1";
  await post(setup,inspect,409);
  const file="app/(main)/studio/(tenant)/library/page.tsx";
  const scan=(head:string)=>reconcile(project,scanSources(head,[file],()=>"export default function Library(){return null}"));
  await scan("b".repeat(40));
  assert.deepEqual((await read())?.choices.candidates,[]);
  const before=libraryLinks.parse(await post(setup,inspect));
  const command={action:"confirm-library-link",id:item.id,fingerprint:before.fingerprint};
  assert.equal(before.features[0].linked,false);
  await post(setup,{...command,id:"wrong"},409);
  await post(setup,{...command,app:"substo"},400);
  session.sessionStatus="expired";
  await post(setup,command,403);
  session.sessionStatus="active";
  await scan(release.revision);
  await post(setup,command,409);
  assert.equal(await db.buildEdge.count(),0);
  const snapshot=libraryLinks.parse(await post(setup,inspect));
  const confirm={...command,fingerprint:snapshot.fingerprint};
  const visit=await openOwnerVisit(t,390,owner,"?pilot-setup-fixture&links-fixture");
  const {page,next,noMoreCalls}=visit;
  const press=(name:string)=>page.getByRole("button",{name,exact:true}).press("Enter");
  await next("GET /api/build");
  await press("Settings");
  await press("Review Library links");
  assert.deepEqual((await next(setup)).input,inspect);
  await press("Link Import video");
  await noMoreCalls();
  await press("Confirm link to Import video");
  const saved=await next(setup,{loseReceipt:true});
  assert.deepEqual(saved.input,confirm);
  await page.getByText(/The link is unconfirmed/).waitFor();
  await press("Review Library links");
  assert.deepEqual((await next(setup)).input,inspect);
  await page.getByText("Import video · Linked",{exact:true}).waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await noMoreCalls();
  await post(setup,confirm,409);
  assert.equal(await db.buildEdge.count(),1);
  const review=await read();
  assert.equal(review?.choices.candidates[0]?.id,item.id);
  const option=review?.options.find(o=>o.target?.id===item.id);
  assert.ok(option);
  await post(filing,{...option,eventId:note.eventId,disposition:"request"});
  await press("Home");
  await press("Saved comments");
  const memory="POST /api/build/product-memory";
  await next(memory);
  await page.getByRole("button",{name:/^Add source in the Library header/}).press("Enter");
  await next(memory);
  await press("Review filing");
  await next(filing);
  await press("Check guidance and requests");
  await next(memory);
  await next(memory);
  await next(filing);
  const card=page.getByRole("region",{name:"Library import check"});
  await card.getByText("Compare rule and result").press("Enter");
  await card.getByText("Rule · Create a separate source").waitFor();
  await card.getByText("Result · Reused the source").waitFor();
  await card.getByText("Result · Kept the notes").waitFor();
  await owner.fixture.web.publish({...owner.fixture.release,at:"2025-01-01T00:00:00+00:00"},owner.fixture.previous);
  await press("Check again");
  await next(memory);
  await next(memory);
  await next(filing);
  await page.getByText(/Use a separate source/).waitFor();
  assert.equal(await card.count(),0);
  await noMoreCalls();
  assert.equal(await db.buildReviewNote.count(),1);
  assert.equal(await db.buildReviewNoteAssociation.count(),1);
  assert.equal(await db.buildJob.count(),0);

  // The next page edit needs another owner review. Existing filings keep their original history.
  const history=await db.buildReviewNoteAssociation.findMany();
  const prior=await db.buildEdge.findFirstOrThrow();
  await reconcile(project,scanSources("d".repeat(40),[file],()=>"export default function Library(){return 'Updated'}"));
  assert.equal((await read())?.choices.partial,true);
  await post(setup,confirm,409);
  const updated=libraryLinks.parse(await post(setup,inspect));
  assert.equal(updated.pageRevision,2);
  assert.equal(updated.features[0].linked,false);
  assert.equal(updated.features[0].renew,true);
  const desktop=await openOwnerVisit(t,1440,owner,"?pilot-setup-fixture&links-fixture");
  const button=(name:string)=>desktop.page.getByRole("button",{name,exact:true});
  await desktop.next("GET /api/build");
  await button("Settings").click();
  await button("Review Library links").click();
  await desktop.next(setup);
  await button("Review earlier link to Import video").press("Enter");
  await button("Confirm link to Import video").waitFor();
  await desktop.noMoreCalls();
  const renewal={...command,fingerprint:updated.fingerprint};
  const responses=await Promise.all([1,2].map(()=>owner.dispatch(setup,{
    method:"POST",url:"/api/build/pilot-setup",headers:{"content-type":"application/json"},
    body:JSON.stringify(renewal),
  },[200,409])));
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
  await button("Confirm link to Import video").press("Enter");
  await desktop.next(setup,{status:409});
  await desktop.page.getByText(/The Library inventory is missing or changed/).waitFor();
  await button("Review Library links").click();
  await desktop.next(setup);
  await desktop.page.getByText("Import video · Linked",{exact:true}).waitFor();
  assert.equal((await read())?.choices.partial,false);
  assert.equal(await db.buildEdge.count(),1);
  assert.equal((await db.buildEdge.findFirstOrThrow()).id,prior.id);
  assert.deepEqual(await db.buildReviewNoteAssociation.findMany(),history);
  assert.equal(await db.buildMemoryEvent.count(),3);
  // A stale link that this workflow did not issue stays outside its write authority.
  await reconcile(project,scanSources("e".repeat(40),[file],()=>"export default function Library(){return 'Again'}"));
  await db.buildEdge.update({where:{id:prior.id},data:{id:"other-link"}});
  await post(setup,inspect,409);
  assert.equal((await db.buildEdge.findFirstOrThrow()).id,"other-link");
  assert.equal(await db.buildJob.count(),0);
});
