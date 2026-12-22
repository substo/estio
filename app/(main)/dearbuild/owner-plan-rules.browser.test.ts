import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { reportText, type Report } from "@/lib/build/chat-task";
import { taskWorkspace } from "./owner-task.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const head = "b".repeat(40);
const result: Report = {
  ok:true, what:"Update the import form", why:"Preserve notes", how:"Check for an existing URL", checks:"Try two imports",
  steps:[{title:"Check duplicates",difficulty:"easy"}],
  modelPlan:{steps:[{route:"sol-low",reason:"One change",delegate:false}],
    verify:{route:"sol-high",reason:"Check two sizes"}},
};

test("A correction reaches the same planning thread after read-only comparison on Home and Chats",
  {skip:!bin,timeout:90000}, async t => {
  const {session,relay,poll,db,prepare}=await taskWorkspace(t,bin!);
  process.env.DEARBUILD_OWNER_PRODUCT_RULES_ENABLED="1";
  await relay(poll);
  const target={subjectId:"pilot-20261220-studio-source-import",kind:"feature",app:"estio",nodeRevision:1};
  async function rule(text:string,reason:string,previous?:{text:string;reason:string;recordId:string;revision:number}) {
    const draft={requestId:randomUUID(),target,name:"Import video",kind:"decision",text,reason,replaces:previous ?? null};
    const review=await prepare({action:"review-rule",draft});
    assert.equal(review.status,200);
    const {version}=await review.json();
    const response=await prepare({action:"approve-rule",draft,version});
    assert.equal(response.status,200);
    const {recordId,revision}=await response.json();
    return {text,reason,recordId,revision};
  }
  const first=await rule("Record each URL twice.","Preserve each attempt.");
  const {page}=await session(390);
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await button("Product").click();
  await page.getByRole("combobox",{name:"Edition",exact:true}).selectOption("estio");
  await page.getByRole("button",{name:/^Import video/}).first().press("Enter");
  await button("Ask AI about this").press("Enter");
  const question=page.getByRole("textbox",{name:"Question",exact:true});
  await question.fill("Improve the URL import form");
  await page.getByRole("combobox",{name:"Task mode"}).selectOption("review");
  await button("Create plan").press("Enter");
  await page.getByText("Waiting for the Mac…").waitFor();
  async function finishPlan(expected:string) {
    const turn=await relay(poll);
    const ticket={id:turn.id,claim:turn.claim,thread:"rules-thread"};
    const {prompt}=await relay({...ticket,action:"release"});
    assert.ok(prompt.includes(expected));
    if (expected !== first.text) assert.ok(!prompt.includes(first.text));
    await relay({...ticket,action:"finish",run:"run-"+turn.id,answer:reportText(result),completion:{head,result}});
    return turn;
  }
  const original=await finishPlan(first.text);
  await page.clock.runFor(3500);
  await button("Approve plan and models").waitFor();
  const next=await rule("Reuse the saved source.","Keep human notes intact.",first);
  await question.fill("Another request");
  await button("Approve plan and models").click();
  const compare=button("Compare approved rules");
  const details=page.getByRole("region",{name:"Plan rule comparison"});
  await compare.press("Enter");
  await details.getByText("Revised decision · Estio").waitFor();
  await details.getByText(first.text,{exact:true}).waitFor();
  await details.getByText(next.text,{exact:true}).waitFor();
  await details.getByText("Reason · "+next.reason).waitFor();
  await button("Earlier decision · revision 2").click();
  await details.getByText("Superseded by revision 4").waitFor();
  await button("Close history").press("Enter");
  await page.waitForFunction(()=>document.activeElement?.textContent==="Earlier decision · revision 2");
  await button("Source feedback · revision 1").click();
  await details.getByText("Original feedback · recorded · revision 1").waitFor();
  await button("Close history").click();
  assert.equal(await button("Approve plan and models").count(),0);
  assert.equal(await question.inputValue(),"Another request");
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert.equal(await db.buildChatTurn.count(),1);
  assert.equal(await relay(poll),null);

  const third=await rule(next.text,"A new reason from the project owner.",next);
  await button("Check rules again").click();
  await details.getByText("Reason · "+third.reason,{exact:true}).waitFor();
  await details.getByText(first.text,{exact:true}).waitFor();
  assert.equal(await details.getByText(next.text,{exact:true}).count(),1);
  assert.equal(await details.getByText("Reason · "+next.reason).count(),0);
  await button("Close comparison").click();
  await button("Continue in Chats").click();
  await page.setViewportSize({width:1440,height:900});
  await compare.click();
  await details.getByText("Reason · "+third.reason).waitFor();
  await button("Current decision · revision 6").press("Enter");
  await details.getByText("Decision · accepted · revision 6").waitFor();
  await button("Close history").click();
  await button("Close comparison").click();
  assert.equal(await db.buildMemoryEvent.count(),9);
  assert.equal(await db.buildChatTurn.count(),1);
  assert.equal(await relay(poll),null);
  await button("Update plan").click();
  await page.getByText("Waiting for the Mac…").waitFor();
  const fresh=await finishPlan(third.reason);
  assert.equal(fresh.conversation,original.conversation);
  assert.deepEqual(fresh.prior,{thread:"rules-thread",run:"run-"+original.id});
  await page.clock.runFor(3500);
  await button("Approve plan and models").waitFor();
  assert.equal(await compare.count(),0);
  assert.equal(await db.buildJob.count(),0);
  // A rule written at the plan is a separate approval. The previous
  // model plan becomes stale as soon as the receipt closes.
  await button("Add decision or goal").press("Enter");
  const area=page.getByRole("dialog");
  await area.getByText(/This rule applies to future tasks/).waitFor();
  await area.getByLabel("Entry type").selectOption("goal");
  const goal="Keep import history easy to find.";
  assert.equal(await area.getByLabel("Your goal").inputValue(),"");
  await area.getByLabel("Your goal").fill(goal);
  await area.getByLabel("Your reason").fill("Help the team identify existing sources.");
  await button("Review goal").click();
  assert.equal(await db.buildMemoryEvent.count(),9);
  await button("Approve goal").click();
  await button("Done").click();
  await button("Update plan").waitFor();
  assert.equal(await button("Approve plan and models").count(),0);
  assert.equal(await button("Add decision or goal").count(),0);
  assert.equal(await db.buildMemoryEvent.count(),12);
  assert.equal(await db.buildChatTurn.count(),2);
  assert.equal(await relay(poll),null);
  await compare.click();
  await details.getByText(goal,{exact:true}).waitFor();
  await button("Close comparison").click();
  await button("Update plan").click();
  await page.getByText("Waiting for the Mac…").waitFor();
  const revised=await finishPlan(goal);
  assert.equal(revised.conversation,original.conversation);
  assert.deepEqual(revised.prior,{thread:"rules-thread",run:"run-"+fresh.id});
  await page.clock.runFor(3500);
  await button("Approve plan and models").waitFor();
  assert.equal(await relay(poll),null);
  await rule(third.text,"A later correction.",third);
  await button("Refresh task").click();
  await compare.click();
  await details.getByText("Wording unchanged.").waitFor();
  await details.getByText("Reason · A later correction.").waitFor();
  assert.equal(await details.getByText(third.text,{exact:true}).count(),1);
  await button("Close comparison").click();
  let unblock!: () => void;
  const paused = new Promise<void>(resolve => { unblock=resolve; });
  await page.route("**/api/build/product-memory",async route => {
    await paused;
    await route.fulfill({status:403,json:{error:"Forbidden"}});
  });
  const request = page.waitForRequest("**/api/build/product-memory");
  await compare.click();
  await request;
  await button("Close comparison").click();
  unblock();
  await page.getByText("DearBuild access denied",{exact:true}).waitFor();
  assert.equal(await page.getByText(third.reason).count(),0);
  assert.equal(await button("Approve plan and models").count(),0);
  assert.equal(await db.buildChatTurn.count(),3);
  assert.equal(await relay(poll),null);
});
