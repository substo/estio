import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { reportText, type Report } from "@/lib/build/chat-task";
import { note, release } from "./compare-owner-journey.test.fixture";
import { taskWorkspace } from "./owner-task.test.fixture";
import { origin } from "./offline-browser";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Saved comments shares only edited opt-in wording with a new Estio chat or a plan awaiting approval",
  { skip: !bin, timeout: 90000 }, async t => {
  const { session, relay, poll, db, sql } = await taskWorkspace(t, bin!);
  for (const name of ["20261224090000_dearbuild_tracked_threads","20261224150000_dearbuild_thread_sync",
    "20261224170000_dearbuild_project_threads","20261224180000_dearbuild_thread_knowledge","20261226090000_dearbuild_history",
    "20261231160000_dearbuild_launch_import","20261231170000_dearbuild_launch_outcomes","20261231190000_dearbuild_thread_review","20261231200000_dearbuild_background"])
    sql("-f","prisma/migrations/"+name+"/migration.sql");
  process.env.DEARBUILD_OWNER_HISTORY_ENABLED = "1";
  const { reportedReviewNoteColumns } = await import("@/lib/build/review-note-storage");
  const original = reportedReviewNoteColumns(Buffer.from(JSON.stringify(note)), {
    projectId: "estio-pilot", reviewerId: "private-admin", editionKey: "estio",
    origin: "https://estio.co", environment: "production", sessionVerifier: "d".repeat(64), release,
  });
  assert.ok(original);
  const saved = await db.buildReviewNote.create({ data: original });
  assert.equal(await relay(poll), null);
  const { page } = await session(390);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const mode = page.getByRole("combobox", { name: "Task mode" });
  const edition = page.getByRole("combobox", { name: "Edition", exact: true });
  const home = page.getByRole("textbox", { name: "Question", exact: true });
  const dialog = page.getByRole("dialog", { name: "Saved comments" });
  const comment = dialog.getByRole("checkbox", { name: "Include original comment" });
  const goal = dialog.getByRole("checkbox", { name: "Include original goal" });
  const draft = page.getByRole("region", { name: "Saved comment draft" });
  const preview = draft.getByRole("textbox");
  // Radix can restore the old opener after the frame that displays the new editor.
  await button("Saved comments").evaluate(opener => opener.addEventListener("focus", () => {
    if (document.querySelector("[data-comment-draft] textarea")) opener.dataset.returned = "true";
  }));
  const checkDraftFocus = async () => {
    await page.clock.runFor(450);
    assert.equal(await button("Saved comments").getAttribute("data-returned"),null,"Closing must not refocus the old dialog trigger");
    assert.ok(await preview.evaluate(input => {
      const rect = input.getBoundingClientRect();
      return document.activeElement===input && rect.top>=0 && rect.bottom<=innerHeight;
    }), "The saved comment editor stays focused and visible after the dialog closes");
  };
  const heading = "Studio Library · Add source in the Library header (reviewer-reported)";
  const homeText = "Unsent Home request";
  const open = async () => {
    await button("Saved comments").click();
    await dialog.getByRole("button", { name: /^Add source in the Library header/ }).click();
    await comment.waitFor();
    assert.equal(await comment.isChecked(), false);
    assert.equal(await goal.isChecked(), false);
  };
  const privateState = () => page.evaluate(() => JSON.stringify([location.href, window.history.state, localStorage, sessionStorage]));
  const calls = () => page.evaluate(() => window.dearBuildFixture.calls.map(c => ({url:c.url, input:c.input})));
  const historyUrl = origin + "/api/build/product-memory";
  await mode.selectOption("auto");
  await home.fill(homeText);
  await open();
  await button("Discuss this").press("Enter");
  assert.equal((await preview.inputValue()).trim(), heading);
  await checkDraftFocus();
  assert.ok(await button("Send question").isDisabled());
  await button("Discard draft").click();
  assert.equal(await home.inputValue(), homeText);
  const source = page.waitForResponse(response => response.url() === historyUrl &&
    response.request().postDataJSON().action === "read-review-note");
  await open();
  const originalRead = await (await source).json();
  await comment.check();
  await button("Discuss this").press("Enter");
  assert.equal(await preview.inputValue(), heading + "\n\nComment: " + note.comment);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const question = heading + "\n\n" + note.comment.trim().split("\n")[0] + " Why was it retained?";
  await preview.fill(question);
  await page.clock.runFor(1200);
  assert.doesNotMatch(JSON.stringify(await calls()), /Import video kept|Keep one copy|Why was it retained/);
  assert.doesNotMatch(await privateState(), /Import video kept|Keep one copy|Why was it retained|abcdef01/);
  assert.equal(await relay(poll), null);
  const held = Promise.withResolvers<void>();
  await page.route(historyUrl, async route => {
    await held.promise;
    await route.fulfill({ status: 200, json: originalRead });
  }, { times: 1 });
  const pending = page.waitForRequest(historyUrl);
  await button("Send question").click();
  const late = await pending;
  assert.deepEqual(late.postDataJSON(), { action: "read-review-note", eventId: note.eventId });
  await edition.selectOption("substo");
  assert.equal(await draft.count(), 0);
  held.resolve();
  await late.response();
  await edition.selectOption("estio");
  assert.equal(await preview.inputValue(), question);
  await page.route(historyUrl, route => route.fulfill({ status: 200, body: "null", contentType: "application/json" }), { times: 1 });
  await button("Send question").click();
  await draft.getByText(/Couldn’t verify this draft/).waitFor();
  assert.equal(await preview.inputValue(), question);
  assert.equal(await db.buildChatTurn.count(), 0);
  await button("Send question").press("Enter");
  await page.getByText("Waiting for the Mac…").first().waitFor();
  const ask = await relay(poll);
  const ticket = { id: ask.id, claim: ask.claim, thread: randomUUID() };
  const { prompt } = await relay({ ...ticket, action: "release" });
  assert.ok(prompt.includes(question));
  assert.doesNotMatch(prompt, /Keep one copy|Keep my original notes/);
  const stored = await db.buildChatTurn.findUniqueOrThrow({ where: { id: ask.id } });
  assert.equal(stored.workflow, null);
  assert.equal(stored.question, question);
  assert.equal(stored.app, "estio");
  assert.equal(stored.productId, null);
  await relay({ ...ticket, action: "finish", run: randomUUID(), answer: "The URL identifies the source." });
  await page.clock.runFor(3500);
  assert.equal(await home.inputValue(), homeText);
  assert.equal(await mode.inputValue(), "auto");

  await page.setViewportSize({ width: 1280, height: 900 });
  await open();
  await goal.check();
  await button("Create a task").click();
  await draft.getByText("Review plan · Estio").waitFor();
  await checkDraftFocus();
  assert.equal(await preview.inputValue(), heading + "\n\nGoal: " + note.goal);
  const request = heading + "\n\n" + note.goal.trim() + " Explain the import result.";
  await preview.fill(request);
  assert.equal(await relay(poll), null);
  assert.equal(await db.buildChatTurn.count(), 1);
  await button("Create plan").press("Enter");
  await page.getByText("Waiting for the Mac…").first().waitFor();
  const job = await relay(poll);
  assert.equal(job.workflow.stage, "plan");
  assert.equal(job.workflow.options.mode, "review");
  assert.equal(job.workflow.options.push, false);
  const turn = await db.buildChatTurn.findUniqueOrThrow({ where: { id: job.id } });
  assert.equal(turn.app, "estio");
  assert.equal(turn.question, request);
  assert.equal(turn.productId, null);
  const task = { id: job.id, claim: job.claim, thread: randomUUID() };
  const plan = await relay({ ...task, action: "release" });
  assert.ok(plan.prompt.includes(request));
  assert.doesNotMatch(plan.prompt, /Import video kept|Keep my original notes/);
  const sends = (await calls()).filter(c => (c.input as {action?:string} | null)?.action === "send");
  assert.equal(sends.length, 2);
  for (const secret of [note.eventId, homeText, release.buildId, "sessionVerifier", "viewportClass", "placement"])
    assert.ok(!JSON.stringify([sends, prompt, plan.prompt]).includes(secret), secret);
  assert.doesNotMatch(await privateState(), /Import video kept|Keep one copy|Explain the import result|abcdef01/);
  const result: Report = { ok:true, what:"Import status", why:"Clarity", how:"Show result", checks:"Check on phones",
    steps:[{title:"Explain the result",difficulty:"easy"}],modelPlan:{steps:[{route:"sol-low",delegate:false,reason:"Local wording"}],
      verify:{route:"sol-high",reason:"Review wording"}} };
  await relay({ ...task, action:"finish", run:randomUUID(), answer:reportText(result), completion:{head:"a".repeat(40),result} });
  await page.clock.runFor(3500);
  await button("Approve plan and models").waitFor();
  assert.equal(await relay(poll), null);
  assert.equal(await db.buildChatTurn.count(), 2);
  assert.deepEqual(await db.buildReviewNote.findMany(), [saved]);
  assert.equal(await home.inputValue(), homeText);
  assert.equal(await mode.inputValue(), "auto");

  // A real denial during the final history read also clears the original Home draft.
  await open();
  await comment.check();
  await goal.check();
  await button("Discuss this").click();
  assert.equal(await preview.inputValue(), heading + "\n\nComment: " + note.comment + "\n\nGoal: " + note.goal);
  process.env.DEARBUILD_OWNER_HISTORY_ENABLED = "0";
  await button("Send question").click();
  await page.getByRole("alert").getByText("DearBuild access denied").waitFor();
  assert.equal(await draft.count(), 0);
  assert.equal(await db.buildChatTurn.count(), 2);
  assert.equal(await relay(poll), null);
});
