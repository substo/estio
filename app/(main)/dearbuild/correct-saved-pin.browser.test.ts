import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import test from "node:test";
import { pinCommand, pinResponseFor } from "@/lib/build/review-pin-api";
import { ownerLookup } from "@/lib/build/owner-lookup-api";
import { memory, note, openCompareOwner } from "./compare-owner-journey.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("owner corrects a pin, recovers the original receipt, and restores the original selection",
  {skip:!bin,timeout:85000},async t => {
  const {db,page,state,next,revokeOwner,noMoreCalls,dispatch} = await openCompareOwner(t,bin!);
  const flag = "DEARBUILD_OWNER_PIN_CORRECTIONS_ENABLED";
  for (const [k,v] of Object.entries({
    DEARBUILD_ASSOCIATION_REVIEW_KEY:randomBytes(32).toString("hex"),
    DEARBUILD_OWNER_HISTORY_ENABLED:"1",DEARBUILD_OWNER_FILING_ENABLED:"1",DEARBUILD_OWNER_LOOKUP_ONLY:"1",[flag]:"0",
  })) {
    const old = process.env[k];
    process.env[k] = v;
    t.after(() => { if (old === undefined) delete process.env[k]; else process.env[k] = old; });
  }
  page.setDefaultTimeout(7500);
  const {eventId} = note;
  const route = "POST /api/build/review-note-association";
  const send = (data:unknown,status:number|number[]=200) => dispatch(route,{
    method:"POST",url:"/api/build/review-note-association",body:JSON.stringify(data),
    headers:{"content-type":"application/json","x-dearbuild-routing":"pin-v1"},
  },status);
  const read = {action:"read-pin", eventId} as const;
  const before = await state();
  await send(read,404);
  process.env[flag] = "1";
  await send({...read,comment:"private text"},400);
  await send({...read,eventId:randomUUID()},403);
  const catalog = ownerLookup.parse((await next("GET /api/build")).output);
  assert.equal(catalog.commentPins,true);
  assert.equal(ownerLookup.safeParse({...catalog,commentFiling:undefined}).success,false);
  const press = (name:string) => page.getByRole("button",{name,exact:true}).press("Enter");
  await press("Saved comments");
  await next(memory);
  await page.getByRole("button",{name:/Add source in the Library header/}).press("Enter");
  await next(memory);
  await press("Check placement");
  assert.deepEqual((await next(route)).input,read);
  const choice = page.getByRole("combobox",{name:"Reattach to a Library control"});
  await choice.selectOption("studio.library.search");
  assert.equal(await db.buildReviewPinCorrection.count(),0);
  await press("Confirm placement");
  const lost = await next(route,{loseReceipt:true});
  assert.equal(lost.headers["x-dearbuild-routing"],"pin-v1");
  const cmd = pinCommand.parse(lost.input);
  assert.ok(cmd.action === "correct-pin");
  assert.equal(cmd.expectedRevision,0);
  assert.equal(cmd.target,"studio.library.search");
  await press("Retry same correction");
  const retry = await next(route);
  assert.equal(retry.body,lost.body);
  assert.deepEqual(retry.output,lost.output);
  await page.getByText("Placement saved.",{exact:true}).waitFor();
  assert.equal(await db.buildReviewPinCorrection.count(),1);
  await send({...cmd,target:"studio.library.add-source"},409);
  await send({...cmd,target:"studio.library.unknown"},400);
  await send({...cmd,controlVersion:2},400);
  await send({...cmd,changeId:randomUUID()},409);
  await choice.selectOption("restore");
  await press("Confirm placement");
  await next(route);
  await page.getByText("Placement history",{exact:true}).press("Enter");
  const list = page.getByRole("list",{name:"Placements, newest first"});
  assert.match(await list.innerText(),/Original selection[\s\S]*Submit Library search/);
  const replay = pinResponseFor(cmd).parse((await send(cmd)).output);
  assert.equal(replay.receipt?.revision,1);
  assert.equal(replay.history[0].target,null);
  assert.equal(pinResponseFor(cmd).safeParse({...replay,history:replay.history.slice(0,1)}).success,false);
  assert.equal(pinResponseFor(cmd).safeParse({...replay,receipt:replay.history[0]}).success,false);
  await send({...cmd,target:null,changeId:randomUUID(),expectedRevision:2},409);
  const race = await Promise.all(["studio.library.add-source","studio.library.search"].map(target =>
    send({...cmd,changeId:randomUUID(),expectedRevision:2,target},[200,409])));
  assert.deepEqual(race.map(r => r.status).sort(),[200,409]);
  await choice.selectOption("studio.library.add-source");
  await press("Confirm placement");
  await next(route,{status:409});
  await page.getByText(/Placement changed/).waitFor();
  assert.equal(await choice.count(),0);
  for (let i=3;i<22;i++) await send({...cmd,changeId:randomUUID(),expectedRevision:i});
  await press("Refresh placement");
  await next(route);
  await page.getByText("Placement history",{exact:true}).press("Enter");
  await press("Older placements");
  assert.deepEqual((await next(route)).input,{...read,before:3});
  await list.getByRole("listitem").nth(21).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true);
  assert.deepEqual(await state(),before);
  assert.equal(await db.buildReviewNoteAssociation.count(),0);
  await assert.rejects(db.buildReviewPinCorrection.deleteMany(),/append only/);
  const row = await db.buildReviewPinCorrection.findFirstOrThrow();
  await assert.rejects(db.buildReviewPinCorrection.create({data:{...row,changeId:randomUUID(),revision:24,previous:23}}));
  for (let i=23;i<=100;i++) {
    await db.buildReviewPinCorrection.create({data:{...row,changeId:randomUUID(),revision:i,previous:i-1}});
  }
  await send({...cmd,expectedRevision:100,changeId:randomUUID()},429);
  const old = pinResponseFor(cmd).parse((await send(cmd)).output);
  assert.equal(old.receipt?.revision,1);
  assert.equal(old.history[0].revision,100);
  await noMoreCalls();
  await revokeOwner();
  await send(cmd,403);
  await press("Refresh placement");
  await next(route,{status:403});
  await page.getByRole("alert").getByText("DearBuild access denied").waitFor();
  assert.equal(await page.getByRole("dialog").count(),0);
  assert.equal((await page.locator("body").innerText()).includes(note.comment),false);
  assert.equal(await list.count(),0);
});
