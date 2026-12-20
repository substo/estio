import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { reviewFixture, origin } from "@/lib/build/review-authority.test.fixture";
import { randomUUID } from "node:crypto";
import { reportText, routeIds, type Report } from "@/lib/build/chat-task";
import { open } from "./offline-browser";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Plan approval, same-thread execution, verification, release gate and automatic work", { skip: !bin }, async t => {
  const { request, sql, db } = await reviewFixture(t, bin!);
  sql("-f", "prisma/migrations/20261220120000_dearbuild_owner_chat/migration.sql");
  sql("-f", "prisma/migrations/20261220130000_dearbuild_chat_tasks/migration.sql");
  sql("-c", `INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','private-admin','OWNER')`);
  const model = "gpt-6.2-sol", secret = randomBytes(32).toString("hex");
  Object.assign(process.env, {
    DEARBUILD_OWNER_LOOKUP_ONLY: "1", DEARBUILD_OWNER_PILOT_SETUP_ENABLED: "1",
    DEARBUILD_CHAT_RELAY_SECRET: secret, DEARBUILD_CHAT_MODELS: model, DEARBUILD_CHAT_TASK_MODELS: model + ",gpt-6.3-astra", DEARBUILD_CHAT_TASKS_ENABLED: "1", DEARBUILD_OWNER_CHAT_ENABLED: "1"
  });
  const catalog = await import("../../api/build/route");
  const chat = await import("../../api/build/owner-chat/route");
  const panels = await import("../../api/build/owner-panels/route");
  const setup = await import("../../api/build/pilot-setup/route");
  const worker = await import("../../api/build/chat-relay/route");
  const headers = {
    "sec-fetch-site": "same-origin", "x-forwarded-host": "estio.co", "x-forwarded-proto": "https",
    "x-forwarded-port": "443", "x-studio-tenant": null, cookie: "__session=fixture"
  };
  const prepare = (input: unknown) => setup.POST(request({ url: origin + "/api/build/pilot-setup", headers, body: JSON.stringify(input) }));
  const { digest } = await (await prepare({ action: "preview" })).json();
  assert.equal((await prepare({ action: "confirm-features", digest })).status, 200);
  async function relay(input: unknown) {
    const response = await worker.POST(new Request(origin + "/api/build/chat-relay", {
      method: "POST",
      headers: { host: "estio.co", authorization: "Bearer " + secret, "content-type": "application/json" }, body: JSON.stringify(input)
    }));
    assert.equal(response.status, 200);
    return response.json();
  }
  const poll = { action: "poll", models: [model, "gpt-6.3-astra"], routes: routeIds };
  await relay(poll);
  const routes = new Map<string, (r: Request) => Promise<Response>>([
    ["GET /api/build", catalog.GET], ["GET /api/build/owner-panels", panels.GET],
    ["POST /api/build/owner-chat", chat.POST], ["POST /api/build/pilot-setup", setup.POST],
  ]);
  const { page } = await open(t, {
    width: 390, ownerDashboard: true, search: "?pilot-setup-fixture", network: async route => {
      const incoming = route.request(), url = new URL(incoming.url());
      const handler = routes.get(incoming.method() + " " + url.pathname);
      assert.ok(handler, url.pathname);
      const response = await handler(request({ url: origin + url.pathname + url.search, method: incoming.method(), headers, body: incoming.postData() }));
      await route.fulfill({ status: response.status, body: await response.text(), contentType: "application/json" });
    }
  });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const combo = (name: string) => page.getByRole("combobox", { name, exact: true });
  const a = "a".repeat(40), b = "b".repeat(40);
  const post = (body: unknown) => chat.POST(request({ url: origin + "/api/build/owner-chat", headers, body: JSON.stringify(body) }));
  let thread = "fixture-thread", prior = "";
  async function complete(stage: string, head: string, ok = true) {
    const ticket = await relay(poll);
    assert.equal(ticket.workflow.stage, stage);
    assert.deepEqual(ticket.prior, prior ? {thread, run: prior} : null);
    const { id, claim } = ticket;
    const delivery = { id, claim, thread };
    const { prompt } = await relay({ ...delivery, action: "release" });
    assert.match(prompt, /Only this phase grants authority/);
    const result: Report = { ok, what: "Completed " + stage, why: "Benefit", how: "Method", checks: "Tests",
      steps: stage === "plan" ? [{title: "Change title", difficulty: "hard"}] : [] };
    const receipt = { ...delivery, action: "finish", run: randomUUID(), answer: reportText(result), completion: { head, result } };
    prior = receipt.run;
    await relay(receipt);
    await relay(receipt);
    return ticket;
  }
  await button("Settings").click();
  await combo("Verification").selectOption("sol-medium");
  await page.reload();
  await button("Settings").click();
  await page.waitForFunction(() => Array.from(document.querySelectorAll("select")).some(s => s.value === "sol-medium"));
  assert.equal(await combo("Verification").inputValue(), "sol-medium");
  await button("Home").click();
  await combo("Edition").selectOption("estio");
  await combo("Task mode").selectOption("review");
  await page.getByRole("textbox", { name: "Question", exact: true }).fill("Improve the example title");
  await button("Create plan").click();
  await page.getByText("Waiting for the Mac…").waitFor();
  const first = await complete("plan",a);
  assert.equal(await relay(poll), null);
  const stale = { action: "send", previous: first.id, threadId: first.conversation, turnId: randomUUID(),
    question: "Push branch · " + a.slice(0,9), app: "estio", model, product: null, task: {stage:"push",head:a} };
  assert.equal((await post(stale)).status,409);
  assert.equal((await post({...stale,task:undefined})).status,409);
  await page.clock.runFor(3500);
  await button("Continue in Chats").click();
  await button("Approve plan and implement").waitFor();
  assert.equal(await combo("Implementation model").inputValue(), "astra-high");
  await combo("Implementation model").selectOption("astra-low");
  await button("Approve plan and implement").click();
  await page.getByText("Waiting for the Mac…").waitFor();
  assert.equal((await complete("implement",b)).workflow.route,"astra-low");
  await page.clock.runFor(3500);
  await button("Verify changes").click();
  await page.getByText("Waiting for the Mac…").waitFor();
  assert.equal((await complete("verify",b)).workflow.route,"sol-medium");
  await page.clock.runFor(3500);
  await button("Push task branch").click();
  await page.getByText("Waiting for the Mac…").waitFor();
  const push = await complete("push",b);
  await page.clock.runFor(3500);
  assert.equal(await button("Request deployment").isDisabled(), true);
  assert.equal(await relay(poll), null);
  assert.equal((await post({...stale,previous:push.id,task:{stage:"ship",head:a}})).status,409);
  await page.getByRole("checkbox", { name: /I approve one guarded/ }).check();
  await button("Request deployment").click();
  await page.getByText("Waiting for the Mac…").waitFor();
  await complete("ship",b);
  await page.clock.runFor(3500);
  await button("Work").click();
  await page.getByText(/Release requested · Estio/).waitFor();
  await page.getByText("Aligned Studio headers and kept the full Ask AI plan").waitFor();
  const row = page.locator("summary").filter({hasText: "bbbbbbbbb"});
  assert.match(await row.innerText(), /Release requested · Estio/);
  assert.doesNotMatch(await row.innerText(), /Published/);
  await row.click();
  await button("Open task").waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

  await button("Home").click();
  assert.equal(await combo("Task mode").inputValue(),"ask");
  await combo("Task mode").selectOption("auto");
  await page.getByRole("checkbox", { name: /Push the task branch/ }).check();
  await page.getByRole("textbox", {name:"Question",exact:true}).fill("Make another change");
  await button("Start autonomous task").click();
  await page.getByText("Waiting for the Mac…").waitFor();
  thread = "other-fixture";
  prior = "";
  await complete("plan",a);
  assert.equal((await complete("implement","c".repeat(40))).workflow.automatic,true);
  await complete("verify","c".repeat(40),false);
  assert.equal(await relay(poll),null);
  await page.clock.runFor(3500);
  await page.getByText("Stopped for review").waitFor();
  await combo("Task mode").selectOption("auto");
  const autoPush = page.getByRole("checkbox", { name: /Push the task branch/ });
  assert.equal(await autoPush.isChecked(), false);
  await autoPush.check();
  await page.getByRole("textbox", {name:"Question",exact:true}).fill("Make a verified change");
  await button("Start autonomous task").click();
  await page.getByText("Waiting for the Mac…").waitFor();
  thread = "auto-success";
  prior = "";
  const third = await complete("plan",a);
  const d = "d".repeat(40);
  await complete("implement",d);
  await complete("verify",d);
  assert.equal((await complete("push",d)).workflow.automatic, true);
  assert.equal(await relay(poll), null);
  const read = {action:"read", threadId:third.conversation};
  const recorded = await (await post(read)).json();
  assert.deepEqual(recorded.thread.turns.map((t: {workflow:{stage:string}}) => t.workflow.stage), ["plan","implement","verify","push"]);
  assert.deepEqual(recorded.models, [model]);
  assert.equal(recorded.changes.find((row:{revision:string}) => row.revision === d).state,"pushed");
  const release = { ...stale, threadId: third.conversation, turnId:randomUUID(),
    previous:recorded.thread.turns.at(-1).id, question:"Request deployment · "+d.slice(0,9), task:{stage:"ship",head:d} };
  process.env.DEARBUILD_CHAT_TASKS_ENABLED = "0";
  assert.equal((await post(release)).status,409);
  assert.equal((await post(read)).status,200);
  process.env.DEARBUILD_CHAT_TASKS_ENABLED = "1";
  sql("-c", `UPDATE "BuildProjectMember" SET "revokedAt"=now()`);
  assert.equal((await post(release)).status,403);
  assert.equal(await db.buildJob.count(),0);
  assert.equal(await db.buildTalk.count(),0);
});
