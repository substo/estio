import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { defaults, reportText, type Workflow } from "@/lib/build/chat-task";
import { chatSnapshot } from "@/lib/build/owner-chat-api";
import { taskWorkspace } from "./owner-task.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const id = "pilot-20261220-studio-source-import";
const other = "pilot-20261220-studio-source-search";
const product = { id, revision: 2 };
const browse = { action: "browse", kind: "chats", app: "estio", product, before: null };
const tasks = { ...browse, kind: "product-tasks" };
const changes = { action: "changes", app: "estio", product, index: 0, version: null };

test("open one product’s earlier tasks and release evidence without mixing memberships, products or editions",
  { skip: !bin, timeout: 90000 }, async t => {
  const { session, post, relay, poll, model, sql, db, web } = await taskWorkspace(t, bin!);
  await relay(poll);
  const threadId = randomUUID();
  const ask = { action: "send", threadId, turnId: randomUUID(), previous: null, model, question: "Keep one source",
    app: "estio", product: { id, revision: 1 } };
  assert.equal((await post(ask)).status, 200);
  const workflow: Workflow = {
    stage: "implement", index: 0, steps: [{ title: "Keep the original", difficulty: "easy" }],
    route: "sol-low", automatic: false, options: { execution: "adaptive", mode: "review", models: defaults, push: false },
    result: { ok: true, steps: [], what: "Original retained", why: "Avoid duplicates",
      how: "Reuse the source", checks: "Verified notes survive" },
  };
  // Date edits before the fixture release so the latest change is deterministic.
  // A rename keeps the permanent ID. The old edition has newer work and
  // a previous membership and an unrelated product have newer lookalikes.
  sql("-c", `UPDATE "BuildChatTurn" SET status='blocked', updated=timestamptz '2026-12-20 12:00 UTC' WHERE "threadId"='${threadId}';
    UPDATE "BuildNode" SET revision=2, spec=jsonb_set(spec,'{name}','"Save video"') WHERE id='${id}';
    INSERT INTO "BuildChatTurn"
      (id,"threadId","projectId","userId","ownerVersion","accountVersion",ordinal,app,model,policy,
        "productId",revision,question,evidence,updated,status,workflow,"t3Thread","t3Run",answer)
    SELECT gen_random_uuid(),gen_random_uuid(),"projectId","userId",
      CASE WHEN n=56 THEN gen_random_uuid() ELSE "ownerVersion" END,"accountVersion",1,
      CASE WHEN n=53 THEN 'substo' ELSE 'estio' END,model,policy,
      CASE WHEN n=54 THEN '${other}' WHEN n=55 THEN NULL ELSE '${id}' END,
      CASE WHEN n=55 THEN NULL WHEN n=54 THEN 1 ELSE 2 END,
      'Save video task '||n,'private-test-evidence',timestamptz '2026-12-20 12:00 UTC' + n*interval '1 second','answered',
      jsonb_set('${JSON.stringify(workflow)}'::jsonb,'{result,what}',to_jsonb('Source change '||n))
        || jsonb_build_object('head',lpad(to_hex(n),40,'0')),
      'thread-'||n,'run-'||n,'${reportText(workflow.result!)}'
      FROM "BuildChatTurn", generate_series(1,56) n WHERE "threadId"='${threadId}'`);
  const published = { revision: "34".padStart(40, "0"), buildId: "blue", slot: "blue",
    at: "2026-12-21T11:00:00+00:00", fingerprint: "a".repeat(64) } as const;
  await web.publish(published, { ...published, slot: "green", revision: "8".repeat(40),
    buildId: "green", at: "2026-12-21T10:00:00+00:00" });
  const state = () => db.buildChatTurn.findMany({ orderBy: { id: "asc" } });
  const before = await state();
  const read = async (input: unknown) => {
    const response = await post(input, "v2");
    assert.equal(response.status, 200);
    const raw = await response.text();
    assert.doesNotMatch(raw, /private-test-evidence|thread-5|run-5|Save video task 56|Source change 56/);
    return chatSnapshot.parse(JSON.parse(raw));
  };
  for (const input of [browse, changes]) {
    assert.equal((await post({ ...input, app: null })).status, 400);
    assert.equal((await post({ ...input, product: { id, revision: 1 } })).status, 409);
    assert.equal((await post({ ...input, product: { id: "unknown", revision: 1 } })).status, 409);
    assert.equal((await post({ ...input, product: { ...product, name: "Save video" } })).status, 400);
  }
  assert.equal((await post({ ...browse, kind: "active" })).status, 400);
  assert.equal((await post(tasks, "v2")).status, 409);
  assert.equal((await post({ ...tasks, app: null }, "v3")).status, 400);
  assert.equal((await post({ ...tasks, product: undefined }, "v3")).status, 400);
  assert.equal((await post({ ...tasks, product: { id, revision: 1 } }, "v3")).status, 409);
  const openTasks = async (input: unknown) => {
    const response = await post(input, "v3");
    assert.equal(response.status, 200);
    return chatSnapshot.parse(await response.json());
  };
  const pageOne = await openTasks(tasks);
  assert.equal(pageOne.threads.length, 50);
  assert.ok(pageOne.page?.more);
  assert.ok(pageOne.threads.every(row => row.task?.state === "attention"));
  const at = pageOne.threads.at(-1)!;
  const pageTwo = await openTasks({ ...tasks, before: { id: at.id, updated: at.updated } });
  assert.deepEqual(pageTwo.threads.map(row => row.title), ["Save video task 2", "Save video task 1"]);
  assert.equal(pageTwo.page?.more, false);
  for (const patch of [{ task: undefined }, { task: { state: "done", label: "Published" } },
    { app: "substo" }, { productId: other }, { productRevision: 3 }]) {
    assert.ok(!chatSnapshot.safeParse({ ...pageTwo, threads: [{ ...pageTwo.threads[0], ...patch }] }).success);
  }
  const detail = { action: "read", threadId };
  const oldClient = chatSnapshot.parse(await (await post(detail)).json());
  assert.equal(oldClient.threads.find(row => row.id === threadId)?.productRevision, undefined);
  const currentClient = chatSnapshot.parse(await (await post(detail, "v2")).json());
  assert.equal(currentClient.threads.find(row => row.id === threadId)?.productRevision, 1);
  const first = await read(browse);
  assert.equal(first.page?.more, true);
  assert.equal(first.threads.length, 50);
  assert.equal(first.threads[0].title, "Save video task 52");
  assert.ok(first.threads.every(row => row.app === "estio" && row.productId === id && row.productRevision === 2));
  assert.equal(first.changes, undefined);
  const edge = first.threads.at(-1)!;
  const last = await read({ ...browse, before: { id: edge.id, updated: edge.updated } });
  assert.equal(last.threads.length, 3);
  assert.equal(last.threads.at(-1)?.id, threadId);
  assert.equal(last.threads.at(-1)?.productRevision, 1);
  const sub = await read({ ...browse, app: "substo" });
  assert.deepEqual(sub.threads.map(row => row.title), ["Save video task 53"]);
  assert.ok(!chatSnapshot.safeParse({ ...first, threads: sub.threads }).success);
  const result = await read(changes);
  assert.ok(result.history?.more);
  assert.ok(result.changes?.every(c => c.thread && c.product?.id === id && c.app === "estio"));
  assert.equal(result.changes?.length, 24);
  assert.equal(result.changes[0].what, "Source change 52");
  assert.equal(result.changes[0].serving, true);
  assert.equal(result.changes[0].state, "published");
  const next = { ...changes, index: 1, version: result.history.version };
  const middle = await read(next);
  const end = await read({ ...next, index: 2 });
  assert.equal(new Set([...result.changes, ...middle.changes!, ...end.changes!].map(c => c.thread)).size, 52);
  assert.equal((await post({ ...next, product: { id: other, revision: 1 } })).status, 409);
  assert.ok(!chatSnapshot.safeParse({ ...result, changes: [{ ...result.changes[0], product: { id: other, revision: 1 } }] }).success);
  assert.deepEqual((await read({ ...changes, app: "substo" })).changes?.map(c => c.what), ["Source change 53"]);

  for (const width of [390, 1440]) await t.test("Product at " + width + "px", async () => {
    const { page } = await session(width);
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const edition = page.getByRole("combobox", { name: "Edition", exact: true });
    const draft = page.getByRole("textbox", { name: "Question", exact: true });
    await draft.fill("Keep my unsent question");
    await button("Product").press("Enter");
    await edition.selectOption("estio");
    await page.getByRole("button", { name: /^Save video/ }).first().press("Enter");
    const next = page.getByRole("region", { name: "Open Ask AI tasks" });
    await next.getByText("Save video task 52", {exact:true}).waitFor();
    assert.equal(await next.getByText("Review the next step").count(), 3);
    await button("Show 47 more tasks").press("Enter");
    assert.equal(await next.getByText("Review the next step").count(), 50);
    assert.doesNotMatch(await next.innerText(), /Save video task 5[3-6]|Keep one source/);
    await button("Older tasks").press("Enter");
    await next.getByText("Save video task 1", {exact:true}).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await next.getByRole("button", {name:/Save video task 1 /}).press("Enter");
    const opened = page.getByRole("heading", { name: "Save video task 1", exact: true });
    await opened.waitFor();
    await button("Open in Product · Save video").waitFor();
    assert.ok(await opened.evaluate(node => node === document.activeElement));
    await button("Open in Product · Save video").press("Enter");
    await next.getByText("Save video task 52", {exact:true}).waitFor();
    await button("Linked chats and changes").press("Enter");
    const chats = page.getByRole("region", { name: "Chats" });
    await button("Older chats").waitFor();
    assert.equal(await chats.locator("[data-chat-id]").count(), 50);
    assert.doesNotMatch(await chats.innerText(), /Save video task 5[3-6]/);
    await button("Older chats").press("Enter");
    const original = chats.locator('[data-chat-id="' + threadId + '"]');
    await original.waitFor();
    assert.match(await original.innerText(), /Product revision 1/);
    await original.press("Enter");
    await page.getByText(/This conversation used Product revision 1/).waitFor();
    assert.equal(await page.getByRole("textbox", { name: "Reply" }).count(), 0);
    await button("Back to chats").press("Enter");
    await original.waitFor();
    await button("View linked changes").press("Enter");
    const history = page.getByRole("region", { name: "Recent changes" });
    await history.getByText("Changes page 1").waitFor();
    assert.doesNotMatch(await history.innerText(), /Platform release|Source change 5[3-6]/);
    const published = history.locator("summary").filter({ hasText: "Source change 52" });
    assert.match(await published.innerText(), /Published.*In current release/);
    await published.press("Enter");
    await published.locator("..").getByText("Verified notes survive", {exact:true}).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await published.locator("..").getByRole("button", {name:"Open task"}).press("Enter");
    await page.getByRole("heading", { name: "Save video task 52" }).waitFor();
    await button("Open in Product · Save video").waitFor();
    await button("Back to changes").press("Enter");
    await button("Older changes").press("Enter");
    await history.getByText("Changes page 2").waitFor();
    const older = history.locator("summary").first();
    await older.press("Enter");
    await older.locator("..").getByRole("button", {name:"Open task"}).press("Enter");
    await button("Open in Product · Save video").waitFor();
    await button("Back to changes").press("Enter");
    await history.getByText("Changes page 2").waitFor();
    await page.waitForFunction(() => document.activeElement?.tagName === "SUMMARY");
    assert.ok(await older.evaluate(node => node === document.activeElement));
    await button("Back to Product").press("Enter");
    await page.getByRole("heading", { name: "Save video", exact: true }).waitFor();
    await edition.selectOption("substo");
    await next.getByText("Save video task 53", {exact:true}).waitFor();
    assert.equal(await next.getByText("Review the next step").count(), 1);
    await button("Linked chats and changes").press("Enter");
    await chats.getByText("Save video task 53", { exact: true }).waitFor();
    assert.equal(await chats.locator("[data-chat-id]").count(), 1);
    await edition.selectOption("estio");
    await chats.getByText("Save video task 52", { exact: true }).waitFor();
    assert.doesNotMatch(await chats.innerText(), /Save video task 5[3-6]/);
    await button("Back to Product").press("Enter");
    await button("Close product").press("Enter");
    await button("Work").press("Enter");
    await history.getByText("Changes page 1").waitFor();
    await published.press("Enter");
    await published.locator("..").getByRole("button", {name:"Open task"}).press("Enter");
    await button("Open in Product · Save video").press("Enter");
    const title = page.getByRole("heading", { name: "Save video", exact: true });
    await title.waitFor();
    assert.ok(await title.evaluate(node => node === document.activeElement));
    assert.equal(await edition.inputValue(), "estio");
    if (width === 1440) {
      await button("Linked chats and changes").press("Enter");
      await button("Older chats").waitFor();
      sql("-c", `UPDATE "BuildNode" SET revision=3, spec=jsonb_set(spec,'{name}','"Save original video"') WHERE id='${id}'`);
      await button("View linked changes").press("Enter");
      await history.getByText(/Couldn’t verify this page/).waitFor();
      assert.equal(await history.locator("summary").count(), 0);
      await button("View linked chats").press("Enter");
      await chats.getByText(/Couldn’t verify these chats/).waitFor();
      assert.equal(await chats.locator("[data-chat-id]").count(), 0);
      await button("Refresh Product").press("Enter");
      await page.getByText(/Product refreshed/).waitFor();
      await page.getByRole("button", {name:/^Save original video/}).first().waitFor();
    }
    await button("Home").press("Enter");
    assert.equal(await draft.inputValue(), "Keep my unsent question");
  });
  assert.deepEqual(await state(), before);
  // Compress the page boundary after a release. The receipt for 52 is
  // published. Another successful handoff still needs publication evidence.
  sql("-c", `UPDATE "BuildChatTurn" SET workflow=workflow || '{"stage":"ship"}'::jsonb
                WHERE question IN ('Save video task 52','Save video task 51');
              UPDATE "BuildChatTurn" SET workflow=workflow || '{"stage":"plan","declined":true}'::jsonb
                WHERE question='Save video task 50';
              UPDATE "BuildChatTurn" SET workflow=workflow || '{"interrupt":"stopped"}'::jsonb
                WHERE question='Save video task 49';
              UPDATE "BuildChatTurn" SET workflow=workflow || '{"cancelled":true}'::jsonb
                WHERE question='Save video task 48'`);
  const current = { ...tasks, product: { id, revision: 3 } };
  const after = await openTasks(current);
  assert.equal(after.page?.more, false);
  assert.equal(after.threads.length, 48);
  assert.equal(after.threads[0].title, "Save video task 51");
  assert.equal(after.threads[0].task?.awaitingPublication, true);
  assert.equal(after.threads[1].title, "Save video task 47");
  const { page } = await session(390);
  await page.getByRole("button", { name: "Product", exact: true }).press("Enter");
  await page.getByRole("combobox", { name: "Edition", exact: true }).selectOption("estio");
  await page.getByRole("button", {name:/^Save original video/}).first().press("Enter");
  const pending = page.getByRole("region", {name:"Open Ask AI tasks"});
  await pending.getByText("Awaiting publication", {exact:true}).waitFor();
  assert.equal(await pending.getByText("Linked at revision 2").count(), 3);
  assert.doesNotMatch(await pending.innerText(), /Save video task (52|50|49|48)/);
  sql("-c", 'UPDATE "BuildProjectMember" SET "revokedAt"=now()');
  await page.getByRole("button", {name:"Refresh overview"}).press("Enter");
  await page.getByRole("button", {name:"Product", exact:true}).waitFor({state:"detached"});
  assert.equal(await page.getByText(/Save video task/).count(), 0);
  assert.equal((await post(tasks, "v3")).status, 403);
  for (const input of [browse, changes]) assert.equal((await post(input)).status, 403);
});
