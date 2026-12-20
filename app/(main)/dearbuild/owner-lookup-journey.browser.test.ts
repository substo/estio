import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { Locator } from "playwright";
import { ownerBriefingPreview } from "@/lib/build/briefing-preview-api";
import { briefingLimits } from "@/lib/build/briefing-query";
import { jobSpec, proposalDraft } from "@/lib/build/contract";
import { autoArchive } from "@/lib/build/conversations";
import { seedLibraryDecisions, selection } from "@/lib/build/new-conversation.test.fixture";
import { ownerMemoryPage } from "@/lib/build/product-memory-api";
import { ownerOverview } from "@/lib/build/product-overview-api";
import { planKey } from "@/lib/build/talk-policy";
import { libraryFeedback, libraryRules } from "@/lib/build/test-fixtures/library-history.test.data";
import { buildTestAdmin, buildTestDatabase } from "@/lib/build/test-postgres";
import { openOwnerVisit, ownerSession } from "./offline-owner.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const trial = "DEARBUILD_OWNER_LOOKUP_ONLY";
const memory = "POST /api/build/product-memory";
const question = "What should happen if I add the same video URL twice?";
const { id, revision } = selection;
const name = "Import video", alias = "Add source", talkId = "private-talk";
type Visit = Awaited<ReturnType<typeof openOwnerVisit>>;
type Edition = "estio" | "substo";
const history = (app: Edition) => ({ action: "read", target: { subjectId: id, nodeRevision: revision, kind: "feature", app } });

async function restoredOwner(t: TestContext) {
  const database = await buildTestDatabase(t, bin!);
  const { db, sql, pg, socket, dir } = database;
  database.installAdmission();
  database.installGuidanceAdmission();
  sql("-f", "prisma/migrations/20261220070000_dearbuild_guidance_evidence/migration.sql",
    "-f", "prisma/migrations/20261220080000_dearbuild_guidance_share/migration.sql");
  const owner = await buildTestAdmin(t, database, "private-owner");
  await seedLibraryDecisions(db);
  await db.buildProjectMember.create({ data: { projectId: "estio-pilot", userId: owner.admin.internalUserId, role: "OWNER" } });

  // The setup writers create a control row. Start the restored trial without one
  // so even an otherwise empty control bootstrap changes the stored records.
  await db.buildControl.delete({ where: { id: "build" } });
  const key = planKey(talkId, "r", 0);
  const spec = jobSpec.parse({ title: "private-task", reason: "Testing", outcome: "Checked", scope: ["lib/video.ts"],
    acceptance: ["Checked"], baseRevision: "a".repeat(40), endpoint: "review", taskType: "implementation",
    profileId: "auto", nodeIds: [], quality: 2, tools: ["git-read"], owner: "estio-build" });
  const plan = { runId: "r", items: [proposalDraft.parse(spec)], started: [key], at: "now" };
  const talk = await db.buildTalk.create({ data: { id: talkId, title: "private-title", plan,
    messages: [{ id: "message", role: "owner", text: "private-message", sent: true }] } });
  const job = await db.buildJob.create({ data: { key, spec, state: "done", checkpoint: { talkId } } });
  assert.ok(autoArchive({ state: talk.state, plan }, [job]));
  assert.equal(await db.buildControl.count(), 0);
  assert.equal(await db.buildMemoryEvent.count(), 9);

  // Compare every fixture table, including private evidence outside the Prisma schema.
  function records() {
    const query = sql("-Atc", `SELECT string_agg(format(
      'SELECT %L, jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)) FROM %I.%I r',
      schemaname || '.' || tablename, schemaname, tablename), ' UNION ALL ' ORDER BY schemaname, tablename)
      FROM pg_tables WHERE schemaname IN ('public', 'review_admission', 'guidance_evidence')`).toString();
    return sql("-Atc", query + " ORDER BY 1").toString().trim().split("\n");
  }
  const before = records();
  await db.$disconnect();
  const dump = dir + "/lookup.dump";
  pg("pg_dump", ...socket, "-Fc", "-f", dump, "postgres");
  pg("psql", "-X", ...socket, "-d", "template1", "-v", "ON_ERROR_STOP=1",
    "-c", "ALTER DATABASE postgres RENAME TO before_restore");
  pg("createdb", ...socket, "postgres");
  pg("pg_restore", ...socket, "--single-transaction", "--exit-on-error", "-d", "postgres", dump);
  assert.deepEqual(records(), before);
  assert.equal((await db.buildTalk.findUniqueOrThrow({ where: { id: talkId } })).state, "idle");
  delete process.env.DEARBUILD_OWNER_IDENTITY_ENABLED;
  delete process.env.DEARBUILD_OWNER_MEMORY_ENABLED;
  process.env[trial] = "1";
  return { ...owner, db, records, job };
}

async function findProduct({ page, next }: Visit) {
  const initial = await next("GET /api/build");
  assert.equal(initial.input, null);
  assert.deepEqual(initial.output, { mode: "lookup-only", products: [
    { id, revision, name, kind: "feature", app: "both", primaryArea: "Studio" },
  ] });
  await page.getByRole("button", { name: /^Import video/ }).waitFor();
  await page.getByRole("combobox", { name: "Edition" }).selectOption("estio");
  const search = page.getByRole("searchbox", { name: "Name, alias or subject link" });
  await search.fill(alias);
  await search.press("Enter");
  const link = await next("POST /api/build/product-link");
  assert.deepEqual(link.input, { alias, app: "estio" });
  assert.deepEqual(link.output, { kind: "subject", id, primaryArea: "Studio" });
  await page.getByRole("heading", { name, exact: true }).waitFor();
}

async function checkEdition({ page, next, noMoreCalls }: Visit, app: Edition) {
  const estio = app === "estio";
  const edition = estio ? "Estio" : "Substo";
  const target = { id, revision, app };
  const scope = { app, subjectId: id };
  const decision = { recordId: app + "-duplicate", revision: estio ? 4 : 2 };
  const feedback = { recordId: app + "-feedback", revision: 1 };
  const original = estio ? libraryFeedback.text : "Keep repeated imports separate.";
  const rule = { kind: "decision", text: estio ? libraryRules.current : libraryRules.substo,
    reason: estio ? "Keep human notes intact." : "First decision" };
  const subject = { ...target, name, kind: "feature", scope: "both" };
  const scopes = [{ app, omitted: 0, accepted: [{ ...rule, citation: { ...scope, ...decision },
    feedbackCitation: { ...scope, ...feedback } }] }, { app: "both", accepted: [], omitted: 0 }];
  const draft = page.getByRole("textbox", { name: "Question", exact: true });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const region = (name: string) => page.getByRole("region", { name, exact: true });
  const preview = region("Ask a question");
  const entries = region(edition + " decisions and feedback");

  async function evidence(panel: Locator) {
    await panel.getByText(rule.text, { exact: true }).waitFor();
    assert.equal(await panel.getByRole("listitem").count(), 1);
    await panel.locator("summary").filter({ hasText: "Reason and citations" }).press("Enter");
    await panel.getByText(rule.reason, { exact: true }).waitFor();
    const cite = (label: string, ref: typeof decision) => panel.getByRole("button", {
      name: `Open ${label} · ${edition} · revision ${ref.revision} · Subject ${id} · Record ${ref.recordId}`, exact: true,
    });
    const accepted = cite("Accepted revision", decision);
    const source = cite("Original feedback", feedback);
    await accepted.waitFor();
    await source.waitFor();
    assert.equal(await panel.getByRole("button", { name: /^Open / }).count(), 2);
    return { accepted, source };
  }

  if (!estio) {
    await page.getByRole("combobox", { name: "Edition" }).selectOption(app);
    assert.equal(await draft.inputValue(), question);
    assert.equal(await page.getByText(/Guidance preview ·/).count(), 0);
    assert.equal(await page.getByText(libraryRules.current, { exact: true }).count(), 0);
  }
  const overview = await next(memory);
  assert.deepEqual(overview.input, { action: "overview", target });
  assert.deepEqual(ownerOverview.parse(overview.output), { status: "found", subject, scopes,
    release: { status: "unknown" }, openWork: { status: "unknown", proposals: [], tasks: [] } });
  await evidence(region("Product overview"));
  if (estio) {
    await draft.fill(question);
    await draft.press("Control+Enter");
    await draft.press("Meta+Enter");
    await noMoreCalls();
    await draft.fill(question);
  }
  await button("Preview guidance").press("Enter");
  const answer = await next(memory);
  assert.deepEqual(answer.input, { action: "preview", app, question, selection: target });
  assert.deepEqual(ownerBriefingPreview.parse(answer.output), { status: "found", match: "explicit", subject, scopes,
    reason: null, incomplete: true, limits: briefingLimits, release: { status: "unknown" },
    openWork: { status: "unknown", reason: null, items: [] } });
  await preview.getByText("Guidance preview · " + edition, { exact: true }).waitFor();
  await preview.getByText("Reviewed subject · Import video", { exact: true }).waitFor();
  const { accepted, source } = await evidence(preview);
  const body = await page.locator("body").textContent();
  assert.ok(body);
  for (const text of [libraryRules.previous, libraryRules.proposed, estio ? libraryRules.substo : libraryRules.current,
    "private-", "revision 5"]) assert.ok(!body.includes(text), text);

  async function inspect(opener: Locator) {
    await opener.press("Enter");
    const read = await next(memory);
    assert.deepEqual(read.input, history(app));
    const data = ownerMemoryPage.parse(read.output);
    assert.deepEqual(data.target, history(app).target);
    assert.equal(data.items.length, estio ? 6 : 3);
    assert.equal(data.nextPosition, null);
    assert.partialDeepStrictEqual(data.items[0], { ...feedback, kind: "feedback", text: original });
    const current = data.items.filter(item => item.current);
    assert.equal(current.length, 1);
    assert.partialDeepStrictEqual(current[0], { ...decision, ...rule, feedback, status: "accepted" });
    if (estio) assert.partialDeepStrictEqual(data.items.at(-1), {
      recordId: decision.recordId, status: "draft", revision: 5, current: false, text: libraryRules.proposed,
    });
  }
  for (const [opener, ref, label, text] of [
    [accepted, decision, "Decision · accepted", rule.text],
    [source, feedback, "Original feedback · recorded", original],
  ] as const) {
    await inspect(opener);
    await entries.getByText("Cited revision", { exact: true }).waitFor();
    await entries.getByText(label + " · revision " + ref.revision, { exact: true }).waitFor();
    await entries.getByText("Record " + ref.recordId, { exact: true }).waitFor();
    assert.equal(await entries.getByText(text, { exact: true }).textContent(), text);
    assert.equal(await entries.getByText(libraryRules.proposed).count(), 0);
    await button("Close history").press("Enter");
    assert.ok(await opener.evaluate(el => document.activeElement === el));
  }
  await inspect(button("Decisions and feedback"));
  await entries.getByRole("listitem").first().waitFor();
  assert.equal(await entries.getByRole("listitem").count(), estio ? 6 : 3);
  const pending = entries.getByRole("listitem").filter({ hasText: "Decision · draft · revision 5" });
  assert.equal(await pending.count(), estio ? 1 : 0);
  if (estio) await pending.getByText(libraryRules.proposed, { exact: true }).waitFor();
  await button("Close history").press("Enter");
  assert.equal(await draft.inputValue(), question);
  const commands = /Send|Start|Queue|Approve|Settings|Saved comments|Design|^Review|Create|File|Edit|Archive/i;
  assert.equal(await page.getByRole("button", { name: commands }).count(), 0);
  assert.equal(await page.getByRole("link").count(), 0);
  await page.clock.fastForward(61_000);
  await noMoreCalls();
}

test("lookup-only Workspace reads the restored Library without starting work", { skip: !bin }, async t => {
  const saved = process.env[trial];
  delete process.env[trial];
  t.after(() => { if (saved === undefined) delete process.env[trial]; else process.env[trial] = saved; });
  const owner = await ownerSession(t, () => restoredOwner(t));
  const { records, job, db } = owner.fixture;
  await t.test("the authorized owner cannot submit commands or change the restored decisions", async () => {
    const before = records();
    for (const input of [{ action: "talk", text: question }, { action: "talk-start", id: talkId, runId: "r" },
      { action: "approve", id: job.id, revision: 1 }, { action: "talk-archive", id: talkId }, { action: "pause", paused: false }])
      assert.deepEqual(await owner.post("POST /api/build", input, 403), { error: "Forbidden" });
    assert.deepEqual(await owner.post("POST /api/build/product-identity", { action: "confirm-feature", id, revision,
      app: "both", name: "Changed", primaryArea: "Studio", aliases: [], priorKeys: [] }, 403), { error: "Forbidden" });
    assert.deepEqual(await owner.post(memory, { action: "write", target: history("estio").target,
      command: { action: "supersede", recordId: "estio-duplicate", eventId: "forbidden", expectedRevision: 5,
        draftEventId: "pending", activeRevision: 4, reason: "Do not approve" } }, 403), { error: "Forbidden" });
    assert.deepEqual(records(), before);
  });
  for (const width of [390, 1440]) await t.test(`both editions at ${width}px`, async t => {
    const before = records();
    const visit = await openOwnerVisit(t, width, owner);
    await findProduct(visit);
    for (const app of ["estio", "substo"] as const) {
      await checkEdition(visit, app);
      assert.equal(await visit.page.evaluate(() => document.documentElement.scrollWidth), width);
      assert.deepEqual(records(), before);
    }
    assert.equal(await visit.noMoreCalls(), 12);
  });

  await t.test("a delayed Estio preview cannot replace the new Substo answer", async t => {
    const before = records();
    const visit = await openOwnerVisit(t, 1440, owner);
    const { page, next, noMoreCalls } = visit;
    await findProduct(visit);
    assert.deepEqual((await next(memory)).input, { action: "overview", target: selection });
    await page.getByText(libraryRules.current, { exact: true }).waitFor();
    await page.getByRole("textbox", { name: "Question" }).fill(question);
    await page.getByRole("button", { name: "Preview guidance" }).press("Enter");
    const delayed = await next(memory, { hold: true });
    assert.deepEqual(delayed.input, { action: "preview", app: "estio", question, selection });
    assert.partialDeepStrictEqual(delayed.output, { status: "found", match: "explicit", subject: selection });
    await checkEdition(visit, "substo");
    await delayed.deliver();
    await page.clock.fastForward(61_000);
    assert.equal(await noMoreCalls(), 9);
    const preview = page.getByRole("region", { name: "Ask a question" });
    await preview.getByText(libraryRules.substo, { exact: true }).waitFor();
    assert.equal(await page.getByText(libraryRules.current, { exact: true }).count(), 0);
    assert.deepEqual(records(), before);
  });

  await t.test("revocation clears the Workspace even when a successful history reply arrives late", async t => {
    const before = records();
    const visit = await openOwnerVisit(t, 390, owner);
    const { page, next, noMoreCalls } = visit;
    await findProduct(visit);
    assert.deepEqual((await next(memory)).input, { action: "overview", target: selection });
    await page.getByText(libraryRules.current, { exact: true }).waitFor();
    await page.getByRole("textbox", { name: "Question" }).fill(question);
    await page.getByRole("button", { name: "Decisions and feedback", exact: true }).press("Enter");
    const delayed = await next(memory, { hold: true });
    assert.deepEqual(delayed.input, history("estio"));
    assert.equal(ownerMemoryPage.parse(delayed.output).items[0].text, libraryFeedback.text);
    assert.deepEqual(records(), before);
    assert.equal(await db.$executeRaw`UPDATE "BuildProjectMember" SET "revokedAt" = now()`, 1);
    const revoked = records();
    await page.getByRole("button", { name: "Preview guidance" }).press("Enter");
    const denial = await next(memory, { status: 403 });
    assert.deepEqual(denial.input, { action: "preview", app: "estio", question, selection });
    assert.deepEqual(denial.output, { error: "Forbidden" });
    await page.getByRole("alert").getByText("DearBuild access denied").waitFor();
    assert.ok(await page.evaluate(() => window.dearBuildFixture.calls[3].signal.aborted));
    await delayed.deliver();
    await page.clock.fastForward(61_000);
    assert.equal(await noMoreCalls(), 5);
    assert.equal(await page.locator("input,textarea").count(), 0);
    assert.doesNotMatch(await page.locator("body").innerText(), /Import video|Add source|same URL|duplicate URL|revision 5/);
    await page.getByRole("alert").getByText("DearBuild access denied").waitFor();
    assert.deepEqual(records(), revoked);
  });
});
