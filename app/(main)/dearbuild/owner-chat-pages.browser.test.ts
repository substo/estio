import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { taskWorkspace } from "./owner-task.test.fixture";
import { defaults, reportText, type Report } from "@/lib/build/chat-task";
import { chatSnapshot, type BrowseChats } from "@/lib/build/owner-chat-api";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test(
  "Home finds an older approval behind 50 newer chats and reads it without starting work",
  { skip: !bin },
  async (t) => {
    const { session, post, relay, poll, plannerModel:model, sql, db } = await taskWorkspace(t, bin!);
    await relay(poll);
    const title = "Make the Platform overview fit on a phone";
    const request = {
      action: "send",
      threadId: randomUUID(),
      turnId: randomUUID(),
      previous: null,
      question: title,
      app: "estio",
      product: null,
      model,
      task: {
        stage: "plan",
        planner: true,
        options: { execution: "adaptive", mode: "review", models: defaults, push: false },
      },
    };
    assert.equal((await post(request)).status, 200);
    const { id, claim } = await relay(poll);
    const delivery = { id, claim, thread: "platform-test" };
    await relay({ ...delivery, action: "release" });
    const result: Report = {
      ok: true,
      what: "Responsive layout",
      why: "Avoid horizontal scrolling",
      how: "Use cards",
      checks: "Fit at 390px",
      steps: [{ title: "Use cards", difficulty: "easy" }],
      modelPlan: {
        steps: [{ route: "sol-low", reason: "One page", delegate: false }],
        verify: { route: "sol-high", reason: "Check both layouts" },
      },
    };
    await relay({
      ...delivery,
      action: "finish",
      run: randomUUID(),
      answer: reportText(result),
      completion: { head: "a".repeat(40), result },
    });
    // Equal timestamps exercise the UUID tie-break. One previous membership
    // has an otherwise identical pending task. It must remain invisible.
    sql(
      "-c",
      `INSERT INTO "BuildChatTurn" (id,"threadId","projectId","userId","ownerVersion","accountVersion",
    ordinal,app,model,policy,question,evidence,updated,status,workflow)
    SELECT gen_random_uuid(),gen_random_uuid(),"projectId","userId",
      CASE WHEN n=52 THEN gen_random_uuid() ELSE "ownerVersion" END,"accountVersion",1,'substo',model,policy,
      'Newer chat '||n,'',updated+interval '1 second','blocked',CASE WHEN n=52 THEN workflow END
      FROM "BuildChatTurn", generate_series(1,52) n`,
    );
    const browse: BrowseChats = { action: "browse", kind: "chats", app: null, before: null };
    const get = async (q: unknown) => chatSnapshot.parse(await (await post(q)).json());
    const first = await get(browse);
    assert.equal(first.threads.length, 50);
    assert.equal(first.page?.more, true);
    assert.equal(
      first.threads.some((t) => t.task),
      false,
    );
    const last = first.threads.at(-1)!;
    const before = { id: last.id, updated: last.updated };
    const second = await get({ ...browse, before });
    assert.equal(second.page?.more, false);
    assert.equal(new Set([...first.threads, ...second.threads].map((t) => t.id)).size, 52);
    assert.equal(second.threads.at(-1)?.id, request.threadId);
    assert.deepEqual(
      (await get({ ...browse, kind: "active" })).threads.map((t) => t.id),
      [request.threadId],
    );
    assert.deepEqual((await get({ ...browse, kind: "active", app: "substo" })).threads, []);
    assert.equal((await post({ ...browse, owner: "someone-else" })).status, 400);
    const { page } = await session(390);
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await page.getByRole("textbox", { name: "Question", exact: true }).fill("Do not send this draft");
    await page.getByText("An Ask AI task needs your attention in Work.").waitFor();
    assert.match((await button("Work").getAttribute("aria-describedby")) ?? "", /.+/);
    const inbox = page.getByRole("region", { name: "Needs you", exact: true });
    const plan = inbox.getByRole("button", { name: /Review plan and models.*Estio.*Make the Platform overview/ });
    await plan.waitFor({timeout:5000});
    assert.equal(await page.getByRole("button", {name: /Review plan and models/}).count(), 1);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await plan.press("Enter");
    await button("Approve plan and models").waitFor();
    assert.equal(await db.buildChatTurn.count(), 53);
    assert.equal(await relay(poll), null);
    await button("Home").click();
    await plan.waitFor();
    assert.equal(await page.getByRole("textbox", { name: "Question", exact: true }).inputValue(), "Do not send this draft");
    await button("Work").click();
    await page
      .getByRole("region", { name: "Active tasks" })
      .getByRole("button", { name: /Review plan and models/ })
      .click();
    await button("Open chat").click();
    await button("Approve plan and models").waitFor();
    await button("Back to chats").click();
    await button("Older chats").click();
    await page.locator('[data-chat-id="' + request.threadId + '"]').click();
    await button("Approve plan and models").waitFor();
    await button("Back to chats").click();
    await button("Newer chats").click();
    await button("Older chats").waitFor();
    await button("Home").click();
    assert.equal(
      await page.getByRole("textbox", { name: "Question", exact: true }).inputValue(),
      "Do not send this draft",
    );
    assert.equal(await db.buildChatTurn.count(), 53);
    // Exercise a second page of active work. A completed cancellation is
    // history only. Reopening Home must reset Work to the newest tasks.
    sql(
      "-c",
      `UPDATE "BuildChatTurn" SET workflow=(
        SELECT workflow FROM "BuildChatTurn" WHERE id='${request.turnId}'
      ) WHERE question LIKE 'Newer chat %';
      UPDATE "BuildChatTurn" SET workflow=workflow || '{"cancelled":true}' WHERE question='Newer chat 1'`,
    );
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await button("See all active tasks").click();
    await button("Older tasks").click();
    await page.getByRole("region", { name: "Active tasks" }).getByText(title, { exact: true }).waitFor();
    await button("Home").click();
    await button("See all active tasks").waitFor();
    assert.equal(await inbox.getByRole("button", { name: /Stopped before delivery/ }).count(), 2);
    const edition = page.getByRole("combobox", { name: "Edition", exact: true });
    await edition.selectOption("estio");
    await plan.waitFor();
    assert.equal(await inbox.getByText(/Newer chat/).count(), 0);
    assert.equal(await button("See all active tasks").count(), 0);
    assert.equal(await db.buildChatTurn.count(), 53);
    sql("-c", `UPDATE "BuildProjectMember" SET "revokedAt"=now() WHERE "userId"='private-admin'`);
    assert.equal((await post({ ...browse, before })).status, 403);
  },
);
