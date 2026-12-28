import test from "node:test";
import assert from "node:assert/strict";
import { reportText, type Report } from "@/lib/build/chat-task";
import { taskWorkspace } from "./owner-task.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const head = "b".repeat(40);
const result: Report = {
  ok:true, what:"Show a clear title", why:"Keep the page readable", how:"Adjust heading", checks:"Check on phone",
  steps:[{title:"Change the heading",difficulty:"easy"}],
  modelPlan:{steps:[{route:"sol-low",reason:"One change",delegate:false}],
    verify:{route:"sol-high",reason:"Check two sizes"}},
};

test("Home and Chats recover from a changed product, a second device and a dropped approval check", {skip:!bin}, async t => {
  const {session,relay,poll,sql,db,post} = await taskWorkspace(t,bin!);
  await relay(poll);
  const {page} = await session(1440);
  const button = (name:string) => page.getByRole("button",{name,exact:true});
  const question = page.getByRole("textbox",{name:"Question",exact:true});
  const approve = button("Approve plan and models");
  async function plan(name:string) {
    await question.fill(name);
    await page.getByRole("combobox",{name:"Task mode"}).selectOption("review");
    await button("Create plan").press("Enter");
    await page.getByText("Waiting for the Mac…").waitFor();
    const turn = await relay(poll);
    const ticket = {id:turn.id,claim:turn.claim,thread:"private-thread-"+turn.id};
    await relay({...ticket,action:"release"});
    await relay({...ticket,action:"finish",run:"run-"+turn.id,answer:reportText(result),completion:{head,result}});
    await page.clock.runFor(3500);
    await approve.waitFor();
    return turn;
  }

  await button("Product").click();
  await page.getByRole("combobox",{name:"Edition",exact:true}).selectOption("estio");
  await page.getByRole("button",{name:/^Import video/}).first().press("Enter");
  await button("Ask AI about this").press("Enter");
  const original = await plan("Improve the import heading.");
  const product = "pilot-20261220-studio-source-import";
  assert.equal((await db.buildChatTurn.findUniqueOrThrow({where:{id:original.id}})).productId,product);
  sql("-c",`UPDATE "BuildNode" SET revision=2, spec=jsonb_set(spec,'{name}','"Save video"') WHERE id='${product}'`);
  await question.fill("Keep my pending question");
  await approve.click();
  const outdated = page.getByText(/The original Product revision is no longer current/);
  await outdated.waitFor();
  assert.equal(await approve.count(),0);
  assert.equal(await button("Request changes").count(),0);
  assert.equal(await button("Update plan").count(),0);
  assert.equal(await question.inputValue(),"Keep my pending question");
  assert.equal(await relay(poll),null);
  const legacy = await (await post({action:"read", threadId:original.conversation},"v3")).json();
  assert.ok(!("productOutdated" in legacy.thread));
  await button("Continue in Chats").click();
  await outdated.waitFor();
  assert.equal(await approve.count(),0);
  await button("Decline outdated plan").waitFor();
  await button("Home").click();
  assert.equal(await question.inputValue(),"Keep my pending question");
  await button("Refresh Product").press("Enter");
  await page.getByText("Review updated product",{exact:true}).press("Enter");
  await page.getByText("Current · Save video · revision 2").waitFor();
  assert.equal(await button("Replan with revision 2").isEnabled(),true);
  assert.equal(await question.inputValue(),"Keep my pending question");
  assert.equal(await relay(poll),null);
  let declined = 0;
  // Drop only the response after the real handler has committed.
  await page.route("**/api/build/owner-chat", async route => {
    if (route.request().postDataJSON().action !== "decline") return route.fallback();
    ++declined;
    const body = route.request().postDataJSON();
    assert.equal(body.turnId,original.id);
    assert.equal((await post(body,"v3")).status,200);
    await route.abort("connectionreset");
  });
  await button("Decline outdated plan").press("Enter");
  await page.getByText("Plan declined. No changes started.").waitFor();
  assert.equal(await button("Decline outdated plan").count(),0);
  assert.equal(declined,1);
  assert.equal(await relay(poll),null);
  assert.equal(await question.inputValue(),"Keep my pending question");
  await button("Refresh Product").press("Enter");
  await button("Open in Product · Save video").waitFor();
  assert.equal(await question.inputValue(),"Keep my pending question");
  assert.equal(await button("Remove product context: Save video").count(),0);
  await button("Open in Product · Save video").press("Enter");
  await page.getByRole("heading",{name:"Save video",exact:true}).waitFor();
  await button("Home").click();
  assert.equal(await question.inputValue(),"Keep my pending question");
  assert.equal(await button("Remove product context: Save video").count(),0);

  const task = await plan("Improve the Settings heading.");
  const phone = (await session(390)).page;
  await phone.getByRole("button",{name:"Chats",exact:true}).click();
  await phone.getByRole("button",{name:/Improve the Settings heading/}).first().click();
  const phoneApprove = phone.getByRole("button",{name:"Approve plan and models"});
  await phoneApprove.waitFor();
  await phoneApprove.click();
  await phone.getByText("Waiting for the Mac…").waitFor();
  const before = await db.buildChatTurn.findMany({where:{threadId:task.conversation},orderBy:{ordinal:"asc"}});
  assert.equal(before.length,2);

  // The competing approval reaches the real handler. Lose only the first
  // read after its conflict. The recovery button must make a read, not a send.
  const calls:string[] = [];
  let drop = true;
  await page.route("**/api/build/owner-chat", async route => {
    const {action,threadId} = route.request().postDataJSON();
    if (threadId===task.conversation) {
      calls.push(action);
      if (action==="read" && drop) {
        drop = false;
        return route.abort("connectionreset");
      }
    }
    await route.fallback();
  });
  await approve.click();
  await button("Check task status").waitFor();
  assert.ok(await approve.isDisabled());
  await button("Check task status").press("Enter");
  await page.getByText(/This task already changed/).waitFor();
  await page.getByText("Waiting for the Mac…").waitFor();
  assert.equal(await approve.count(),0);
  assert.deepEqual(calls,["send","read","read"]);
  assert.deepEqual(await db.buildChatTurn.findMany({where:{threadId:task.conversation},orderBy:{ordinal:"asc"}}),before);
  const edit = await relay(poll);
  assert.equal(edit.id,before[1].id);
  assert.equal(edit.workflow.stage,"implement");
});
