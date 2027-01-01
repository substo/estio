import { symlink, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { note, release } from "./compare-owner-journey.test.fixture";
import { taskWorkspace } from "./owner-task.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Saved comments opens a separate Ask only question without copying private feedback or starting work",
  { skip: !bin, timeout: 60000 }, async t => {
  const { session, relay, poll, db, web, sql } = await taskWorkspace(t, bin!);
  for (const name of ["20261224090000_dearbuild_tracked_threads","20261224150000_dearbuild_thread_sync",
    "20261224170000_dearbuild_project_threads","20261224180000_dearbuild_thread_knowledge","20261226090000_dearbuild_history","20261231160000_dearbuild_launch_import","20261231170000_dearbuild_launch_outcomes","20261231190000_dearbuild_thread_review","20261231200000_dearbuild_background"])
    sql("-f","prisma/migrations/"+name+"/migration.sql");
  await web.publish(release, { ...release, revision: "c".repeat(40), slot: "green" });
  // Run the real release producer against the isolated slot. No web test
  // should succeed with a handwritten positive result.
  const root = resolve(web.artifact(".."));
  for (const dir of ["lib", "node_modules"]) await symlink(resolve(dir),resolve(root,dir));
  const {importCheck}=require("../../../scripts/dearbuild-release-graph.cjs");
  assert.equal(importCheck(root,{
    head:release.revision, buildId:release.buildId, fingerprint:release.fingerprint,
  }),true);
  process.env.DEARBUILD_OWNER_HISTORY_ENABLED = "1";
  process.env.DEARBUILD_REVIEW_ENVIRONMENT = "production";
  const { reportedReviewNoteColumns, reviewNoteColumns } = await import("@/lib/build/review-note-storage");
  const capture = {
    projectId: "estio-pilot", reviewerId: "private-admin", editionKey: "estio",
    origin: "https://estio.co", environment: "production", sessionVerifier: "d".repeat(64), release,
  } as const;
  const original = reportedReviewNoteColumns(Buffer.from(JSON.stringify(note)), capture);
  assert.ok(original);
  const saved = await db.buildReviewNote.create({ data: original });
  assert.equal(await relay(poll), null);
  const { page } = await session(390);
  const home = page.getByRole("textbox", { name: "Question", exact: true });
  await home.fill("My unsent Home draft");
  await page.getByRole("button", { name: "Saved comments", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Saved comments" });
  await dialog.getByRole("button", { name: /^Add source in the Library header/ }).click();
  await dialog.getByText("Reviewer-reported", { exact: true }).waitFor();
  const link = dialog.getByRole("link", { name: "Open original target in Ask AI" });
  assert.equal(await link.count(), 1);
  assert.equal(await link.getAttribute("href"), "/dearbuild#plan-studio.library.add-source");
  assert.match(await link.getAttribute("rel") ?? "", /noreferrer/);
  const context = page.context();
  await context.addInitScript("window.useBrowserBuildRequests = true; window.ownerDashboardFixtures = true");
  const popup = context.waitForEvent("page");
  await link.press("Enter");
  const chat = await popup;
  chat.setDefaultTimeout(7500);
  const picker = chat.getByRole("region", { name: "Library selection" });
  await picker.getByRole("combobox").selectOption({ label: "Import video · revision 1" });
  await picker.getByText("No recent Ask only chat matches this feature revision.").waitFor();
  assert.equal(await picker.getByText("Continue a recent chat").count(), 0);
  assert.ok(await chat.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const draft = chat.getByRole("textbox", { name: "Question", exact: true });
  const ask = picker.getByRole("button", { name: "Ask a question", exact: true });
  await draft.fill("Keep this draft");
  assert.ok(await ask.isDisabled());
  await draft.fill("");
  await chat.getByRole("combobox", { name: "Task mode" }).selectOption("auto");
  await ask.press("Enter");
  assert.equal(await chat.getByRole("combobox", { name: "Task mode" }).inputValue(), "ask");
  const heading = "Studio Library · Add source in the Library header (reviewer-reported)";
  assert.equal((await draft.inputValue()).trim(), heading);
  const submit = chat.getByRole("button", { name: "Send question", exact: true });
  assert.ok(await submit.isDisabled());
  assert.ok(await chat.getByText("Describe your question below the Library target.", { exact: true }).isVisible());
  assert.equal(await relay(poll), null);
  const text = heading + "\n\nWhat happens to duplicate videos?";
  await draft.fill(text);
  const result = chat.getByRole("region", {name:"Isolated import check"});
  await result.waitFor();
  assert.match(await result.innerText(), /kept the original notes/);
  assert.match(await result.innerText(), /simulated/i);
  assert.ok(await chat.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await submit.click();
  await chat.getByText("Waiting for the Mac…").first().waitFor();
  const job = await relay(poll);
  const stored = await db.buildChatTurn.findUniqueOrThrow({ where: { id: job.id } });
  assert.equal(stored.workflow, null);
  assert.equal(stored.productId, "pilot-20261220-studio-source-import");
  assert.equal(stored.revision, 1);
  assert.equal(stored.question, text);
  const ticket = { id: job.id, claim: job.claim, thread: randomUUID() };
  const { prompt } = await relay({ ...ticket, action: "release" });
  assert.ok(prompt.includes(text));
  assert.match(prompt, /Isolated import check.*aaaaaaaaaaaa.*kept the original notes/);
  assert.match(prompt, /not a live measurement/i);
  for (const secret of [note.eventId, note.comment.trim(), note.goal.trim(), "My unsent Home draft", release.buildId])
    assert.ok(!prompt.includes(secret));
  await relay({ ...ticket, action: "finish", run: randomUUID(), answer: "Check for the existing video first." });
  const { page: other } = await session(1280);
  await other.getByRole("button", { name: "Chats", exact: true }).click();
  await other.getByRole("button", { name: /Studio Library · Add source/ }).first().click();
  await other.getByText("Check for the existing video first.", { exact: true }).waitFor();
  await other.getByRole("link", { name: "Find in Library" }).waitFor();
  await other.getByRole("button", { name: "Open in Product · Import video" }).click();
  const productCheck = other.getByRole("region", {name:"Isolated import check"});
  await productCheck.waitFor();
  await writeFile(web.artifact("dearbuild-import-check.json"), "{}");
  const refreshed = other.waitForResponse(r=>r.request().headers()["x-dearbuild-import-check"]==="v2");
  await productCheck.getByRole("button",{name:"Recheck build"}).click();
  const body = await (await refreshed).json();
  assert.ok(Array.isArray(body.tasks));
  assert.deepEqual(body.importCheck,{app:"estio",commit:null});
  await productCheck.waitFor({state:"detached"});
  const missing = other.getByRole("region", {name:"Import result unavailable"});
  await missing.getByText("No verified repeat-import result is available for this build.").waitFor();
  assert.doesNotMatch(await missing.innerText(), /aaaaaaaaaaaa|kept the original notes/);
  assert.equal(importCheck(root,{
    head:release.revision, buildId:release.buildId, fingerprint:release.fingerprint,
  }),true);
  await missing.getByRole("button",{name:"Recheck build"}).press("Enter");
  await productCheck.getByText(/kept the original notes/).waitFor();
  assert.equal(await missing.count(),0);
  // A fresh tab after the first answer must offer that exact conversation.
  const second = context.waitForEvent("page");
  await link.click();
  const revisit = await second;
  revisit.setDefaultTimeout(7500);
  const target = revisit.getByRole("region", { name: "Library selection" });
  await target.getByRole("combobox").selectOption({ label: "Import video · revision 1" });
  await target.getByText("Continue a recent chat").press("Enter");
  await target.getByRole("button", { name: /Studio Library · Add source/ }).click();
  const attach = revisit.getByRole("button", { name: "Add target to reply" });
  await attach.waitFor();
  const chatHash = "#!chats/"+stored.threadId;
  assert.equal(new URL(revisit.url()).hash,chatHash);
  // A changed address can precede the next render. Keep the wrong chat empty.
  await revisit.evaluate(hash=>history.replaceState(history.state,"",hash),"#!chats/"+randomUUID());
  await attach.click();
  assert.equal(await revisit.getByRole("textbox", { name: "Reply", exact: true }).inputValue(),"");
  await revisit.evaluate(hash=>history.replaceState(history.state,"",hash),chatHash);
  await attach.click();
  assert.equal((await revisit.getByRole("textbox", { name: "Reply", exact: true }).inputValue()).trim(), heading);
  assert.ok(await revisit.getByRole("button", { name: "Send reply" }).isDisabled());
  assert.equal(await db.buildChatTurn.count(), 1);
  await page.keyboard.press("Escape");
  assert.equal(await home.inputValue(), "My unsent Home draft");
  assert.deepEqual(await db.buildReviewNote.findMany(), [saved]);
  // Old records have no selection provenance. An arbitrary rectangle is
  // not one of the nine fixed areas in the picker.
  const region = reportedReviewNoteColumns(Buffer.from(JSON.stringify({ ...note, eventId: randomUUID(),
    selection: { kind: "region", routeTemplate: "/studio/library", viewportClass: "narrow",
      frame: "library-root-v1", bounds: { left: 91, top: 241, right: 700, bottom: 824 } } })), capture);
  const legacy = reviewNoteColumns(Buffer.from(JSON.stringify({ ...note, eventId: randomUUID(),
    selection: { kind: "page", routeTemplate: "/studio/library", viewportClass: "wide" } })), capture);
  assert.ok(region && legacy);
  await db.buildReviewNote.createMany({ data: [region, legacy] });
  await page.getByRole("button", { name: "Saved comments", exact: true }).click();
  await dialog.getByRole("button", { name: /^Area of the Library page/ }).click();
  const pickAgain = dialog.getByRole("link", { name: "Select the area again in Library" });
  assert.equal(await pickAgain.getAttribute("href"), "/studio/library?dearbuild=plan");
  assert.equal(await link.count(), 0);
  await dialog.getByRole("button", { name: "Back to recent comments" }).click();
  await dialog.getByRole("button", { name: /^Library page/ }).click();
  await dialog.getByRole("heading", { name: "Original comment" }).waitFor();
  assert.equal(await link.count(), 0);
  assert.equal(await pickAgain.count(), 0);
  assert.equal(await relay(poll), null);
});
