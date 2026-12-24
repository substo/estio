import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { taskWorkspace } from "./owner-task.test.fixture";
import { defaults, reportText, type Workflow } from "@/lib/build/chat-task";
import { chatSnapshot } from "@/lib/build/owner-chat-api";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test(
  "Work filters earlier changes before paging, verifies the edition and reopens an older task",
  { skip: !bin },
  async (t) => {
    const { session, post, relay, poll, plannerModel:model, sql, db, web } = await taskWorkspace(t, bin!);
    await relay(poll);
    const threadId = randomUUID();
    const proposal = {
      action: "send",
      threadId,
      turnId: randomUUID(),
      previous: null,
      app: "estio",
      model,
      question: "Older changes fixture",
      product: null,
      task: {
        stage: "plan",
        planner: true,
        options: { execution: "adaptive", mode: "review", models: defaults, push: false },
      },
    };
    assert.equal((await post(proposal)).status, 200);
    const template: Workflow = {
      stage: "implement",
      index: 0,
      steps: [{ title: "Make the directory responsive", difficulty: "easy" }],
      route: "sol-low",
      automatic: false,
      options: { execution: "adaptive", mode: "review", models: defaults, push: false },
      result: {
        what: "Directory layout",
        why: "Fit a phone",
        how: "Use cards",
        checks: "Checked keyboard focus",
        ok: true,
        steps: [],
      },
    };
    // The fixture edits precede the published release regardless of the host clock.
    // The only Substo task is older than the 96 most recent actions in the summary.
    // An old membership has a newer change with the same edition.
    sql(
      "-c",
      `INSERT INTO "BuildChatTurn"
    (id,"threadId","projectId","userId","ownerVersion","accountVersion",ordinal,app,model,policy,question,evidence,updated,status,workflow,"t3Thread","t3Run",answer)
    SELECT gen_random_uuid(),gen_random_uuid(),"projectId","userId",
      CASE WHEN n=108 THEN gen_random_uuid() ELSE "ownerVersion" END,"accountVersion",1,
      CASE WHEN n IN (1,108) THEN 'substo' ELSE 'estio' END,model,policy,'Directory task '||n,'private fixture',
      timestamptz '2026-12-20 12:00 UTC'+n*interval '1 second','answered',
      jsonb_set('${JSON.stringify(template)}'::jsonb,'{result,what}',to_jsonb('Directory change '||n))
      || jsonb_build_object('head',lpad(to_hex(n),40,'0')),
      'thread-'||n,'run-'||n,'${reportText(template.result!)}'
    FROM "BuildChatTurn", generate_series(1,108) n WHERE "threadId"='${threadId}';
    UPDATE "BuildChatTurn" SET status='blocked' WHERE "threadId"='${threadId}'`,
    );
    const count = await db.buildChatTurn.count();
    const list = chatSnapshot.parse(await (await post({ action: "list" })).json());
    assert.equal(list.changes?.length, 24);
    assert.equal(list.releaseGaps, undefined);
    const withGaps = async (version: string, header: string) => chatSnapshot.parse(await (
      await post({action:"list"},version,undefined,undefined,undefined,header)).json());
    assert.equal((await withGaps("v2","v1")).releaseGaps,undefined);
    assert.equal((await withGaps("v3","other")).releaseGaps,undefined);
    const current = await withGaps("v3","v1");
    assert.deepEqual(current.releaseGaps,{releases:"unavailable",tasks:"summary"});
    for (const malformed of [{}, {tasks:"history"}, {releases:"broken"}, {commits:"earlier",releases:"unavailable"},
      {releases:"gap",file:"private"}]) {
      assert.equal(chatSnapshot.safeParse({...current,releaseGaps:malformed}).success,false);
    }
    assert.equal(chatSnapshot.safeParse({...current,releaseHistoryPartial:undefined}).success,false);
    assert.equal(chatSnapshot.safeParse({...current,changes:undefined}).success,false);
    assert.equal(
      list.changes.some((c) => c.app === "substo"),
      false,
    );
    const request = { action: "changes", app: "substo", index: 0, version: null };
    const get = async (input: unknown) => {
      const response = await post(input);
      assert.equal(response.status, 200);
      const raw = await response.text();
      assert.doesNotMatch(raw, /private fixture|Directory change 108|run-108|thread-108/);
      return chatSnapshot.parse(JSON.parse(raw));
    };
    const sub = await get(request);
    assert.deepEqual(
      sub.changes?.filter((c) => c.thread).map((c) => c.what),
      ["Directory change 1"],
    );
    assert.ok(sub.changes?.every((c) => c.app === "both" || c.app === "substo"));
    assert.equal(sub.history?.more, false);
    const all = { ...request, app: null };
    const start = await get(all);
    const version = start.history!.version;
    assert.equal(start.history?.more, true);
    const names: string[] = [];
    for (let index = 0; index < 5; index++) {
      const current = index === 0 ? start : await get({ ...all, index, version });
      assert.equal(current.history?.index, index);
      assert.equal(current.history?.more, index < 4);
      names.push(...current.changes!.filter((c) => c.thread).map((c) => c.what));
    }
    assert.deepEqual(
      names,
      Array.from({ length: 107 }, (_, i) => "Directory change " + (107 - i)),
    );
    assert.equal((await post({ ...all, index: 1 })).status, 400);
    assert.equal((await post({ ...all, index: 5, version })).status, 409);
    assert.equal((await post({ ...request, index: 1, version })).status, 409);
    assert.equal((await post({ ...all, owner: "other" })).status, 400);
    assert.equal(chatSnapshot.safeParse({ ...sub, changes: start.changes }).success, false);
    const screens = [];
    for (const width of [390, 1440]) {
      const { page } = await session(width);
      screens.push(page);
      const button = (name: string) => page.getByRole("button", { name, exact: true });
      const region = page.getByRole("region", { name: "Recent changes" });
      const edition = page.getByRole("combobox", { name: "Edition", exact: true });
      const draft = page.getByRole("textbox", { name: "Question", exact: true });
      await draft.fill("Keep this question");
      await button("Work").click();
      await region.getByText("Changes page 1").waitFor();
      await region.getByText(/could not verify the current release/).waitFor();
      assert.equal(await region.getByText(/latest 96/).count(),0);
      const tasks = page.getByRole("region", { name: "Active tasks" });
      await tasks.getByRole("button", { name: "Jump to recent changes" }).press("Enter");
      assert.ok(
        await region
          .getByRole("heading")
          .evaluate((h) => h === document.activeElement && h.getBoundingClientRect().top < innerHeight),
      );
      assert.equal(await tasks.getByRole("listitem").count(), 50);
      await button("Older changes").press("Enter");
      await region.getByText("Changes page 2").waitFor();
      assert.ok(await region.getByRole("heading").evaluate((h) => h === document.activeElement));
      await button("Newer changes").press("Enter");
      await region.getByText("Changes page 1").waitFor();
      for (let i = 2; i <= 5; i++) {
        await button("Older changes").click();
        await region.getByText("Changes page " + i).waitFor();
      }
      assert.equal(await button("Older changes").count(), 0);
      const original = region.getByText("Directory change 1", { exact: true });
      await original.waitFor();
      await button("Refresh changes").click();
      await region.getByText("Changes page 1").waitFor();
      assert.equal(await original.count(), 0);
      await edition.selectOption("substo");
      await original.waitFor();
      assert.equal(await region.getByText(/Directory change [2-9]/).count(), 0);
      await region.locator("summary").filter({ hasText: "Directory change 1" }).press("Enter");
      await region.getByText("Checked keyboard focus", { exact: true }).waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await button("Open task").click();
      await page.getByText("Directory task 1", { exact: true }).first().waitFor();
      await button("Home").click();
      assert.equal(await draft.inputValue(), "Keep this question");
      await edition.selectOption("estio");
      await button("Work").click();
      await region.getByText("Changes page 1").waitFor();
      assert.equal(await original.count(), 0);
    }
    const published = {
      revision: "7".repeat(40),
      buildId: "blue",
      slot: "blue",
      at: "2026-12-21T11:00:00+00:00",
      fingerprint: "a".repeat(64),
    } as const;
    await web.publish(published, {
      ...published,
      slot: "green",
      revision: "8".repeat(40),
      buildId: "green",
      at: "2026-12-21T10:00:00+00:00",
    });
    assert.equal((await post({ ...all, index: 1, version })).status, 409);
    const page = screens[0];
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    // A platform-only change is outside the Estio filter. Switching the
    // edition changes the scope and starts again on page one.
    await page.getByRole("combobox", { name: "Edition", exact: true }).selectOption("");
    await page.getByText("Platform release · 777777777").waitFor();
    await page.getByText(/could not verify an earlier release/).waitFor();
    await page.getByText(/which earlier commits are in the current release/).waitFor();
    await web.publish(
      { ...published, revision: "9".repeat(40), at: "2026-12-21T12:00:00+00:00", slot: "green" },
      published,
    );
    await button("Older changes").click();
    await page.getByText(/Couldn’t verify this page/).waitFor();
    assert.equal(await page.getByText(/could not verify an earlier release/).count(),0);
    await button("Refresh changes").click();
    await page.getByText("Platform release · 999999999").waitFor();
    // Only the recorded release build may use these reviewed descriptions.
    const known = {
      ...published,
      revision: "0eb3d98894f1eb9b2f003e03669774fb1b4b2779",
      buildId: "5t44mfCZeNpgAW_yyyG24",
      at: "2026-12-21T11:40:00+00:00",
    };
    await web.publish(known, { ...published, slot: "green" });
    await button("Refresh changes").click();
    const card = page.locator("summary").filter({ hasText: "Linked Substo admins" });
    await card.press("Enter");
    await page.getByText(/Each Location needs its own pairing/).waitFor();
    await page.getByText(/Companion and Ask AI relay both reported online/).waitFor();
    assert.equal(await page.getByText(/5t44mf/).count(), 0);
    await web.publish({ ...known, slot: "green", at: "2026-12-21T15:00:00+00:00" }, known);
    await button("Refresh changes").click();
    const repeated = page.locator("summary").filter({ hasText: /Published again · Linked Substo/ });
    await repeated.waitFor();
    assert.equal(await card.count(), 2);
    await repeated.press("Enter");
    await page.getByText(/reason for publishing it again is unknown/).waitFor();
    assert.equal(await page.getByText(/Companion and Ask AI relay both reported online/).isVisible(), false);
    assert.equal(await db.buildChatTurn.count(), count);
    assert.equal(await db.buildJob.count(), 0);
    assert.equal(await db.buildTalk.count(), 0);
    sql("-c", `UPDATE "BuildProjectMember" SET "revokedAt"=now()`);
    await button("Older changes").click();
    await page.getByText("DearBuild access denied", { exact: true }).waitFor();
    assert.equal(await page.getByRole("region", { name: "Recent changes" }).count(), 0);
    assert.equal((await post(request)).status, 403);
  },
);
