import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { reviewFixture, origin } from "@/lib/build/review-authority.test.fixture";
import { activityHeader, releaseReadHeader } from "@/lib/build/owner-chat-api";
import { open } from "./offline-browser";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Ask only shows late and replacement questions across phone and desktop and clears on revocation", { skip: !bin }, async t => {
  const { request, sql, db } = await reviewFixture(t, bin!);
  sql("-f", "prisma/migrations/20261220120000_dearbuild_owner_chat/migration.sql");
  sql("-f", "prisma/migrations/20261226140000_dearbuild_mac_reader/migration.sql");
  sql("-f", "prisma/migrations/20261220130000_dearbuild_chat_tasks/migration.sql");
  sql("-f","prisma/migrations/20261221170000_dearbuild_chat_input/migration.sql");
  sql("-f","prisma/migrations/20261222120000_dearbuild_task_access/migration.sql");
  sql("-f","prisma/migrations/20261223040000_dearbuild_thread_settlement/migration.sql");
  sql("-c", `INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','private-admin','OWNER')`);
  const model = "test-model", secret = randomBytes(32).toString("hex");
  Object.assign(process.env, {
    DEARBUILD_OWNER_LOOKUP_ONLY: "1", DEARBUILD_OWNER_PILOT_SETUP_ENABLED: "1",
    DEARBUILD_CHAT_RELAY_SECRET: secret, DEARBUILD_CHAT_MODELS: model, DEARBUILD_OWNER_CHAT_ENABLED: "1"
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
  const poll = { action: "poll", models: [model] };
  await relay(poll);
  const routes = new Map<string, (r: Request) => Promise<Response>>([
    ["GET /api/build", catalog.GET], ["GET /api/build/owner-panels", panels.GET],
    ["POST /api/build/owner-chat", chat.POST], ["POST /api/build/pilot-setup", setup.POST],
  ]);
  let writes = 0;
  const device = (width:number)=>open(t, {
    width, ownerDashboard: true, search: "?pilot-setup-fixture", network: async route => {
      const incoming = route.request(), url = new URL(incoming.url());
      const handler = routes.get(incoming.method() + " " + url.pathname);
      assert.ok(handler, url.pathname);
      const response = await handler(request({ url: origin + url.pathname + url.search, method: incoming.method(),
        headers:{...headers,[releaseReadHeader]:incoming.headers()[releaseReadHeader] ?? null,
          [activityHeader]:incoming.headers()[activityHeader] ?? null}, body: incoming.postData() }));
      if(incoming.postDataJSON()?.action==="answer-question"){
        assert.equal(response.status,200);
        assert.equal(++writes,1);
        return route.abort("connectionreset");
      }
      await route.fulfill({ status: response.status, body: await response.text(), contentType: "application/json" });
    }
  });
  const {page} = await device(390);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Settings").click();
  await page.getByRole("combobox", { name: "Model for new chats" }).selectOption(model);
  await button("Home").click();
  await page.getByRole("combobox", { name: "Edition", exact: true }).selectOption("estio");
  await page.getByRole("textbox", { name: "Question", exact: true }).fill("How does the Studio Library work?");
  await button("Send question").click();
  await page.getByText("Waiting for the Mac…").waitFor();
  const ticket = await relay(poll);
  const { id, claim } = ticket;
  const delivery = { id, claim, thread: "fixture-thread" };
  const { prompt } = await relay({ ...delivery, action: "release" });
  assert.match(prompt, /How does the Studio Library work\?$/);
  const waiting = { id, claim, action:"heartbeat",waiting:true, inquiry:{
    ref:"b".repeat(64),fields:[{title:"Library",question:"Which part should I explain?",multiple:false,
      custom:true,options:[{label:"Import video",description:""}]}]
  }};
  const answer = {action:"answer-question", threadId:ticket.conversation,turnId:id,
    ref:waiting.inquiry.ref,answers:[[0]]};
  const action = (input:unknown,legacy=false)=>chat.POST(request({url:origin+"/api/build/owner-chat",
    headers:{...headers,[releaseReadHeader]:legacy?null:"v2"},body:JSON.stringify(input)}));
  // A normal T3 run can wait longer than 90 seconds before its first question.
  await page.clock.fastForward(96_000);
  await relay(waiting);
  const old = await action({action:"read",threadId:ticket.conversation},true);
  assert.doesNotMatch(await old.text(),/askWaiting|askInput|Which part/);
  assert.equal((await action(answer,true)).status,409);
  await page.clock.runFor(3500);
  await page.getByText("Which part should I explain?").waitFor({timeout:4000});
  const draft=page.getByRole("form",{name:"Answer in DearBuild"}).getByRole("textbox");
  await draft.fill("Keep this unsent draft on my phone.");
  await button("Settings").click();
  await button("Home").click();
  assert.equal(await draft.inputValue(),"Keep this unsent draft on my phone.");
  assert.equal(writes,0);
  // Open the second device after a heartbeat expired. The owner must see
  // no old question or answer controls until the Mac confirms the same run.
  sql("-c", `UPDATE "BuildChatTurn" SET updated=now()-interval '1 minute' WHERE id='${id}'`);
  const list = (activity: string | null) => chat.POST(request({url:origin+"/api/build/owner-chat",
    headers:{...headers,[releaseReadHeader]:"v3",[activityHeader]:activity},body:JSON.stringify({action:"list"})}));
  const legacy = await (await list(null)).json();
  assert.equal(legacy.threads[0].pending,undefined);
  assert.equal(legacy.busy,undefined);
  const delayed = await (await list("v1")).json();
  assert.equal(delayed.threads[0].pending,"delayed");
  assert.doesNotMatch(JSON.stringify(delayed),/askWaiting|askInput|Which part|Keep this unsent/);
  const {page:desktop} = await device(1366);
  await desktop.getByRole("button",{name:/Waiting for a Mac update.*How does the Studio Library/}).waitFor();
  assert.equal(await desktop.getByText("Which part should I explain?").count(),0);
  await relay(waiting);
  await desktop.clock.runFor(31_000);
  const attention = desktop.getByRole("region",{name:"Needs you",exact:true});
  await attention.getByRole("button",{name:/Answer in DearBuild.*How does the Studio Library/}).waitFor({timeout:5000});
  assert.equal(await desktop.getByRole("button",{name:/Answer in DearBuild.*How does the Studio Library/}).count(),1);
  assert.equal(writes,0);
  await desktop.getByRole("button",{name:"Work",exact:true}).click();
  const pending = desktop.getByRole("region",{name:"Pending chats"});
  await pending.getByRole("button",{name:/Answer in DearBuild.*How does the Studio Library/}).press("Enter");
  await desktop.getByText("Which part should I explain?").waitFor();
  assert.equal(await desktop.getByRole("form",{name:"Answer in DearBuild"}).getByRole("textbox").inputValue(),"");
  await page.reload();
  await page.getByRole("region",{name:"Needs you",exact:true})
    .getByRole("button",{name:/Answer in DearBuild.*How does the Studio Library/}).click();
  assert.equal(writes,0);
  assert.equal(await draft.inputValue(),"");
  await page.getByRole("radio",{name:"Import video"}).check();
  await button("Send answer to T3").press("Enter");
  await page.getByText(/Answer saved/).waitFor();
  await desktop.clock.runFor(3500);
  await desktop.getByText(/Answer saved/).waitFor();
  assert.equal(await desktop.getByRole("button",{name:"Send answer to T3"}).count(),0);
  await desktop.getByRole("button",{name:"Work",exact:true}).click();
  await pending.getByRole("button",{name:/Answer submitted/}).waitFor();
  assert.equal(await desktop.getByText("An Ask AI task needs your attention in Work.").count(),0);
  await desktop.close();
  assert.equal(writes,1);
  assert.equal((await action(answer)).status,409);
  assert.doesNotMatch(await (await action({action:"read",threadId:ticket.conversation})).text(),/pendingReply/);
  assert.deepEqual(await relay(waiting),{ok:true,ref:waiting.inquiry.ref,answers:[[0]]});
  assert.deepEqual(await relay(waiting),{ok:true});
  assert.equal((await db.buildChatTurn.findFirstOrThrow()).workflow,null);
  // A second offer can use the same wording. Never inherit the prior answer.
  const secondForm={...waiting,inquiry:{...waiting.inquiry,ref:"c".repeat(64)}};
  assert.deepEqual(await relay(secondForm),{ok:true});
  await page.clock.fastForward(3*60_000);
  await draft.waitFor({timeout:4000});
  assert.equal(await draft.inputValue(),"");
  assert.equal(await page.getByRole("radio",{name:"Import video"}).isChecked(),false);
  assert.equal((await action(answer)).status,409);
  await draft.fill("Unsaved answer for the second form");
  const thirdForm={...waiting,inquiry:{...waiting.inquiry,ref:"d".repeat(64)}};
  await relay(thirdForm);
  await page.clock.runFor(3500);
  await page.waitForFunction(()=>document.querySelector<HTMLTextAreaElement>('form[aria-label="Answer in DearBuild"] textarea')?.value==="");
  assert.ok(await button("Send answer to T3").isDisabled());
  assert.equal(writes,1);
  await relay({action:"heartbeat",id,claim,waiting:true});
  await page.clock.runFor(3500);
  await page.getByText("DearBuild · "+ticket.conversation.slice(0,8),{exact:true}).waitFor();
  assert.equal(await button("Send answer to T3").count(),0);
  await relay({ ...delivery, action: "finish", run: "test-run", answer: "Check the source first." });
  await page.clock.runFor(3500);
  await page.getByText("Check the source first.", { exact: true }).waitFor();
  assert.equal((await db.buildChatTurn.findFirstOrThrow()).askInput,null);
  assert.equal(await db.buildChatTurn.count(),1);
  await page.reload();
  await button("Chats").click();
  await page.getByRole("button", { name: /How does the Studio Library/ }).click();
  await page.getByRole("textbox", { name: "Reply" }).fill("Which source?");
  await button("Send reply").click();
  await page.getByText("Waiting for the Mac…").waitFor();
  const second = await relay(poll);
  assert.deepEqual(second.prior, { thread: delivery.thread, run: "test-run" });
  assert.equal(second.conversation, ticket.conversation);
  assert.equal((await (await list("check-v1")).json()).threads[0].pending,"active");
  sql("-c", `UPDATE "BuildChatTurn" SET updated=now()-interval '16 minutes' WHERE id='${second.id}'`);
  const expired = await (await list("check-v1")).json();
  assert.equal(expired.threads[0].pending,undefined);
  assert.equal(expired.busy,undefined);
  assert.equal((await db.buildChatTurn.findUniqueOrThrow({where:{id:second.id}})).status,"sending");
  sql("-c", `UPDATE "BuildProjectMember" SET "revokedAt"=now()`);
  await page.clock.runFor(4000);
  await page.getByText("DearBuild access denied", { exact: true }).waitFor();
  assert.equal(await page.getByText("Which source?").count(), 0);
  assert.equal(await db.buildJob.count(), 0);
});
