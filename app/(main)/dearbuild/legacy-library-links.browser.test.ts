import test from "node:test";
import assert from "node:assert/strict";
import { libraryFixture } from "@/lib/build/library-check.test.fixture";
import { libraryLinks } from "@/lib/build/pilot/library-links-api";
import { createHash } from "node:crypto";
import { scanSources } from "@/lib/build/scanner";
import { associationReviewFor } from "@/lib/build/review-note-association-api";
import { note, release } from "./compare-owner-journey.test.fixture";
import { openOwnerVisit, ownerSession } from "./offline-owner.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const setup = "POST /api/build/pilot-setup";
const filing = "POST /api/build/review-note-association";
const inspect = { action: "review-library-links", manage:true };
test("old Library descriptions stay intact while the owner links and files under Import video",
  {skip:!bin, timeout:90000}, async t => {
  const owner = await ownerSession(t,()=>libraryFixture(t,bin!));
  const {post, admin, db, project, fixture:{item}} = owner;
  const {sql}=owner.fixture;
  sql("-f","prisma/migrations/20261223030000_dearbuild_library_link_removal/migration.sql");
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
  process.env.DEARBUILD_OWNER_LIBRARY_LINKS_ENABLED="1";
  const file="app/(main)/studio/(tenant)/library/page.tsx";
  const scan=scanSources("b".repeat(40),[file],()=>"export default function Library(){return null}");
  await reconcile(project,scan);
  const projectId=project.projectId;
  const pageId=scan.files[0].id;
  const pageNode=await db.buildNode.findFirstOrThrow({where:{id:pageId,projectId}});
  const pageSpec=pageNode.spec as Record<string,string>;
  // Reproduce the original page draft writer from the November inventory.
  const legacy:string[]=[];
  for(const name of ["Add video","Search input"]){
    const id="feature-"+createHash("sha256").update(pageId+":"+name.toLowerCase()).digest("hex").slice(0,24);
    legacy.push(id);
    const spec={...pageSpec,name,purpose:name,intent:name,journey:name,kind:"feature",naming:"owner",
      observed:"Drafted by review example; confirmed by owner",coverage:"confirmed",freshness:"unknown",checks:[]};
    await db.buildNode.create({data:{projectId,id,spec}});
    await db.buildEdge.create({data:{projectId,fromId:pageId,toId:id,kind:"contains",
      evidence:{source:"Owner confirmed draft",revision:pageSpec.sourceRevision,coverage:"confirmed"}}});
  }
  const old=()=>db.buildEdge.findMany({where:{projectId,toId:{in:legacy}},orderBy:{toId:"asc"}});
  const preserved=await old();
  assert.equal((await read())?.choices.reason,"no-feature");
  const view=libraryLinks.parse(await post(setup,inspect));
  assert.equal(view.features.length,1);
  assert.equal(view.features[0].linked,false);
  const {page,next}=await openOwnerVisit(t,390,owner,"?pilot-setup-fixture&links-fixture");
  const press=(name:string)=>page.getByRole("button",{name,exact:true}).press("Enter");
  await next("GET /api/build");
  await press("Settings");
  await press("Review Library links");
  await next(setup);
  await press("Link Import video");
  await press("Confirm link to Import video");
  await next(setup);
  await page.getByText("Import video · Linked",{exact:true}).waitFor();
  const review=await read();
  assert.deepEqual(review?.choices.candidates.map(c=>[c.id,c.link]),[[item.id,"owner-described"]]);
  assert.equal(review?.choices.status,"review");
  const option=review?.options.find(o=>o.target?.id===item.id);
  assert.ok(option);
  await post(filing,{...option,eventId:note.eventId,disposition:"request",reason:"Keep notes intact",outcome:"Reuse the source"});
  assert.equal((await read())?.current?.target?.id,item.id);
  assert.deepEqual(await old(),preserved);
  assert.equal(await db.buildReviewNote.count(),1);
  assert.equal(await db.buildReviewNoteAssociation.count(),1);
  assert.equal(await db.buildJob.count(),0);
  // A damaged record must never look like an eligible historical description.
  await db.buildEdge.update({where:{id:preserved[0].id},data:{evidence:{
    source:"Owner confirmed draft",revision:"wrong",coverage:"confirmed"}}});
  assert.equal((await read())?.choices.partial,true);
  await post(setup,inspect,409);
});
