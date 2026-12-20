import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { isDeepStrictEqual } from "node:util";
import type { PrismaClient } from "@prisma/client";
import { ownerMemoryPage, ownerMemoryReceipt, type OwnerMemoryRequest } from "./product-memory-api";
import { BuildForbidden } from "./project-access";
import { origin, reviewFixture } from "./review-authority.test.fixture";
import { scanSources, sourceFileId } from "./scanner";
import { legacyNoteFields } from "./test-postgres";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const file = "app/(main)/studio/(tenant)/library/page.tsx", pageId = sourceFileId(file);
const release = { revision: "a".repeat(40), buildId: "private_build", fingerprint: "b".repeat(64),
  at: "2026-12-19T13:00:00.123Z", slot: "blue" } as const;
const eventId = randomUUID();
const observation = { eventId, comment: "  Private-comment: I lost my annotations for private-location.\r\n",
  goal: "Private-goal: recover the client's interview.", selection: { kind: "element", placement: {
    routeTemplate: "/studio/library", viewportClass: "wide", key: "studio.library.add-source",
    version: 1, position: { x: 0.1, y: 0.2 },
  } } };
const filing = { disposition: "request", reason: "Private-reason: follow up with client.", outcome: "Private-outcome" };
const add = { id: "feature-import", revision: 2 }, search = { id: "feature-search", revision: 2 };
const target = { subjectId: add.id, nodeRevision: add.revision, kind: "feature", app: "estio" } as const;
const question = "Improve how we add videos.";
type Command = Extract<OwnerMemoryRequest, { action: "write" }>["command"];

// Separate synthetic owner messages. None of these fields comes from Review.
// The fixture knows the exact approved copy. It cannot certify arbitrary prose.
const summary = "Importing an existing URL can cause duplicate sources.";
const rule = "Reuse the existing source for a duplicate URL and preserve human notes.";
const why = "Keep one copy without losing annotations.";
const replacement = "Show the existing source and ask before updating it. Preserve human notes.";
const feedback = { action: "feedback", submissionId: randomUUID(), eventId: randomUUID(), recordId: randomUUID(),
  expectedRevision: 0, text: summary, reason: "Describe duplicate imports." } as const;
const draft = { action: "draft", kind: "decision", eventId: randomUUID(), recordId: randomUUID(), expectedRevision: 0,
  feedbackRecordId: feedback.recordId, feedbackRevision: 1, text: rule, reason: "Prevent accidental duplicates." } as const;
const accept = { action: "accept", eventId: randomUUID(), recordId: draft.recordId, expectedRevision: 1,
  draftEventId: draft.eventId, activeRevision: null, reason: why } as const;

test("Library filing and an independent owner decision on disposable PostgreSQL", { skip: !bin }, async t => {
  const { db, sql, url, request, select, admin, session, blocked } = await reviewFixture(t, bin!);
  const network = t.mock.method(globalThis, "fetch", async () => assert.fail("Unexpected network access"));
  assert.equal(sql("-Atc", "SHOW listen_addresses").toString().trim(), "");
  select();
  // Simulated service configuration in this test process only. No app configuration or keys.
  const env = process.env;
  process.env = { ...env, DEARBUILD_OWNER_MEMORY_ENABLED: "1", DEARBUILD_ASSOCIATION_REVIEW_KEY: randomBytes(32).toString("hex") };
  t.after(() => { process.env = env; });
  const { libraryNoteAssociation } = await import("./review-note-association");
  const { readLibraryReviewNote, activeOwnerSession } = await import("./review-note-history");
  const { ownerRequestActor } = await import("./owner-request");
  const { readRoutingStatus } = await import("./routing-owner-status");
  const { reviewNoteColumns } = await import("./review-note-storage");
  const { reconcile } = await import("./store");
  const { confirmProductIdentity } = await import("./product-identity-store");
  const { readOwnerMemory, writeOwnerMemory, verifyOwnerJournal } = await import("./product-memory-store");
  const { readAgentBriefing } = await import("./agent-briefing");
  const { readBriefingPreview } = await import("./briefing-preview");
  const { readProductOverview } = await import("./briefing-work");
  const { readPendingDecisions } = await import("./pending-decisions");
  const { projectId } = admin.project;
  const post = (path = "product-memory", body: object = {}) => request({ url: origin + "/api/build/" + path,
    headers: { "sec-fetch-site": "same-origin", "x-forwarded-host": "estio.co", "x-forwarded-proto": "https",
      "x-studio-tenant": null }, body: JSON.stringify(body) });
  sql("-c", `INSERT INTO "User" VALUES ('other','estio','PLATFORM_ADMIN','second');
    INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','private-admin','OWNER'), ('estio-pilot','other','OWNER')`);
  const data = reviewNoteColumns(Buffer.from(JSON.stringify(observation)), { projectId, reviewerId: admin.internalUserId,
    editionKey: "estio", origin, environment: "production", sessionVerifier: "d".repeat(64), release });
  assert.ok(data);
  const original = await db.buildReviewNote.create({ data });
  await reconcile(admin.project, scanSources(release.revision, [file], () => "fixture"));
  const page = await db.buildNode.findUniqueOrThrow({ where: { id: pageId } });
  const source = (page.spec as { sourceRevision: string }).sourceRevision;
  const confirm = (id: string, revision: number, name: string, aliases: string[] = []) =>
    confirmProductIdentity(post("product-identity"), { action: "confirm-feature", id, revision, name,
      app: "both", primaryArea: "Studio", aliases, priorKeys: [] }, admin);
  for (const { id } of [add, search]) {
    const name = id === add.id ? "Add source" : "Search sources";
    await db.buildNode.create({ data: { projectId, id, spec: { name, kind: "feature", app: "both", product: "studio",
      purpose: name, intent: name, journey: name, observed: "fixture", sourceRefs: [], sourceRevision: "unobserved",
      freshness: "unknown", checks: [], coverage: "inferred" } } });
    await confirm(id, 1, name);
    await db.buildEdge.create({ data: { projectId, id: "contains-" + id, fromId: pageId, toId: id,
      kind: "contains", evidence: { coverage: "confirmed", source: "Owner described feature",
        revision: [pageId, page.revision, source].join(":") } } });
  }
  const effects = () => Promise.all([db.buildJob.findMany(), db.buildTalk.findMany(), db.buildControl.findMany(),
    db.buildReviewTicket.findMany(), db.buildRoutingInbox.findMany(), db.buildRoutingAttempt.findMany(),
    db.buildRoutingReceipt.findMany(), db.buildEdge.findMany({ orderBy: { id: "asc" } })]);
  const before = await effects();
  const associate = (body: object) => libraryNoteAssociation(post("review-note-association", body));
  async function fileUnder(choice: typeof add | null) {
    const review = await associate({ action: "review", eventId });
    assert.ok(review?.status === "review");
    const option = review.options.find(o => isDeepStrictEqual(o.target, choice));
    assert.ok(option);
    const command = { ...option, eventId, ...filing };
    const receipt = await associate(command);
    assert.ok(receipt?.status === "saved");
    return { command, receipt };
  }

  // This is a sequence of checks in a single-writer fixture, NOT an atomic bridge.
  // Read the actual journal head and full graph comparison, never a saved receipt.
  async function checkFiling(revision: number) {
    const req = post();
    const { sessionId } = await activeOwnerSession();
    const actor = await ownerRequestActor(req);
    const entry = { request: req, actor, sessionId };
    const status = await readRoutingStatus(eventId, entry);
    if (!status || status === "busy" || !isDeepStrictEqual(status.current, {
      revision, disposition: "request", target: { ...add, comparison: "matched" },
    })) throw new Error("Review filing again");
    const note = await readLibraryReviewNote(eventId, entry);
    assert.deepEqual(note, { ...observation, recordedAt: original.recordedAt.toISOString(), edition: "estio", origin,
      environment: "production", release: { revision: release.revision, buildId: release.buildId } });
    return entry;
  }

  const privateValues = [eventId, original.captureBinding, original.requestFingerprint, original.sourceFingerprint,
    release.revision, release.buildId, admin.internalUserId, session.sessionId, feedback.submissionId];
  function checkDisclosure(value: unknown) {
    const bytes = JSON.stringify(value, (_, v) => typeof v === "bigint" ? String(v) : v);
    assert.doesNotMatch(bytes, /private[-_]|actorId|reviewerId|locationId|captureBinding|evidenceDigest|clerk/i);
    for (const secret of privateValues) assert.equal(bytes.includes(secret), false);
  }
  const history = async (nodeRevision = 2) => {
    const result = ownerMemoryPage.parse(await readOwnerMemory({ ...target, nodeRevision }, admin));
    checkDisclosure(result);
    return result.items;
  };
  const submit = async (command: Command, nodeRevision = 2) => {
    const receipt = ownerMemoryReceipt.parse(await writeOwnerMemory(post(), {
      target: { ...target, nodeRevision }, command,
    }, admin));
    checkDisclosure(receipt);
    return receipt;
  };
  const selection = (revision: number, app: "estio" | "substo" = "estio") => ({ id: add.id, revision, app });
  async function noGuidance(app: "estio" | "substo", revision = 2) {
    const result = await readAgentBriefing({ app, question, selection: selection(revision, app) });
    assert.ok("scopes" in result);
    assert.equal(result.reason, "no-accepted-memory");
    assert.deepEqual(result.scopes.flatMap(s => s.accepted), []);
    checkDisclosure(result);
    for (const text of [summary, rule, replacement, draft.recordId, feedback.recordId]) {
      assert.equal(JSON.stringify(result).includes(text), false);
    }
  }

  await assert.rejects(checkFiling(1), /Review filing again/);
  const first = await fileUnder(add);
  await t.test("filing alone creates no memory. Even an unselected feature can stale the comparison", async () => {
    await checkFiling(1);
    await confirm(search.id, 2, "Find sources");
    await assert.rejects(checkFiling(1), /Review filing again/);
    assert.equal(await db.buildMemoryEvent.count(), 0);
    await noGuidance("estio");
  });

  const filed = await fileUnder(add);
  const filingKey = { projectId, eventId, revision: filed.receipt.revision };
  const saved = await db.buildReviewNoteAssociation.findUniqueOrThrow({ where: { projectId_eventId_revision: filingKey } });
  assert.equal(saved.revision, 2);
  assert.equal(saved.changeId, filed.receipt.changeId);
  privateValues.push(first.receipt.changeId, saved.changeId, saved.evidenceDigest);
  // Only test-local consent. The memory service does not store or enforce it.
  const reviewed = { consent: "share-with-project", eventId, filingRevision: saved.revision, target, feedback, draft };
  const share = structuredClone(reviewed);
  async function propose(input: unknown) {
    const entry = await checkFiling(reviewed.filingRevision);
    if (!isDeepStrictEqual(input, reviewed)) throw new Error("Review shared copy again");
    // Two direct first-party submissions. No Review identifiers in either.
    return [await writeOwnerMemory(entry.request, { target, command: feedback }, entry.actor),
      await writeOwnerMemory(entry.request, { target, command: draft }, entry.actor)];
  }
  await t.test("the exact edition, owner, session, original and explicitly shared copy are required", async () => {
    assert.deepEqual(await associate(first.command), first.receipt);
    await assert.rejects(checkFiling(1), /Review filing again/);
    for (const patch of [{ consent: undefined }, { filingRevision: 1 }, { eventId: randomUUID() },
      { target: { ...target, app: "both" } }, { target: { ...target, app: "substo" } },
      { target: { ...target, subjectId: search.id } }, { target: { ...target, nodeRevision: 3 } },
      { feedback: { ...feedback, text: observation.comment } }, { draft: { ...draft, text: observation.goal } },
      { draft: { ...draft, reason: filing.reason } }]) {
      await assert.rejects(propose({ ...share, ...patch }), /Review shared copy again/);
    }
    const originalSession = { ...session };
    session.userId = "second";
    await assert.rejects(propose(share), /Review filing again/);
    Object.assign(session, originalSession, { actor: {} });
    await assert.rejects(propose(share), BuildForbidden);
    Object.assign(session, originalSession);
    await assert.rejects(blocked('LOCK TABLE "BuildReviewNoteAssociation" IN ACCESS EXCLUSIVE MODE',
      () => propose(share), async () => { session.sessionId = "replacement"; }), BuildForbidden);
    Object.assign(session, originalSession);
    assert.equal(await db.buildMemoryEvent.count(), 0);
  });

  await t.test("the proposal is pending. An exact retry returns the original receipts", async () => {
    const receipts = await propose(share);
    checkDisclosure(receipts);
    assert.deepEqual(await propose(share), receipts.map(r => ({ ...r, duplicate: true })));
    await assert.rejects(submit({ ...feedback, text: summary + " " }), /Product memory/);
    await assert.rejects(submit({ ...draft, feedbackRecordId: eventId }), /original owner feedback/);
    const pending = await readPendingDecisions(admin);
    checkDisclosure(pending);
    assert.deepEqual(pending, { status: "complete", items: [{ target, kind: "decision", recordId: draft.recordId,
      eventId: draft.eventId, revision: 1, position: 2 }] });
    await noGuidance("estio");
    await noGuidance("substo");
  });

  async function approve() {
    const entry = await checkFiling(reviewed.filingRevision);
    const [source, proposal] = await history();
    assert.equal(source.eventId, feedback.eventId);
    assert.equal(source.recordId, feedback.recordId);
    assert.equal(source.text, summary);
    assert.equal(source.reason, feedback.reason);
    assert.equal(source.kind, "feedback");
    assert.equal(proposal.recordId, accept.recordId);
    assert.equal(proposal.text, rule);
    assert.equal(proposal.reason, draft.reason);
    assert.equal(proposal.eventId, accept.draftEventId);
    assert.equal(proposal.revision, accept.expectedRevision);
    assert.equal(proposal.activeRevision, null);
    assert.equal(proposal.head, true);
    assert.equal(proposal.status, "draft");
    assert.deepEqual(proposal.feedback, { recordId: source.recordId, revision: source.revision });
    return writeOwnerMemory(entry.request, { target, command: accept }, entry.actor);
  }

  await t.test("a missing comparison link or revoked membership stops the pending review", async () => {
    const link = await db.buildEdge.delete({ where: { id: "contains-" + search.id } });
    await assert.rejects(approve(), /Review filing again/);
    await db.buildEdge.create({ data: { ...link, evidence: link.evidence! } });
    await assert.rejects(blocked('LOCK TABLE "BuildReviewNoteAssociation" IN ACCESS EXCLUSIVE MODE',
      approve, async tx => {
        await tx.buildProjectMember.updateMany({ where: { projectId, userId: admin.internalUserId },
          data: { revokedAt: new Date() } });
      }), BuildForbidden);
    await assert.rejects(approve(), BuildForbidden);
    await db.buildProjectMember.updateMany({ where: { projectId, userId: admin.internalUserId }, data: { revokedAt: null } });
    assert.equal(await db.buildMemoryEvent.count(), 2);
    await noGuidance("estio");
  });

  await t.test("a later session refreshes the exact original and draft before a separate acceptance", async () => {
    session.sessionId = "later-private-session";
    await db.$disconnect();
    await assert.rejects(submit({ ...accept, draftEventId: feedback.eventId }), /Product memory/);
    await noGuidance("estio");
    const receipt = await approve();
    checkDisclosure(receipt);
    assert.equal(receipt.revision, 2);
    assert.deepEqual(await submit(accept), { ...receipt, duplicate: true });
    assert.deepEqual(await readPendingDecisions(admin), { status: "complete", items: [] });
  });

  async function guidance(nodeRevision: number, revision: number, text: string, reason: string) {
    const input = { question, app: "estio" as const, selection: selection(nodeRevision) };
    const result = await readAgentBriefing(input);
    assert.ok("scopes" in result);
    assert.equal(result.status, "found");
    const scope = { projectId, subjectId: add.id, app: "estio" };
    const citation = { ...scope, recordId: draft.recordId, revision };
    const feedbackCitation = { ...scope, recordId: feedback.recordId, revision: 1 };
    const accepted = [{ kind: "decision", text, reason, citation, feedbackCitation }];
    assert.deepEqual(result.scopes, [{ app: "estio", accepted, omitted: 0 }, { app: "both", accepted: [], omitted: 0 }]);
    const { promptBlock, ...projection } = result;
    assert.deepEqual(JSON.parse(promptBlock.split("\n").at(-2)!), projection);
    assert.equal(promptBlock.includes(summary), false);
    assert.deepEqual(result.openWork.items, []);
    assert.equal(result.release.status, "unknown");
    const preview = await readBriefingPreview(input, admin);
    const overview = await readProductOverview(input.selection, admin);
    assert.ok("scopes" in preview && "scopes" in overview);
    assert.deepEqual(preview.scopes, overview.scopes);
    assert.equal(overview.scopes[0].accepted[0].text, text);
    checkDisclosure([result, preview, overview]);
    const items = await history(nodeRevision);
    const current = items.filter(item => item.current);
    assert.equal(current.length, 1);
    assert.equal(current[0].revision, citation.revision);
    assert.equal(current[0].recordId, citation.recordId);
    assert.deepEqual(current[0].feedback, { recordId: feedbackCitation.recordId, revision: feedbackCitation.revision });
    assert.equal(items[0].text, summary);
    await noGuidance("substo", nodeRevision);
    return result;
  }

  await t.test("a fresh briefing cites the decision and summary only. Denial gives no previous block", async () => {
    await db.$disconnect();
    await guidance(2, 2, rule, why);
    session.actor = {};
    assert.deepEqual(await readAgentBriefing({ app: "estio", question }), { status: "denied" });
    session.actor = null;
  });

  await t.test("correction, removal and rename cannot move the acceptance or rewrite its original", async () => {
    const corrected = await fileUnder({ id: search.id, revision: 3 });
    assert.equal(corrected.receipt.revision, 3);
    await assert.rejects(propose(share), /Review filing again/);
    const removed = await fileUnder(null);
    assert.equal(removed.receipt.revision, 4);
    assert.deepEqual(await associate(filed.command), filed.receipt);
    await assert.rejects(checkFiling(2), /Review filing again/);
    await confirm(add.id, 2, "Import video", ["Add source"]);
    await assert.rejects(submit(accept), /Product memory/);
    const stale = await readAgentBriefing({ app: "estio", question, selection: selection(2) });
    assert.ok(!("scopes" in stale));
    const current = await guidance(3, 2, rule, why);
    assert.equal(current.subject.name, "Import video");
    const future = await readAgentBriefing({ question, app: "estio" });
    assert.ok("scopes" in future);
    assert.equal(future.match, "advisory");
    assert.deepEqual(future.scopes, current.scopes);
    checkDisclosure(future);
    assert.equal(await db.buildMemoryEvent.count({ where: { subjectId: search.id } }), 0);
    assert.deepEqual(await db.buildReviewNote.findMany(), [original]);
    assert.deepEqual(await db.buildReviewNoteAssociation.findUniqueOrThrow({
      where: { projectId_eventId_revision: filingKey },
    }), saved);
  });

  await t.test("a fresh Product edit needs explicit supersession. An old receipt never restores revision 2", async () => {
    const edit = { action: "edit", expectedRevision: 2, recordId: draft.recordId, eventId: randomUUID(),
      feedbackRecordId: feedback.recordId, feedbackRevision: 1, text: replacement, reason: "Offer a choice." } as const;
    const replace = { action: "supersede", expectedRevision: 3, recordId: draft.recordId, eventId: randomUUID(),
      activeRevision: 2, draftEventId: edit.eventId, reason: "Avoid unintended updates." } as const;
    await submit(edit, 3);
    const pending = await guidance(3, 2, rule, why);
    assert.equal(pending.promptBlock.includes(replacement), false);
    await assert.rejects(submit({ ...replace, activeRevision: 1 }, 3), /Product memory/);
    await submit(replace, 3);
    assert.equal((await submit(accept, 3)).duplicate, true);
    const current = await guidance(3, 4, replacement, replace.reason);
    assert.equal(current.promptBlock.includes(rule), false);
    const items = await history(3);
    assert.deepEqual(items.map(i => [i.revision, i.current]), [[1, false], [1, false], [2, false], [3, false], [4, true]]);
    assert.equal(items[2].text, rule);
  });

  await t.test("ordinary immutable owner events round-trip, while forged citations fail strict replay", async () => {
    const rows = await db.buildMemoryEvent.findMany({ orderBy: { position: "asc" } });
    assert.equal(rows.length, 5);
    assert.ok(rows.every(r => r.actorId === admin.internalUserId && r.actor === "owner" && r.app === "estio"));
    checkDisclosure(rows.map(({ actorId, actor, ...row }) => row));
    const scope = { projectId, subjectId: add.id, app: "estio" as const, subjects: [{
      projectId, nodeId: add.id, kind: "feature" as const, name: "Import video", app: "both" as const,
      primaryArea: "Studio" as const, coverage: "confirmed" as const,
    }] };
    assert.equal(verifyOwnerJournal(scope, rows).current[0].revision, 4);
    for (const patch of [{ evidenceRecordId: eventId }, { evidenceRevision: 2 }, { sourceId: saved.changeId },
      { source: "review" }, { text: "Forged rule" }]) {
      const altered = rows.with(3, { ...rows[3], ...patch });
      assert.throws(() => verifyOwnerJournal(scope, altered), /Product memory unavailable/);
    }
    const previous = process.env.DEARBUILD_TEST_PRE_ASSOCIATION_CLIENT;
    if (previous) {
      const Prior = require(previous).PrismaClient as typeof PrismaClient;
      const rollback = new Prior({ datasourceUrl: url });
      try {
        assert.equal("buildReviewNoteAssociation" in rollback, false);
        assert.deepEqual(await rollback.buildReviewNote.findMany(), [legacyNoteFields(original)]);
        const older = await rollback.buildMemoryEvent.findMany({ orderBy: { position: "asc" } });
        assert.deepEqual(older, rows);
        assert.equal(verifyOwnerJournal(scope, older).current[0].revision, 4);
        t.diagnostic("Pre-association client retained the capture and all five memory events");
      } finally { await rollback.$disconnect(); }
    }
    assert.deepEqual(await effects(), before);
    assert.equal(network.mock.callCount(), 0);
  });
});
