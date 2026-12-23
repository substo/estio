import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { defaults, reportText, type Report } from "@/lib/build/chat-task";
import { taskWorkspace } from "./owner-task.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const prompt = "https://estio.co/admin/platform\nMake the overview work on phones.";
const head = "b".repeat(40);
const result: Report = {
  ok: true, what: "Mobile overview", why: "Readability", how: "Stack columns", checks: "Check at 390px",
  steps: [{ title: "Use cards", difficulty: "easy" }],
  modelPlan: { steps: [{ route: "sol-low", reason: "CSS only", delegate: false }],
    verify: { route: "sol-high", reason: "Check both layouts" } },
};
function plan(model: string, automatic = false) {
  return { action: "send", threadId: randomUUID(), turnId: randomUUID(), previous: null, model,
    app: "estio", product: null, question: prompt, task: { stage: "plan", planner: true,
      options: { execution: "adaptive", models: defaults, mode: automatic ? "auto" : "review", push: automatic } } };
}

test("Two owner windows can start only one copy of an open task", { skip: !bin }, async t => {
  const { session, post, relay, poll, plannerModel:model, model:chatModel, db, sql, blocked } = await taskWorkspace(t, bin!);
  await relay(poll);
  const a = plan(model), b = { ...plan(model), question: "  " + prompt.replace("\n","\r\n") + "\n" };
  const responses = await Promise.all([post(a, "v2"), post(b, "v2")]);
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
  const first = responses[0].status === 200 ? a : b;
  const second = first === a ? b : a;
  const conflict = await responses.find(r => r.status === 409)!.json();
  assert.deepEqual(conflict, { error: "existing-task", attempt: second.turnId, threadId: first.threadId,
    firstTurn: first.turnId, app: "estio", product: null, mode: "review" });
  assert.equal((await post(first, "v2")).status, 200);
  assert.equal((await post({ ...first, question: "A different question" }, "v2")).status, 409);
  assert.equal(await db.buildChatTurn.count(), 1);
  const turn = await relay(poll);
  assert.equal(turn.id, first.turnId);
  const ticket = {id: turn.id, claim: turn.claim, thread: "private-task-destination"};
  await relay({ ...ticket, action: "release" });
  assert.equal((await post(plan(model, true), "v2")).status, 409);
  await relay({ ...ticket, action: "finish", run: "private-task-run",
    answer: reportText(result), completion: { head, result } });
  const legacy = await post(plan(model));
  assert.equal(legacy.status, 409);
  assert.deepEqual(await legacy.json(), {error:"Ask AI unavailable"});
  for (const width of [390, 1440]) await t.test("Open the first plan at " + width, async () => {
    const {page} = await session(width);
    const button = (name:string) => page.getByRole("button", {name, exact:true});
    const draft = page.getByRole("textbox",{name:"Question",exact:true});
    await draft.fill(prompt);
    await page.getByRole("combobox",{name:"Task mode"}).selectOption("auto");
    await button("Start autonomous task").click();
    await page.getByText(/This Estio request already exists\. It started in Review plan/).waitFor();
    assert.equal(await draft.inputValue(),prompt);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await button("Open existing task").press("Enter");
    await button("Approve plan and models").waitFor();
    assert.equal(await db.buildChatTurn.count(),1);
    await button("Home").click();
    assert.equal(await draft.inputValue(),prompt);
    await page.close();
  });
  assert.equal(await relay(poll),null);
  assert.equal((await post({action:"decline",threadId:first.threadId,turnId:first.turnId,head},"v2")).status,200);
  const renewed = plan(model);
  const identical = await Promise.all([post(renewed, "v2"),post(renewed, "v2")]);
  assert.deepEqual(identical.map(r => r.status),[200,200]);
  assert.equal(await db.buildChatTurn.count(),2);
  // Preserve case and internal spacing. Do not mix other editions, products, or Ask only.
  for (const distinct of [
    {...plan(model),question:prompt.replace("phones","Phones")},
    {...plan(model),question:prompt.replace("on phones","on  phones")},
    {...plan(model),app:"substo"},
    {...plan(model),product:{id:"pilot-20261220-studio-source-import",revision:1}},
    {...plan(chatModel),task:undefined},
  ]) assert.equal((await post(distinct,"v2")).status,200);
  assert.equal(await db.buildChatTurn.count(),7);
  sql("-c", 'UPDATE "BuildProjectMember" SET "reviewVersion"=gen_random_uuid()');
  assert.equal((await post(plan(model),"v2")).status,200);
  sql("-c", `UPDATE "BuildChatTurn" SET status='blocked' WHERE status='queued'`);
  await t.test("A Mac claim in progress takes precedence over the queue timeout", async () => {
    const where={ownerVersion:(await db.buildProjectMember.findFirstOrThrow()).reviewVersion};
    const request = () => ({ ...plan(model), question: "Adapt the settings page" });
    await relay(poll);
    const first=request();
    assert.equal((await post(first,"v2")).status,200);
    sql("-c", `UPDATE "BuildChatTurn" SET created=clock_timestamp()-interval '121 seconds' WHERE id='${first.turnId}'`);
    // Simulate a Mac poll that acquired the row before expiry. Hold the
    // transaction past the deadline so another device still sees "queued".
    const response=await blocked(async tx=>{
      await tx.$executeRaw`UPDATE "BuildChatTurn" SET status='sending',claim=gen_random_uuid()
        WHERE id=${first.turnId}::uuid`;
    },()=>post(request(),"v2"),async()=>{});
    assert.equal(response.status,409);
    assert.equal((await response.json()).threadId,first.threadId);
    assert.equal(await db.buildChatTurn.count({where}),2);
    const claimed=await db.buildChatTurn.findFirstOrThrow({where:{id:first.turnId}});
    await relay({action:"stop",id:claimed.id,claim:claimed.claim});
    // No prompt left the relay. Starting a new plan is safe after this stop.
    const second=request();
    assert.equal((await post(second,"v2")).status,200);
    const {id,claim}=await relay(poll);
    assert.equal(id,second.turnId);
    await relay({action:"release",id,claim,thread:"uncertain-task"});
    await relay({action:"stop",id,claim});
    const retry=await post(request(),"v2");
    assert.equal(retry.status,409);
    assert.equal((await retry.json()).threadId,second.threadId);
    assert.equal(await db.buildChatTurn.count({where}),3);
    assert.equal(await relay(poll),null);
  });
  const {page} = await session(390);
  await page.getByRole("combobox",{name:"Edition",exact:true}).selectOption("estio");
  await page.getByRole("combobox",{name:"Task mode"}).selectOption("review");
  await page.getByRole("textbox",{name:"Question",exact:true}).fill("Adapt the settings page");
  await page.getByRole("button",{name:"Create plan",exact:true}).click();
  const open = page.getByRole("button",{name:"Open existing task",exact:true});
  await open.waitFor();
  sql("-c", 'UPDATE "BuildProjectMember" SET "revokedAt"=now()');
  await open.press("Enter");
  await page.getByText("DearBuild access denied",{exact:true}).waitFor();
  assert.equal(await open.count(),0);
  const denied = await post(plan(model),"v2");
  assert.equal(denied.status,403);
  assert.deepEqual(await denied.json(),{error:"Ask AI unavailable"});
});
