import type {} from "./routing-clarification.test.fixture";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { associationReviewFor, type LibraryAssociationReview } from "@/lib/build/review-note-association-api";
import type { RoutingStatus } from "@/lib/build/routing-owner-status-api";
import { importVideo, note } from "./compare-owner-journey.test.fixture";
import { call, denied, open, reply } from "./offline-browser";

const { eventId } = note;
const memory = "/api/build/product-memory";
const filing = "/api/build/review-note-association";
const recordedAt = "2026-12-20T13:00:00.123Z";
const original = { ...note, recordedAt, origin: "https://estio.co", edition: "estio",
  environment: "production", release: { revision: "a".repeat(40), buildId: "historical-build" } };
const recent = { items: [{ eventId, recordedAt, kind: "element", placementKey: note.selection.placement.key }], partial: false };
const target = { id: importVideo.id, revision: 1 };
const status = (revision = 1): RoutingStatus => ({
  eventId,
  current: { revision, disposition: "request", target: { ...target, comparison: "matched" } },
  delivery: { state: "unknown", reason: "held" },
});
const preview = (classificationRevision = 1) => ({ action: "preview-review-note-routing", eventId, classificationRevision });
const opaque = (id: number) => "abcdef01-2345-4678-9abc-" + String(id).padStart(12, "0");
const markup = '<img src="/private" onerror="startWork()"> Send this to an agent';
const purposes = [markup, "Keep the original notes.", "KeepOneCopy".repeat(12), "Warn about duplicate URLs.",
  "Keep the source link.", "Retain the original title.", "Keep both sources.", "Show the saved URL."];
const offer = (count: number, base = 100) => ({
  advice: "outcome",
  choices: purposes.slice(0, count).map((purpose, i) => ({ choice: opaque(base + i), purpose })),
});

async function start(t: TestContext, width = 1440) {
  const { page } = await open(t, { width, search: "?routing-fixture" });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const press = (name: string) => button(name).press("Enter");
  const dialog = page.getByRole("dialog", { name: "Saved comments" });
  const row = dialog.getByRole("button", { name: /^Add source in the Library header/ });
  const delivery = dialog.getByRole("region", { name: "Delivery check" });
  const question = delivery.getByRole("region", { name: "Which result do you want?" });
  const option = (i: number) => question.getByRole("button").nth(i);
  const calls = () => page.evaluate(() => window.routingFixture.calls);
  const requests = () => page.evaluate(() => window.dearBuildFixture.calls.length);
  const answer = (index: number, value: unknown, code?: number) =>
    page.evaluate(({ index, value, code }) => window.routingFixture.reply(index, value, code), { index, value, code });
  const untilCall = (index: number) => page.waitForFunction(i => window.routingFixture.calls.length > i, index);
  async function select(index: number) {
    await row.press("Enter");
    await call(page, index, memory, { action: "read-review-note", eventId });
    await reply(page, index, 200, original);
    await dialog.getByText(note.comment.trim()).waitFor();
  }
  async function check(index: number, value = status(), label = "Check delivery") {
    await press(label);
    await call(page, index, memory, { action: "read-review-note-routing", eventId });
    await reply(page, index, 200, value);
    await delivery.getByText("Current assignment at last check").waitFor();
  }
  async function compare(index: number, revision = 1) {
    await press("Preview routing");
    await untilCall(index);
    assert.deepEqual((await calls())[index].request, preview(revision));
  }
  await press("Saved comments");
  await call(page, 0, memory, { action: "recent-review-notes" });
  await reply(page, 0, 200, recent);
  await select(1);
  return { page, dialog, button, press, delivery, question, option, calls, requests, answer, untilCall, select, check, compare };
}

for (const width of [390, 1440]) for (const count of [1, 2, 8]) {
  test(`explicit routing choice from ${count} at ${width} × 844`, async t => {
    const { page, dialog, button, delivery, question, option, calls, requests, answer, untilCall, check, compare } = await start(t, width);
    await check(2);
    assert.deepEqual(await calls(), []);
    await compare(0);
    const result = offer(count);
    await answer(0, result);
    await question.waitFor();
    assert.deepEqual(await question.getByRole("button").allTextContents(), purposes.slice(0, count));
    assert.equal(await question.locator("img, a, script").count(), 0);
    assert.equal(await question.evaluate(el => el.scrollWidth <= el.clientWidth), true);
    assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth), true);
    assert.doesNotMatch(await dialog.innerHTML(), new RegExp(opaque(100)));
    assert.equal(await calls().then(values => values.length), 1);
    assert.equal(await button("Preview routing").evaluate(el => el === document.activeElement), true);
    const selected = count - 1;
    for (let i = 0; i <= selected; i++) {
      await page.keyboard.press("Tab");
      assert.equal(await option(i).evaluate(el => el === document.activeElement), true);
    }
    await page.keyboard.press(count === 2 ? "Space" : "Enter");
    await untilCall(1);
    await question.waitFor({ state: "detached" });
    assert.equal(await button("Preview routing").evaluate(el => el === document.activeElement), true);
    const resultCode = count === 1 ? "suggest" : count === 2 ? "wait" : "blocked";
    await answer(1, { advice: resultCode, purpose: purposes[selected] });
    await delivery.getByText("Selected purpose", { exact: true }).waitFor();
    await delivery.getByText(purposes[selected], { exact: true }).waitFor();
    await delivery.getByText(count === 1 ? /One open discussion matches/ : count === 2 ? /discussion.*is busy/ : /needs attention/).waitFor();
    assert.equal(await delivery.locator("img, a, script").count(), 0);
    assert.deepEqual(await calls(), [
      { instance: 0, request: preview() },
      { instance: 0, request: preview(), answer: { choice: result.choices[selected].choice } },
    ]);
    assert.equal(await requests(), 3);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await page.waitForFunction(() => document.activeElement?.textContent === "Saved comments");
  });
}

test("refresh, new selection and late answers discard older comparisons", async t => {
  const { delivery, press, question, option, calls, requests, answer, untilCall, select, check, compare } = await start(t);
  await check(2);
  await compare(0);
  await answer(0, offer(2));
  await option(0).press("Enter");
  await untilCall(1);
  await check(3, status(2), "Refresh delivery");
  await compare(2, 2);
  await answer(2, offer(2, 200));
  await question.waitFor();
  await answer(1, { advice: "suggest", purpose: markup });
  await option(1).press("Enter");
  await untilCall(3);
  assert.deepEqual((await calls())[3], { instance: 1, request: preview(2), answer: { choice: opaque(201) } });
  await answer(3, { advice: "stale-choice" });
  await delivery.getByText(/This choice expired/).waitFor();
  assert.equal(await question.count(), 0);
  assert.equal(await delivery.getByText("Selected purpose").count(), 0);

  await compare(4, 2);
  await press("Back to recent comments");
  await select(4);
  await answer(4, offer(8, 300));
  await check(5, status(2));
  await compare(5, 2);
  await answer(5, offer(1, 400));
  await question.waitFor();
  assert.equal(await question.getByRole("button").count(), 1);
  await press("Hide delivery check");
  await delivery.waitFor({ state: "detached" });
  assert.equal(await requests(), 6);
});

test("filing edits keep the draft and require a new routing comparison", async t => {
  const { dialog, press, question, answer, check, compare, page, requests } = await start(t);
  const review = {
    status: "review", eventId, current: { revision: 1, target, recordedAt, disposition: "request", reason: null, outcome: null },
    choices: { eventId, status: "suggestion", partial: false, reason: "linked-name", candidates: [
      { ...importVideo, revision: 1, match: "name", placement: "consistent", link: "verified" },
    ] },
    options: [
      { action: "file", target, expectedRevision: 1, changeId: opaque(1), reviewRef: "a".repeat(180) },
      { action: "unfile", target: null, expectedRevision: 1, changeId: opaque(2), reviewRef: "b".repeat(180) },
    ],
  } satisfies LibraryAssociationReview;
  const draft = dialog.getByRole("textbox", { name: "Intended result (optional)" });
  async function openFiling(index: number) {
    await press("Review filing");
    await call(page, index, filing, { action: "review", compare: true, eventId });
    await reply(page, index, 200, associationReviewFor(eventId).parse(review));
    await draft.waitFor();
  }
  await openFiling(2);
  await draft.fill("Keep the private draft.");
  await press("Back to features");
  await check(3);
  await compare(0);
  await answer(0, offer(2));
  await question.waitFor();
  await openFiling(4);
  assert.equal(await draft.inputValue(), "Keep the private draft.");
  assert.equal(await question.count(), 0);
  await draft.fill("Keep the edited private draft.");
  await press("Back to features");
  assert.equal(await question.count(), 0);
  await check(5, status(), "Refresh delivery");
  await compare(1);
  await answer(1, { advice: "history-unknown" });
  await dialog.getByText("DearBuild cannot verify whether this comment was sent before.").waitFor();
  await dialog.getByText("Check delivery first.").waitFor();
  await openFiling(6);
  assert.equal(await draft.inputValue(), "Keep the edited private draft.");
  assert.equal(await requests(), 7);
});

test("an earlier attempt supersedes a choice and keeps the original classification", async t => {
  const { page, delivery, question, option, check, compare, answer, untilCall, press, calls } = await start(t);
  await check(2, status(2));
  await compare(0, 2);
  await answer(0, offer(1));
  await option(0).press("Enter");
  await untilCall(1);
  await answer(1, { advice: "delivery" });
  const attempt = { state: "possible-send", classificationRevision: 1, relation: "superseded", sequence: 1 } as const;
  await call(page, 3, memory, preview(2));
  await reply(page, 3, 200, { eventId, classificationRevision: 2, advice: "delivery", delivery: attempt });
  await delivery.getByText(/applies only to earlier classification 1.*may have been sent/).waitFor();
  await delivery.getByText("Check the delivery evidence first. A correction cannot cancel an earlier attempt.").waitFor();
  assert.equal(await question.count(), 0);
  assert.equal(await delivery.getByText("Selected purpose").count(), 0);
  await press("Preview routing");
  await call(page, 4, memory, preview(2));
  await reply(page, 4, 200, { eventId, classificationRevision: 2, advice: "delivery", delivery: attempt });
  await delivery.getByText(/applies only to earlier classification 1.*may have been sent/).waitFor();
  assert.equal((await calls()).length, 2);
});

test("changed, busy, malformed and missing results clear the choice", async t => {
  const { dialog, delivery, question, button, option, check, compare, answer, untilCall } = await start(t);
  await check(2);
  for (const [i, response] of ["changed", "busy", { ...offer(1), threadId: "private" }, null].entries()) {
    if (i) await check(i + 2, status(), "Refresh delivery");
    await compare(i * 2);
    await answer(i * 2, offer(1, 100 + i));
    await option(0).press("Enter");
    await untilCall(i * 2 + 1);
    await answer(i * 2 + 1, response);
    assert.equal(await question.count(), 0);
    if (response === null) {
      await dialog.getByText("This saved comment is unavailable.").waitFor();
      assert.equal(await delivery.count(), 0);
    } else {
      await delivery.getByRole("alert").filter({
        hasText: typeof response === "string" ? /Review the filing and refresh delivery/ : /Routing advice is unavailable/,
      }).waitFor();
      assert.equal(await button("Preview routing").isDisabled(), true);
    }
  }
});

test("late adapter denial closes the private view", async t => {
  const { page, press, select, check, compare, answer, option, untilCall } = await start(t);
  await check(2);
  await compare(0);
  await answer(0, offer(1));
  await option(0).press("Enter");
  await untilCall(1);
  await press("Back to recent comments");
  await select(3);
  await answer(1, undefined, 403);
  await denied(page);
});

for (const result of ["queued","held","lost","revoked"]) {
  test("a separate confirmation queues only a reference · " + result, async t => {
    const { page, delivery, press, option, calls, answer, untilCall, check, compare } = await start(t,390);
    await check(2);
    await compare(0);
    await answer(0,offer(2));
    await option(1).press("Enter");
    await untilCall(1);
    const confirmation=opaque(500);
    await answer(1,{advice:"suggest",purpose:purposes[1],confirmation});
    await delivery.getByText(/comment and goal stay private/).waitFor();
    assert.equal((await calls()).length,2);
    assert.ok(!(await delivery.innerHTML()).includes(confirmation));
    await press("Confirm and queue reference");
    await untilCall(2);
    assert.deepEqual((await calls())[2],{instance:0, request:preview(),approval:{action:"confirm-reference",confirmation}});
    await answer(2,result,result==="lost"?503:result==="revoked"?403:undefined);
    if(result==="revoked") return denied(page);
    await delivery.getByText(result==="lost"?/reply unavailable/:result==="held"?/did not queue/:/Delivery is not confirmed/).waitFor();
    assert.equal(await delivery.getByText("Confirm and queue reference").count(),0);
    await check(3,status(2),"Refresh delivery");
    assert.equal((await calls()).length,3);
  });
}

for (const [width,pilot,scenario] of [
  [390,true,"lost"], [1440,false,"lost"], [1440,true,"lost"],
  [390,true,"cancel wait"], [1440,true,"lost wait"], [390,true,"denied wait"],
  [390,true,"queued"], [390,true,"refresh first"], [1440,false,"revoked"],
  [390,true,"disagree"], [1440,true,"unavailable"], [390,true,"close"],
  [390,true,"manual disagreement"], [1440,true,"manual wrong filing"], [390,true,"manual wrong attempt"],
  [390,true,"manual held"], [390,true,"manual rejection"],
] as const) test(`owner checks one reference without sending again · ${scenario} at ${width}px pilot=${pilot}`,async t=>{
  const {page}=await open(t,{width});
  const press=(name:string)=>page.getByRole("button",{name,exact:true}).press("Enter");
  const dialog=page.getByRole("dialog",{name:"Saved comments"});
  const delivery=dialog.getByRole("region",{name:"Delivery check"});
  const input=preview();
  const choice=opaque(5),confirmation=opaque(6),purpose="Retain my chapters";
  const request={action:"read-review-note-routing",eventId};
  async function send(index:number,command:unknown){
    await call(page,index,filing,command);
    const headers=await page.evaluate(i=>window.dearBuildFixture.calls[i].headers,index);
    assert.equal(headers["x-dearbuild-routing"],"v1");
  }
  await call(page,0);
  await reply(page,0,200,pilot ? {mode:"lookup-only",products:[],conditionalRouting:true,
    savedComments:true,commentFiling:true,commentRouting:true} : {control:null,nodes:[],edges:[],jobs:[],conditionalRouting:true});
  await press("Saved comments");
  await call(page,1,memory,{action:"recent-review-notes"});
  await reply(page,1,200,recent);
  await dialog.getByRole("button",{name:/^Add source in the Library header/}).press("Enter");
  await call(page,2,memory,{action:"read-review-note",eventId});
  await reply(page,2,200,original);
  await press("Check delivery");
  await call(page,3,memory,request);
  await reply(page,3,200,status());
  await delivery.getByText("Current assignment at last check").waitFor();
  await press("Preview routing");
  await send(4,{operation:"compare",input});
  await reply(page,4,200,{advice:"outcome",choices:[{choice,purpose}]});
  await press(purpose);
  await send(5,{operation:"choose",input,answer:{choice}});
  if (scenario==="cancel wait" || scenario==="lost wait" || scenario==="denied wait") {
    const reservation=opaque(7),id=opaque(8);
    await reply(page,5,200,{advice:"wait",purpose,recheck:opaque(9),reservation});
    await delivery.getByText(/even after you leave/).waitFor();
    assert.equal(await page.evaluate(()=>window.dearBuildFixture.calls.length),6);
    await press("Queue when free");
    await send(6,{operation:"defer",input,answer:{reservation}});
    const queued={advice:"deferred",revision:1,id,until:Date.now()+600000};
    let index=7;
    if (scenario==="lost wait") {
      await page.evaluate(()=>window.dearBuildFixture.disconnect(6));
      await delivery.getByText(/Queue status unknown/).waitFor();
      await press("Refresh delivery");
      await call(page,index,memory,request);
      await reply(page,index++,200,{...status(),queue:{state:"waiting",revision:1,until:queued.until}});
      await delivery.getByText(/Preview routing to cancel/).waitFor();
      await delivery.getByText("Current assignment at last check").waitFor();
      await press("Preview routing");
      await send(index,{operation:"compare",input});
      await reply(page,index++,200,queued);
    } else await reply(page,6,200,queued);
    await delivery.getByText(/Filing change 1/).waitFor();
    assert.equal(await delivery.getByText("Queue when free").count(),0);
    await press("Cancel queued reference");
    await send(index,{operation:"cancel-wait",input,id});
    if (scenario==="denied wait") {
      await reply(page,index,403,null);
      await page.getByRole("alert").getByText("DearBuild access denied").waitFor();
      await page.waitForFunction(()=>document.activeElement?.textContent==="Reload DearBuild");
      assert.equal(await dialog.count(),0);
      assert.equal(await page.getByRole("navigation").count(),0);
      assert.equal(await page.getByRole("button",{name:"Cancel queued reference"}).count(),0);
      assert.ok(!(await page.locator("body").innerText()).includes(note.comment.trim()));
      return;
    }
    await reply(page,index,200,"cancelled");
    await delivery.getByText(/Queue cancelled/).waitFor();
    assert.equal(await page.evaluate(()=>window.dearBuildFixture.calls.length),index+1);
    return;
  }
  await reply(page,5,200,{advice:"suggest",purpose,confirmation});
  await press("Confirm and queue reference");
  await send(6,{operation:"confirm",input,answer:{action:"confirm-reference",confirmation}});
  if(scenario==="queued") await reply(page,6,200,"queued");
  else await page.evaluate(()=>window.dearBuildFixture.disconnect(6));
  const old={classificationRevision:1,relation:"superseded",sequence:1};
  let index=7;
  await send(index,{operation:"recover",eventId});
  await delivery.getByText(/Checking the delivery receipt/).waitFor();
  if(scenario==="close"){
    await press("Hide delivery check");
    await reply(page,index,200,"confirmed");
    assert.equal(await delivery.count(),0);
    assert.equal(await page.evaluate(()=>window.dearBuildFixture.calls.length),index+1);
    return;
  }
  const manual=scenario.startsWith("manual ");
  if(scenario==="refresh first" || scenario==="unavailable" || manual){
    if(scenario==="unavailable") await page.evaluate(i=>window.dearBuildFixture.disconnect(i),index++);
    else await reply(page,index++,200,"held");
    await delivery.getByText(/Confirmation reply unavailable/).waitFor();
    await press("Refresh delivery");
    await call(page,index,memory,request);
    await reply(page,index++,200,{...status(2),delivery:{state:"possible-send",...old}});
    await press("Find receipt");
    await send(index,{operation:"recover",eventId});
  }
  assert.equal(await page.getByRole("button",{name:"Hide delivery check"}).evaluate(el=>el===document.activeElement),true);
  if (scenario==="revoked") {
    await reply(page,index,403,null);
    return denied(page);
  }
  if(scenario==="manual held"){
    await reply(page,index++,200,"held");
    await delivery.getByText(/Could not verify the receipt/).waitFor({timeout:2000});
    assert.equal(await page.evaluate(()=>window.dearBuildFixture.calls.length),index);
    return;
  }
  await reply(page,index++,200,scenario==="manual disagreement" || scenario==="manual rejection"?"rejected":"confirmed");
  await call(page,index,memory,request);
  assert.equal(await delivery.getByText(/Delivery was confirmed/).count(),0);
  if(manual){
    const changed=scenario==="manual wrong filing" ? {...old,classificationRevision:2,relation:"current"} :
      scenario==="manual wrong attempt" ? {...old,sequence:2} : old;
    await reply(page,index++,200,{...status(2),delivery:{state:scenario==="manual rejection"?"verified-rejection":"confirmed",...changed}});
    await delivery.getByText(/The destination rejected|Could not verify the receipt|Delivery was confirmed/).waitFor({timeout:2000});
    assert.doesNotMatch(await delivery.innerText(),/Delivery was confirmed/);
    assert.match(await delivery.innerText(),scenario==="manual rejection"?/earlier classification 1.*The destination rejected/:/Could not verify the receipt/);
    assert.equal(await page.evaluate(()=>window.dearBuildFixture.calls.length),index);
    return;
  }
  if(scenario==="disagree"){
    await reply(page,index,200,{...status(2),delivery:{state:"verified-rejection",...old}});
    await delivery.getByRole("button",{name:"Find receipt"}).waitFor();
    assert.equal(await delivery.getByText(/Delivery was confirmed/).count(),0);
    assert.equal(await page.evaluate(()=>window.dearBuildFixture.calls.length),index+1);
    return;
  }
  await reply(page,index,200,{...status(2),delivery:{state:"confirmed",...old}});
  await delivery.getByText(/earlier classification 1.*Delivery was confirmed/).waitFor();
  assert.equal(await delivery.getByRole("button",{name:"Find receipt"}).count(),0);
  assert.equal(await page.evaluate(()=>window.dearBuildFixture.calls.length),index+1);
});

test("watch only the chosen busy purpose until a fresh confirmation is available", async t=>{
  const {page,press,option,calls,answer,untilCall,check,compare,button}=await start(t,390);
  await page.clock.install();
  await check(2);
  await compare(0);
  await answer(0,offer(2));
  await option(1).press("Enter");
  await untilCall(1);
  const wait={advice:"wait",purpose:purposes[1],recheck:opaque(707)};
  await answer(1,wait);
  await button("Watch for availability").waitFor();
  await page.clock.fastForward(16000);
  assert.equal((await calls()).length,2);
  await press("Watch for availability");
  await press("Stop checking");
  await page.clock.fastForward(16000);
  assert.equal((await calls()).length,2);
  await press("Watch for availability");
  await page.clock.fastForward(15000);
  await untilCall(2);
  assert.deepEqual((await calls())[2],{instance:0,request:preview(),answer:{choice:wait.recheck}});
  await page.clock.fastForward(16000);
  assert.equal((await calls()).length,3);
  const recheck=opaque(708);
  await answer(2,{...wait,recheck});
  await button("Stop checking").waitFor();
  await page.clock.fastForward(15000);
  await untilCall(3);
  assert.deepEqual((await calls())[3],{instance:0,request:preview(),answer:{choice:recheck}});
  await answer(3,{advice:"suggest",purpose:wait.purpose,confirmation:opaque(709)});
  await button("Confirm and queue reference").waitFor();
  await page.clock.fastForward(45000);
  assert.equal((await calls()).length,4);
  assert.equal(await button("Stop checking").count(),0);
});

test("watching stops on a visibility change and rejects a different purpose", async t=>{
  const {page,press,option,calls,answer,untilCall,check,compare,button,delivery}=await start(t);
  await page.clock.install();
  await check(2);
  await compare(0);
  await answer(0,offer(2));
  await option(1).press("Enter");
  await untilCall(1);
  await answer(1,{advice:"wait",purpose:purposes[1],recheck:opaque(701)});
  await press("Watch for availability");
  await button("Stop checking").waitFor();
  await page.evaluate(()=>document.dispatchEvent(new Event("visibilitychange")));
  await button("Watch for availability").waitFor();
  await page.clock.fastForward(18000);
  assert.equal((await calls()).length,2);
  await press("Watch for availability");
  await page.clock.fastForward(15000);
  await untilCall(2);
  await answer(2,{advice:"suggest",purpose:purposes[0],confirmation:opaque(702)});
  await delivery.getByRole("alert").filter({hasText:/Routing advice is unavailable/}).waitFor();
  assert.equal(await button("Confirm and queue reference").count(),0);
  await page.clock.fastForward(200000);
  assert.equal((await calls()).length,3);
});
