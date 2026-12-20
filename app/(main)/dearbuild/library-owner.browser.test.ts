import assert from "node:assert/strict";
import test from "node:test";
import { ownerBriefingPreview } from "@/lib/build/briefing-preview-api";
import { briefingLimits } from "@/lib/build/briefing-query";
import { profilesSpec } from "@/lib/build/contract";
import { pendingDecisions } from "@/lib/build/pending-decisions-api";
import { ownerIdentityRequest } from "@/lib/build/product-identity-api";
import { ownerMemoryPage, ownerMemoryReceipt, type OwnerMemoryTarget } from "@/lib/build/product-memory-api";
import { ownerDiscussions } from "@/lib/build/subject-discussions-api";
import { ownerOverview } from "@/lib/build/product-overview-api";
import { scanSources } from "@/lib/build/scanner";
import { libraryBriefingCases, libraryRules } from "@/lib/build/test-fixtures/library-history.test.data";
import { denied } from "./offline-browser";
import { openOwner } from "./offline-owner.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const library = "app/(main)/studio/(tenant)/library/page.tsx";
const question = libraryBriefingCases.estio.text;
const editions = {
  estio: {
    name: "Estio", words: "  I added the same URL twice.\n\n  Keep my original notes 📝.  ",
    reason: "  Private Estio source reason.\n ", rule: libraryRules.current, review: "Keep one copy and retain human input.",
  },
  substo: {
    name: "Substo", words: "  I want each repeated URL to appear separately.  ",
    reason: "Private Substo source reason.", rule: libraryRules.substo, review: "Each import needs independent notes.",
  },
};
type Edition = keyof typeof editions;
type Owner = Awaited<ReturnType<typeof openOwner>>;
const memory = "POST /api/build/product-memory";
const identity = "POST /api/build/product-identity";
const workspace = "GET /api/build";

async function history(owner: Owner, target: OwnerMemoryTarget) {
  const { input, output } = await owner.next(memory);
  assert.deepEqual(input, { action: "read", target, afterPosition: 0 });
  const result = ownerMemoryPage.parse(output);
  assert.deepEqual(result.target, target);
  assert.equal(result.nextPosition, null);
  return result.items;
}

async function recordEdition(owner: Owner, id: string, app: Edition) {
  const { page, next } = owner;
  const { ownerMemoryCommand } = await import("@/lib/build/product-memory-store");
  const target = { app, subjectId: id, kind: "feature", nodeRevision: 1 } as const;
  const { name, words, reason, rule, review } = editions[app];
  const press = (name: string) => page.getByRole("button", { name, exact: true }).press("Enter");
  const field = (name: string) => page.getByRole("textbox", { name, exact: true });
  const current = page.getByRole("heading", { name: "Current decisions and goals" }).locator("..");
  await press(name);
  assert.deepEqual(await history(owner, target), []);
  await field("Your exact words").fill(words);
  await field("Reason").fill(reason);
  await press("Record feedback");

  async function write(action: string, expectedRevision: number) {
    const { input, output } = await next(memory);
    const receipt = ownerMemoryReceipt.parse(output);
    const { recordId, eventId, revision, duplicate } = receipt;
    assert.equal(duplicate, false);
    assert.equal(revision, expectedRevision + 1);
    const command = ownerMemoryCommand.parse((input as { command: unknown }).command);
    assert.deepEqual(input, { action: "write", target, command });
    assert.equal(command.action, action);
    assert.equal(command.expectedRevision, expectedRevision);
    assert.equal(command.recordId, recordId);
    assert.equal(command.eventId, eventId);
    const items = await history(owner, target);
    const row = items.at(-1)!;
    assert.partialDeepStrictEqual(row, { recordId, eventId, revision, at: receipt.at });
    return row;
  }

  const original = await write("feedback", 0);
  assert.equal(original.text, words);
  assert.equal(original.reason, reason);
  await page.getByText(/^Feedback ·/).press("Enter");
  const feedback = { recordId: original.recordId, revision: 1 };
  async function propose(text: string, revision: number) {
    await press(revision ? "Propose edit" : "Propose decision");
    await field("Proposed decision").fill(text);
    await field("Proposal reason").fill("Private draft rationale " + revision);
    await press("Save proposal");
    const draft = await write(revision ? "edit" : "draft", revision);
    assert.equal(draft.text, text);
    assert.equal(draft.status, "draft");
    assert.deepEqual(draft.feedback, feedback);
    return draft;
  }
  async function accept(text: string, reason: string, revision: number) {
    const draft = await propose(text, revision);
    await press("Review proposal");
    assert.deepEqual((await history(owner, target)).at(-1), draft);
    await field("Review reason").fill(reason);
    await press(revision ? "Replace current decision" : "Accept decision");
    const accepted = await write(revision ? "supersede" : "accept", revision + 1);
    assert.equal(accepted.recordId, draft.recordId);
    assert.equal(accepted.current, true);
    assert.equal(accepted.text, text);
    assert.equal(accepted.reason, reason);
    assert.deepEqual(accepted.feedback, feedback);
    await current.getByText(text, { exact: true }).waitFor();
    return accepted;
  }
  if (app === "substo") return { original, decision: await accept(rule, review, 0) };
  const earlier = await accept(libraryRules.previous, "Confirm before a duplicate import.", 0);
  const decision = await accept(rule, review, 2);
  assert.equal(decision.recordId, earlier.recordId);
  // A genuinely pending edit must stay distinct from current guidance on reload and in the briefing.
  assert.equal((await propose(libraryRules.proposed, 4)).recordId, decision.recordId);
  await current.getByText(rule, { exact: true }).waitFor();
  return { original, decision };
}

test("Library owner goes from a scanned page to reviewed guidance, renamed Product overviews, Talk and briefing",
  { skip: !bin, timeout: 90_000 }, async t => {
  const owner = await openOwner(t, bin!, 390);
  const { page, db, project, next, session } = owner;
  const { reconcile } = await import("@/lib/build/store");
  const scan = scanSources("b".repeat(40), [library], () => "export default function Library() { return null; }");
  const pageId = scan.files[0].id;
  assert.equal((await reconcile(project, scan)).changed, 1);
  const profiles = profilesSpec.parse([{ id: "fake", enabled: true, model: "fake", provider: "fake", account: "test",
    billing: "subscription", options: {}, quotaBucket: "test", taskTypes: ["review"], tools: ["git-read"],
    dataScope: "estio-repository", quality: 3, concurrency: 1, maxAttempts: 1, fallbacks: [] }]);
  const control = await db.buildControl.update({ where: { id: "build" }, data: { profiles, paused: true } });
  const press = (name: string) => page.getByRole("button", { name, exact: true }).press("Enter");
  const name = page.getByRole("textbox", { name: "Name", exact: true });
  const appMap = page.getByRole("region", { name: "The app" });
  await next(workspace);
  await appMap.getByRole("button", { name: /^Studio/ }).press("Enter");
  await appMap.getByRole("button", { name: /^Library/ }).press("Enter");
  await press("Describe missing feature");
  const purpose = "Save video URLs in Library without losing human notes.";
  await name.fill("Add source");
  await page.getByLabel("Purpose", { exact: true }).fill(purpose);
  await page.getByLabel("Primary area").selectOption("Studio");
  await page.getByRole("combobox", { name: "Edition", exact: true }).selectOption("both");
  await press("Review details");
  await press("Create feature");
  const create = await next(identity);
  const { id } = ownerIdentityRequest.parse(create.input);
  assert.deepEqual(create.input, { action: "create-feature-from-page", id, pageId, pageRevision: 1,
    name: "Add source", purpose, app: "both", primaryArea: "Studio" });
  assert.deepEqual(create.output, { id, revision: 1 });
  await next(workspace);
  const row = page.locator('[id="item-' + id + '"]');
  await row.getByText(/Confirmed .*You can record feedback/).waitFor();
  await press("Decisions and feedback");
  const saved = {
    estio: await recordEdition(owner, id, "estio"),
    substo: await recordEdition(owner, id, "substo"),
  };
  await press("Close decisions and feedback");
  assert.equal(await db.buildMemoryEvent.count(), 9);
  assert.equal(await db.buildJob.count(), 0);
  assert.equal(await db.buildTalk.count(), 0);
  assert.deepEqual(await db.buildControl.findFirstOrThrow(), control);

  await press("Edit name and aliases");
  await name.fill("Import video");
  const keep = page.getByRole("checkbox", { name: /Keep “Add source”/ });
  assert.equal(await keep.isChecked(), false);
  await keep.check();
  await press("Review details");
  await press("Confirm name");
  const rename = await next(identity);
  assert.deepEqual(rename.input, { action: "confirm-feature", id, revision: 1, app: "both", primaryArea: "Studio",
    name: "Import video", aliases: ["Add source"], priorKeys: [] });
  assert.deepEqual(rename.output, { id, revision: 2 });
  await next(workspace);
  await row.getByText(/Confirmed .*You can record feedback/).waitFor();
  await page.reload();
  await next(workspace);
  const search = page.getByRole("searchbox");
  await search.fill("Add source");
  await search.press("Enter");
  const alias = await next("POST /api/build/product-link");
  assert.deepEqual(alias.input, { alias: "Add source" });
  assert.deepEqual(alias.output, { kind: "subject", id, primaryArea: "Studio" });
  await row.getByRole("button", { name: "Product overview", exact: true }).press("Enter");
  assert.equal(await page.evaluate(() => location.hash), "#!subject/" + id);
  assert.deepEqual(await db.buildEdge.findMany({ select: { fromId: true, kind: true, toId: true } }),
    [{ fromId: pageId, kind: "contains", toId: id }]);
  const journals = () => db.buildMemoryEvent.findMany({ orderBy: { eventId: "asc" } });
  const before = await journals();
  const panel = row.getByRole("region", { name: "Product overview" });
  await panel.getByText("Choose an edition for this shared record.").waitFor();
  for (const app of ["estio", "substo"] as const) {
    const { name, words, reason, rule, review } = editions[app];
    await panel.getByRole("button", { name, exact: true }).press("Enter");
    const { input, output } = await next(memory);
    const selection = { id, revision: 2, app };
    const { decision, original } = saved[app];
    const citation = { app, subjectId: id };
    assert.deepEqual(input, { action: "overview", target: selection });
    assert.deepEqual(ownerOverview.parse(output), {
      status: "found", subject: { ...selection, name: "Import video", kind: "feature", scope: "both" },
      scopes: [{ app, omitted: 0, accepted: [{
        kind: "decision", text: rule, reason: review,
        citation: { ...citation, recordId: decision.recordId, revision: decision.revision },
        feedbackCitation: { ...citation, recordId: original.recordId, revision: 1 },
      }] }, { app: "both", accepted: [], omitted: 0 }],
      openWork: { status: "unknown", proposals: [], tasks: [] }, release: { status: "unknown" },
    });
    await panel.getByText(rule, { exact: true }).waitFor();
    await panel.getByText("Open work is unknown.", { exact: true }).waitFor();
    await panel.getByText(/Release status is unknown/).waitFor();
    const details = panel.locator("details").filter({ hasText: "Reason and citations" });
    assert.equal(await details.getByText(review, { exact: true }).isVisible(), false);
    await details.locator("summary").press("Enter");
    await details.getByText(review, { exact: true }).waitFor();
    await details.getByText(`Accepted revision · ${name} · revision ${decision.revision}`, { exact: false }).waitFor();
    await details.getByText(`Subject ${id} · Record ${decision.recordId}`, { exact: true }).waitFor();
    await details.getByText(`Original feedback · ${name} · revision 1`, { exact: false }).waitFor();
    await details.getByText(`Subject ${id} · Record ${original.recordId}`, { exact: true }).waitFor();
    const content = await panel.textContent() ?? "";
    for (const hidden of [words.trim(), reason.trim(), libraryRules.previous, libraryRules.proposed,
      app === "estio" ? libraryRules.substo : libraryRules.current]) assert.ok(!content.includes(hidden));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  }
  await press("Close product overview");
  assert.deepEqual(await journals(), before);
  assert.equal(await db.buildJob.count(), 0);
  assert.equal(await db.buildTalk.count(), 0);
  assert.deepEqual(await db.buildControl.findFirstOrThrow(), control);
  await row.getByRole("button", { name: "Decisions and feedback" }).press("Enter");
  for (const app of ["estio", "substo"] as const) {
    const { name, words, reason, rule, review } = editions[app];
    await press(name);
    const items = await history(owner, { subjectId: id, nodeRevision: 2, app, kind: "feature" });
    assert.deepEqual(items[0], saved[app].original);
    assert.deepEqual(items.filter(i => i.current), [{ ...saved[app].decision, head: app === "substo" }]);
    if (app === "estio") {
      assert.partialDeepStrictEqual(items.at(-1), { revision: 5, status: "draft", text: libraryRules.proposed });
      await page.getByRole("heading", { name: "Pending changes" }).locator("..").getByText(libraryRules.proposed).waitFor();
    }
    const current = page.getByRole("heading", { name: "Current decisions and goals" }).locator("..");
    await current.getByText(rule, { exact: true }).waitFor();
    await current.getByText("Reason", { exact: true }).press("Enter");
    await current.getByText(review, { exact: true }).waitFor();
    await current.getByRole("button", { name: "Show original feedback" }).press("Enter");
    const source = page.locator("details[open]").filter({ hasText: "Feedback ·" });
    for (const value of [words, reason]) assert.equal(await source.getByText(value, { exact: true }).textContent(), value);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  }
  await press("Close decisions and feedback");
  await press("Ask or change something");
  const subject = { id, revision: 2, app: "estio" } as const;
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Edition").selectOption("estio");
  await dialog.getByText("Import video · Estio", { exact: true }).waitFor();
  await dialog.getByRole("textbox", { name: "Message" }).fill(question);
  await press("Send");
  const talk = await next("POST /api/build");
  assert.deepEqual(talk.input, { action: "talk", subject, text: question });
  await next(workspace);
  const talks = await db.buildTalk.findMany();
  assert.equal(talks.length, 1);
  const [stored] = talks;
  assert.equal(stored.state, "queued");
  assert.equal(stored.threadId, null);
  assert.deepEqual(stored.profile, profiles[0]);
  const messages = stored.messages as { at: string; id: string }[];
  assert.deepEqual(stored.messages, [{ id: messages[0].id, role: "owner", text: question, at: messages[0].at, sent: false }]);
  assert.deepEqual(stored.plan, { subject, items: [], started: [], runId: "", at: messages[0].at });
  assert.partialDeepStrictEqual(talk.output, { id: stored.id, state: "queued", plan: stored.plan, messages: stored.messages });
  await dialog.getByText(question, { exact: true }).first().waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });

  await t.test("the renamed Library overview verifies the same queued discussion through both handlers", async () => {
    await press("Product overview");
    await panel.getByRole("button", { name: "Substo", exact: true }).press("Enter");
    await next(memory);
    await press("Open discussions");
    const other = await next(memory);
    assert.deepEqual(other.input, { action: "discussions", target: { ...subject, app: "substo" } });
    assert.deepEqual(ownerDiscussions.parse(other.output), {
      target: { ...subject, app: "substo" }, status: "unknown", truncated: false, items: [],
    });
    await panel.getByText(/No verified link was found/).waitFor();
    await panel.getByRole("button", { name: "Estio", exact: true }).press("Enter");
    await next(memory);
    await press("Open discussions");
    const list = await next(memory);
    assert.deepEqual(list.input, { action: "discussions", target: subject });
    assert.deepEqual(ownerDiscussions.parse(list.output), {
      target: subject, status: "verified", truncated: false,
      items: [{ talkId: stored.id, updatedAt: stored.updatedAt.toISOString(), subjectRevision: 2, review: false }],
    });
    const opener = panel.getByRole("button", { name: /^Discussion 1/ });
    await opener.press("Enter");
    const detail = await next(workspace, { talkId: stored.id });
    assert.deepEqual(detail.output, talk.output);
    await dialog.getByText(question, { exact: true }).first().waitFor();
    await dialog.getByRole("textbox", { name: "Message" }).waitFor();
    assert.equal(await dialog.getByRole("button", { name: "Preview guidance", exact: true }).count(), 0);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await panel.getByText("Import video · Estio", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => location.hash), "#!subject/" + id);
    await press("Close product overview");
    assert.deepEqual(await db.buildTalk.findMany(), [stored]);
    assert.deepEqual(await journals(), before);
    assert.equal(await db.buildJob.count(), 0);
    assert.deepEqual(await db.buildControl.findFirstOrThrow(), control);
  });

  await t.test("the private preview reads each edition for a new draft while the previous question stays queued", async () => {
    const state = () => Promise.all([
      journals(), db.buildNode.findMany({ orderBy: { id: "asc" } }), db.buildEdge.findMany({ orderBy: { id: "asc" } }),
      db.buildJob.findMany(), db.buildTalk.findMany(), db.buildControl.findFirstOrThrow(),
    ]);
    const beforePreview = await state();
    const count = () => page.evaluate(() => window.dearBuildFixture.calls.length);
    const priorCalls = await count();
    await press("Ask or change something");
    const draft = "  " + question + "  ";
    const message = dialog.getByRole("textbox", { name: "Message" });
    await message.fill(draft);
    await press("Preview guidance");
    const preview = dialog.getByRole("region", { name: "Guidance preview" });
    assert.equal(await count(), priorCalls);
    for (const app of ["estio", "substo"] as const) {
      await dialog.getByRole("group", { name: "Product subject" }).getByRole("combobox").selectOption(app);
      assert.equal(await preview.getByText(/^Guidance preview · /).count(), 0);
      await press("Run preview");
      const { input, output } = await next(memory);
      const selection = { ...subject, app };
      const { name, rule, review, words, reason } = editions[app];
      const { original, decision } = saved[app];
      const citation = { app, subjectId: id };
      assert.deepEqual(input, { action: "preview", app, question: draft, selection });
      assert.deepEqual(ownerBriefingPreview.parse(output), {
        match: "explicit", status: "found", reason: null, incomplete: true, limits: briefingLimits,
        subject: { ...selection, name: "Import video", kind: "feature", scope: "both" },
        scopes: [{ app, omitted: 0, accepted: [{
          kind: "decision", text: rule, reason: review,
          citation: { ...citation, recordId: decision.recordId, revision: decision.revision },
          feedbackCitation: { ...citation, recordId: original.recordId, revision: 1 },
        }] }, { app: "both", accepted: [], omitted: 0 }],
        openWork: { status: "unknown", reason: null, items: [] }, release: { status: "unknown" },
      });
      await preview.getByText(rule, { exact: true }).waitFor();
      await preview.getByText("Reason and citations", { exact: true }).press("Enter");
      await preview.getByText(review, { exact: true }).waitFor();
      await preview.getByText(`Accepted revision · ${name} · revision ${decision.revision}`, { exact: false }).waitFor();
      await preview.getByText(`Original feedback · ${name} · revision 1`, { exact: false }).waitFor();
      const content = await preview.textContent() ?? "";
      for (const hidden of [words.trim(), reason.trim(), libraryRules.previous, libraryRules.proposed,
        app === "estio" ? libraryRules.substo : libraryRules.current]) assert.ok(!content.includes(hidden));
      assert.equal(await message.inputValue(), draft);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    }
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert.equal(await count(), priorCalls + 2);
    assert.deepEqual(await state(), beforePreview);
  });

  const { readAgentBriefing } = await import("@/lib/build/agent-briefing");
  for (const app of ["estio", "substo"] as const) {
    const result = await readAgentBriefing({ app, question });
    assert.ok("subject" in result);
    assert.equal(result.status, "advisory");
    assert.equal(result.match, "advisory");
    assert.deepEqual(result.subject, { ...subject, app, name: "Import video", kind: "feature", scope: "both" });
    const scope = { app, projectId: project.projectId, subjectId: id };
    const { original, decision } = saved[app];
    assert.deepEqual(result.scopes, [{ app, omitted: 0, accepted: [{
      kind: "decision", text: editions[app].rule, reason: editions[app].review,
      citation: { ...scope, recordId: decision.recordId, revision: app === "estio" ? 4 : 2 },
      feedbackCitation: { ...scope, recordId: original.recordId, revision: 1 },
    }] }, { app: "both", accepted: [], omitted: 0 }]);
    assert.deepEqual(result.openWork, { status: "unknown", reason: null, items: [] });
    assert.deepEqual(result.release, { status: "unknown" });
    assert.equal(result.incomplete, true);
    const selected = await readAgentBriefing({ app, question, selection: { ...subject, app } });
    assert.ok("subject" in selected);
    assert.equal(selected.match, "explicit");
    assert.deepEqual(selected.subject, result.subject);
    assert.deepEqual(selected.scopes, result.scopes);
    const { promptBlock, ...data } = result;
    assert.deepEqual(JSON.parse(promptBlock.split("\n").at(-2)!), data);
    assert.doesNotMatch(promptBlock, /I added the same URL|I want each repeated URL|Private |submissionId|eventId|aliases/);
    for (const hidden of [libraryRules.previous, libraryRules.proposed, app === "estio" ? libraryRules.substo : libraryRules.current])
      assert.ok(!promptBlock.includes(hidden));
  }
  const stale = await readAgentBriefing({ app: "estio", question, selection: { ...subject, revision: 1 } });
  assert.ok("match" in stale);
  assert.equal(stale.match, "none");
  assert.equal(stale.reason, "identity");
  assert.ok(!("subject" in stale) && !("scopes" in stale));
  assert.ok(!stale.promptBlock.includes(id));

  await t.test("lost receipt on the empty shared history requires an exact owner retry", async () => {
    await press("Decisions and feedback");
    await press("Shared history");
    const target = { app: "both", subjectId: id, kind: "feature", nodeRevision: 2 } as const;
    assert.deepEqual(await history(owner, target), []);
    const text = "  Shared note.\nKeep these spaces 📝.  ", reason = "Private shared reason.";
    await page.getByRole("textbox", { name: "Your exact words" }).fill(text);
    await page.getByRole("textbox", { name: "Reason", exact: true }).fill(reason);
    const count = () => page.evaluate(() => window.dearBuildFixture.calls.length);
    const priorCalls = await count();
    await press("Record feedback");
    // Discard the real success only after the handler has committed.
    const first = await next(memory, { loseReceipt: true });
    const receipt = ownerMemoryReceipt.parse(first.output);
    assert.equal(receipt.duplicate, false);
    assert.equal(receipt.revision, 1);
    const events = () => db.buildMemoryEvent.findMany({ where: { app: "both" } });
    const committed = await events();
    assert.equal(committed.length, 1);
    const { recordId, eventId, at } = committed[0];
    const { submissionId } = (first.input as { command: { submissionId: string } }).command;
    assert.equal(new Set([recordId, eventId, submissionId]).size, 3);
    assert.deepEqual(first.input, { action: "write", target, command: {
      action: "feedback", recordId, eventId, submissionId, expectedRevision: 0, text, reason,
    } });
    assert.deepEqual(receipt, { recordId, eventId, at: at.toISOString(), revision: 1, duplicate: false });
    await page.getByText(/couldn’t confirm whether/).waitFor();
    assert.equal(await count(), priorCalls + 1);
    await press("Retry same feedback");
    const retry = await next(memory);
    assert.equal(retry.body, first.body);
    assert.deepEqual(retry.output, { ...receipt, duplicate: true });
    const items = await history(owner, target);
    assert.equal(items.length, 1);
    assert.equal(items[0].eventId, eventId);
    assert.equal(items[0].text, text);
    await page.getByText("Feedback recorded.", { exact: true }).waitFor();
    assert.deepEqual(await events(), committed);
  });

  await t.test("Needs you rejects a superseded Library draft, then records one exact replacement", async () => {
    await press("Close decisions and feedback");
    const target = { app: "estio", subjectId: id, kind: "feature", nodeRevision: 2 } as const;
    const { original, decision } = saved.estio;
    const { recordId } = decision;
    const panel = page.getByRole("region", { name: "Review decisions" });
    const opener = "Review decision for Import video · Estio";
    const reason = panel.getByRole("textbox", { name: "Review reason" });
    const replace = panel.getByRole("button", { name: "Replace current decision" });
    const staleReason = "I reviewed only the first proposal.";
    const freshReason = "Keep the original notes and the new capture.";
    const text = "Save the new capture separately and preserve human notes.";
    async function list() {
      const result = await next(memory);
      assert.deepEqual(result.input, { action: "pending-decisions" });
      return pendingDecisions.parse(result.output);
    }
    async function read(afterPosition: number) {
      const result = await next(memory);
      assert.deepEqual(result.input, { action: "read", target, afterPosition });
      return ownerMemoryPage.parse(result.output);
    }
    async function select(revision: number, eventId: string) {
      await press(opener);
      const { items, related } = await read(revision);
      assert.equal(items.length, 1);
      assert.partialDeepStrictEqual(items[0], { head: true, status: "draft", activeRevision: 4, recordId, revision, eventId });
      assert.deepEqual(related, [original, { ...decision, head: false }]);
      await panel.getByText(items[0].text, { exact: true }).waitFor();
      await panel.getByText(decision.text, { exact: true }).waitFor();
      assert.equal(await panel.getByText(original.text, { exact: true }).count(), 2);
      assert.equal(await reason.inputValue(), "");
      assert.ok(await replace.isDisabled());
    }
    await press("Review decisions");
    const first = await list();
    assert.ok(first.status === "complete");
    const eventId = first.items[0].eventId;
    const ref = { target, recordId, kind: "decision", revision: 5, position: 6, eventId };
    assert.deepEqual(first.items, [ref]);
    await next(workspace);
    await select(5, eventId);
    await reason.fill(staleReason);

    // Simulate another open editor. The fixture sends this competing edit
    // through the same middleware, handler and disposable journal.
    const edit = { action: "edit", expectedRevision: 5, recordId, eventId: crypto.randomUUID(),
      reason: "Keep both captures.", text, feedbackRecordId: original.recordId, feedbackRevision: 1 };
    await page.evaluate(input => {
      void fetch("/api/build/product-memory", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify(input) });
    }, { action: "write", target, command: edit });
    assert.partialDeepStrictEqual(ownerMemoryReceipt.parse((await next(memory)).output),
      { recordId, eventId: edit.eventId, revision: 6, duplicate: false });
    const edited = await journals();
    assert.equal(edited.length, 11);
    await replace.press("Enter");
    const stale = await next(memory, { status: 409 });
    const review = { action: "supersede", recordId, draftEventId: eventId, expectedRevision: 5, activeRevision: 4, reason: staleReason };
    assert.partialDeepStrictEqual(stale.input, { action: "write", target, command: review });
    assert.deepEqual(await journals(), edited);
    await next(workspace);
    assert.deepEqual(await list(), { status: "complete", items: [{ ...ref, revision: 6, position: 7, eventId: edit.eventId }] });
    await panel.getByText(/Select a proposal from the refreshed list/).waitFor();
    assert.equal(await reason.count(), 0);
    await select(6, edit.eventId);
    await panel.getByText("Unsent review · #6").press("Enter");
    await panel.getByText(staleReason, { exact: true }).waitFor();
    await reason.fill(freshReason);
    await replace.press("Enter");
    const accepted = await next(memory, { loseReceipt: true });
    const receipt = ownerMemoryReceipt.parse(accepted.output);
    assert.partialDeepStrictEqual(receipt, { recordId, revision: 7, duplicate: false });
    assert.deepEqual(accepted.input, { action: "write", target, command: { ...review, draftEventId: edit.eventId,
      eventId: receipt.eventId, expectedRevision: 6, reason: freshReason } });
    const committed = await journals();
    assert.equal(committed.length, 12);
    await panel.getByText(/couldn’t confirm your review/).waitFor();
    await press("Check history");
    const checked = await read(6);
    assert.partialDeepStrictEqual(checked.items[1], { revision: 7, current: true, head: true,
      recordId, eventId: receipt.eventId, reason: freshReason, text });
    await panel.getByText("Replacement recorded.").waitFor();
    await press("Refresh decisions");
    assert.deepEqual(await list(), { status: "complete", items: [] });
    await panel.getByText("No decisions or goals need review.").waitFor();
    assert.deepEqual(await journals(), committed);
    assert.equal(await db.buildJob.count(), 0);
    assert.deepEqual(await db.buildControl.findFirstOrThrow(), control);
    assert.deepEqual(await db.buildTalk.findMany(), [stored]);
    await press("Review decisions");
    await press("Decisions and feedback");
  });

  assert.equal(await db.buildMemoryEvent.count(), 12);
  assert.equal(await db.buildJob.count(), 0);
  assert.deepEqual(await db.buildControl.findFirstOrThrow(), control);
  assert.deepEqual(await db.buildTalk.findMany(), [stored]);
  session.actor = {};
  await press("Estio");
  await next(memory, { status: 403 });
  await denied(page);
  assert.deepEqual(await readAgentBriefing({ app: "estio", question }), { status: "denied" });
});
