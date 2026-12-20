import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { guidancePath, sharePath } from "@/lib/auth/host-routing-policy";
import { approvalGate, reviewReads } from "@/lib/build/review-guidance-admission.test.fixture";
import {
  pendingFor, reviewPreviewFor, reviewResultFor, sharePreviewFor, shareResultFor, type PendingPage, type Proposal,
} from "@/lib/build/review-guidance-api";
import { fixtureKeys, guidanceReviewFixture } from "@/lib/build/review-guidance.test.fixture";
import { reviewNoteDetail } from "@/lib/build/review-history-api";
import { webFixture } from "@/lib/build/serving-review-evidence.test.fixture";
import { denied, pollingStopped } from "./offline-browser";
import { openOwnerWith } from "./offline-owner.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const memory = "POST /api/build/product-memory";
const share = "POST /api/build/review-guidance-share";
const review = "POST /api/build/review-guidance";
const feedback = { text: "  Importing the same URL twice splits my notes. 📝\n", reason: "Keep one set of annotations." };
const decision = { text: "Reuse the existing source when the URL matches.", reason: "Keep human notes together." };
const approval = "The owner checked this rule with a repeated URL.";
const dismissal = "Separate imports would split the notes.";

async function prepareOwner(t: TestContext) {
  const web = await webFixture(t);
  const fixture = await guidanceReviewFixture(t, bin!);
  const { shareDeps, release } = fixture;
  const gate = await approvalGate(t, fixture);
  await gate.install();
  await web.publish(release, { ...release, slot: "green" });
  const { guidanceHandler } = await import("@/lib/build/review-guidance-http");
  const guidance = {
    share: guidanceHandler(sharePath, shareDeps),
    review: guidanceHandler(guidancePath, { ...reviewReads, client: gate.client, proofClient: gate.proofClient,
      originals: shareDeps.originals, proofs: fixtureKeys("proof-1") }),
  };
  return { ...fixture, gate, guidance };
}

type Fixture = Awaited<ReturnType<typeof prepareOwner>>;

function evidence({ db, gate, original, eventId, projectId, add, readAgentBriefing }: Fixture) {
  const unaffected = () => db.$transaction([
    db.buildReviewNote.findMany(), db.buildNode.findMany({ orderBy: { id: "asc" } }),
    db.buildEdge.findMany({ orderBy: { id: "asc" } }), db.buildControl.findMany(),
    db.buildReviewLaunch.findMany(), db.buildReviewTicket.findMany(), db.buildRoutingInbox.findMany(),
    db.buildRoutingAttempt.findMany(), db.buildRoutingReceipt.findMany(), db.buildJob.findMany(), db.buildTalk.findMany(),
  ]);
  function counts(submissions: number, reviews: number, previews = reviews) {
    const rows = gate.setup(`SELECT (SELECT count(*) FROM "BuildMemoryEvent"),
      (SELECT count(*) FROM "BuildReviewGuidanceConsent"), (SELECT count(*) FROM guidance_evidence.original),
      (SELECT count(*) FROM "BuildReviewGuidanceReview"), (SELECT count(*) FROM guidance_evidence.issuance),
      (SELECT count(*) FROM guidance_evidence.claim), (SELECT count(*) FROM "BuildGuidancePermit")`);
    assert.deepEqual(rows.split("|").map(Number),
      [2 * submissions + reviews, submissions, submissions, reviews, previews, reviews, 0]);
  }
  const capture = [eventId, original.comment, original.goal!, original.captureBinding,
    original.requestFingerprint, original.buildId, original.sourceFingerprint, original.releaseRevision, original.routeTemplate,
    "Private-reason", "Private-outcome", "private-session"];
  const excluded = [...capture, original.reviewerId, "clerk", "consentId", "reviewRef", "submissionId",
    "guidance_evidence", "reviewEventId", "draftEventId", "sourceId", feedback.text.trim(), feedback.reason, decision.reason, dismissal];
  async function briefing(accepted?: Proposal) {
    const consents = await db.buildReviewGuidanceConsent.findMany();
    const reviews = await db.buildReviewGuidanceReview.findMany();
    const filings = await db.buildReviewNoteAssociation.findMany();
    const journal = await db.buildMemoryEvent.findMany();
    const project = JSON.stringify(journal, (_, value) => typeof value === "bigint" ? String(value) : value);
    for (const value of capture) assert.ok(!project.includes(value), "Private capture in Product memory");
    const privateValues = [...excluded, ...filings.flatMap(f => [f.changeId, f.evidenceDigest]),
      ...journal.map(e => e.sourceId),
      ...consents.flatMap(c => [c.consentId, c.consentDigest, c.feedbackEventId, c.draftEventId]),
      ...reviews.flatMap(r => [r.eventId, r.reviewDigest])];
    for (const app of ["estio", "substo"] as const) {
      const selection = { app, id: add, revision: 2 };
      const result = await readAgentBriefing({ app, question: "Improve imports.", selection });
      assert.ok("scopes" in result);
      assert.equal(result.match, "explicit");
      assert.partialDeepStrictEqual(result.subject, selection);
      assert.deepEqual(result.openWork.items, []);
      const { promptBlock, ...data } = result;
      const line = promptBlock.match(/\n<dearbuild-evidence>\n([^\n]+)\n<\/dearbuild-evidence>$/);
      assert.ok(line);
      assert.deepEqual(JSON.parse(line[1]), data);
      const citation = { app, projectId, subjectId: add };
      const visible = app === "estio" && accepted;
      assert.equal(result.status, visible ? "found" : "unknown");
      assert.equal(result.reason, visible ? null : "no-accepted-memory");
      const expected = visible ? [{
        kind: "decision", text: decision.text, reason: approval,
        citation: { ...citation, recordId: visible.decision.recordId, revision: 2 },
        feedbackCitation: { ...citation, recordId: visible.feedback.recordId, revision: 1 },
      }] : [];
      assert.deepEqual(result.scopes, [{ app, accepted: expected, omitted: 0 }, { app: "both", accepted: [], omitted: 0 }]);
      const hidden = visible ? privateValues : [...privateValues, decision.text, approval, ...journal.map(e => e.recordId)];
      const serialized = JSON.stringify(result);
      for (const value of hidden) assert.ok(!serialized.includes(value), "Private or inactive evidence in briefing");
    }
  }
  return { unaffected, counts, excluded, briefing };
}

test("the Library owner shares and reviews separately, recovers both receipts and verifies the Estio briefing", {
  skip: !bin, timeout: 90_000,
}, async t => {
  const { page, next, noMoreCalls, fixture } = await openOwnerWith(t, 390, () => prepareOwner(t));
  const { db, original, eventId, add, search, gate, fileUnder } = fixture;
  const { unaffected, counts, excluded, briefing } = evidence(fixture);
  const before = await unaffected();
  assert.equal(await fileUnder(add), 1);
  const dialog = page.getByRole("dialog", { name: "Saved comments" });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const press = (name: string) => button(name).press("Enter");
  const field = (name: string) => dialog.getByRole("textbox", { name, exact: true });
  async function readOriginal() {
    const call = await next(memory);
    assert.deepEqual(call.input, { action: "read-review-note", eventId });
    const note = reviewNoteDetail.parse(call.output);
    assert.partialDeepStrictEqual(note, { eventId, edition: "estio", comment: original.comment, goal: original.goal,
      selection: { kind: "page", routeTemplate: "/studio/library" } });
  }
  async function pending(cursor?: string) {
    const call = await next(review);
    assert.deepEqual(call.input, { action: "pending", eventId, ...(cursor && { before: cursor }) });
    const result = pendingFor(eventId, 1, cursor).parse(call.output);
    assert.ok(result);
    return result;
  }
  async function preview(title: string, text: string) {
    const region = dialog.getByRole("region", { name: title, exact: true });
    await region.waitFor();
    assert.deepEqual(await region.locator("dd:visible").allTextContents(),
      [feedback.text, feedback.reason, text, decision.reason]);
    assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth), true);
    await noMoreCalls();
  }
  async function recover(route: typeof share | typeof review, input: object, receipt: unknown) {
    await dialog.getByRole("alert").filter({ hasText: "Check the receipt" }).waitFor();
    await noMoreCalls();
    await gate.reopen();
    await press("Check receipt");
    await readOriginal();
    const checked = await next(route);
    assert.deepEqual(checked.input, { action: "recover", ...input });
    assert.deepEqual(checked.output, receipt);
  }
  async function previewSubmission(current: PendingPage, text: string) {
    await press("Write project submission");
    for (const [label, value] of [["Project feedback", feedback.text], ["Feedback reason", feedback.reason],
      ["Proposed decision", text], ["Decision reason", decision.reason]]) {
      assert.equal(await field(label).inputValue(), "");
      await field(label).fill(value);
    }
    await press("Preview submission");
    const call = await next(share);
    const input = sharePreviewFor(current, feedback, { ...decision, text });
    assert.deepEqual(call.input, input);
    const result = shareResultFor(input, current).parse(call.output);
    assert.ok(result);
    const { reviewed, reviewRef } = result;
    excluded.push(reviewRef, reviewed.feedback.submissionId);
    if (text !== decision.text) excluded.push(text, reviewed.decision.recordId, reviewed.feedback.recordId);
    await preview("Preview project submission", text);
    await dialog.getByText("Project audience · Estio guidance · Filing revision " + reviewed.classificationRevision).waitFor();
    return { reviewed, reviewRef };
  }
  async function submit(current: PendingPage, text: string, count: number) {
    const { reviewed, reviewRef } = await previewSubmission(current, text);
    counts(count - 1, 0);
    await press("Share with project");
    const saved = await next(share, { loseReceipt: count === 1 });
    assert.deepEqual(saved.input, { action: "confirm", consent: "share-with-project", reviewed, reviewRef });
    assert.partialDeepStrictEqual(saved.output, { status: "saved", consentId: reviewed.consentId });
    counts(count, 0);
    if (count === 1) await recover(share, { reviewed, reviewRef }, saved.output);
    const refreshed = await pending();
    await dialog.getByText("Submission saved. Check pending proposals below.").waitFor();
    assert.partialDeepStrictEqual(refreshed.proposals[0], { eligible: true, draftEventId: reviewed.decision.eventId,
      decision: { ...reviewed.decision, status: "pending", revision: 1, citation: { recordId: reviewed.feedback.recordId, revision: 1 } },
      feedback: { text: feedback.text, reason: feedback.reason, recordId: reviewed.feedback.recordId, revision: 1 } });
    counts(count, 0);
    return refreshed;
  }
  async function choose(item: Proposal, outcome: "accept" | "dismiss", reason: string) {
    const row = dialog.locator("details").filter({ hasText: item.decision.text });
    await row.locator("summary").press("Enter");
    await row.getByRole("button", { name: "Review proposal" }).press("Enter");
    assert.equal(await dialog.getByRole("radio", { checked: true }).count(), 0);
    assert.equal(await field("Project review reason").inputValue(), "");
    await dialog.getByRole("radio", { name: outcome === "accept" ? "Accept proposal" : "Dismiss proposal" }).press("Space");
    await field("Project review reason").fill(reason);
    await press("Preview review");
    const call = await next(review);
    const input = reviewPreviewFor(item, outcome, reason);
    assert.deepEqual(call.input, input);
    const result = reviewResultFor(input, item).parse(call.output);
    assert.ok(result);
    await preview("Preview proposal review", item.decision.text);
    const citation = dialog.getByRole("paragraph").filter({ hasText: "Feedback citation" });
    assert.equal(await citation.textContent(), "Feedback citation · Revision 1 · " + item.feedback.recordId);
    await dialog.getByRole("paragraph").filter({ hasText: outcome === "accept" ? "Accept proposal" : "Dismiss proposal" }).waitFor();
    await dialog.getByText(reason, { exact: true }).waitFor();
    return { action: "confirm", consent: "publish-review-reason", reviewed: result.reviewed };
  }

  await next("GET /api/build");
  await press("Saved comments");
  assert.deepEqual((await next(memory)).input, { action: "recent-review-notes" });
  await dialog.getByRole("button", { name: /^Library page/ }).press("Enter");
  await readOriginal();
  for (const value of [original.comment, original.goal!]) await dialog.getByText(value, { exact: true }).waitFor();
  await press("Project guidance");
  const empty = await pending();
  assert.deepEqual(empty.proposals, []);
  assert.partialDeepStrictEqual(empty.current, { revision: 1, disposition: "request", target: { id: add, revision: 2 } });
  await dialog.getByText("No pending proposals found.").waitFor();
  let current = await submit(empty, decision.text, 1);
  const target = current.proposals[0];
  await briefing();

  // The chosen rule moves beyond the first five submissions. Dismiss the newest alternative.
  for (let count = 2; count <= 6; count++) current = await submit(current, "Keep separate imports for case " + count, count);
  const dismiss = await choose(current.proposals[0], "dismiss", dismissal);
  counts(6, 0, 1);
  await press("Confirm dismissal");
  const dismissed = await next(review);
  assert.deepEqual(dismissed.input, dismiss);
  assert.partialDeepStrictEqual(dismissed.output, { status: "saved", reviewEventId: dismiss.reviewed.reviewEventId });
  current = await pending();
  await dialog.getByText("Dismissal saved.").waitFor();
  assert.equal(current.proposals.length, 4);
  assert.ok(current.before);
  await press("Older proposals");
  const older = await pending(current.before);
  assert.deepEqual(older.proposals, [target]);
  assert.equal(older.before, null);
  const confirm = await choose(target, "accept", approval);
  counts(6, 1, 2);
  await briefing();
  await press("Confirm acceptance");
  const lost = await next(review, { loseReceipt: true });
  assert.deepEqual(lost.input, confirm);
  assert.partialDeepStrictEqual(lost.output, { status: "saved", reviewEventId: confirm.reviewed.reviewEventId });
  counts(6, 2);
  await recover(review, { reviewed: confirm.reviewed }, lost.output);
  current = await pending();
  await dialog.getByText("Acceptance saved.").waitFor();
  counts(6, 2);
  await briefing(target);
  assert.deepEqual(await unaffected(), before);

  // A second authorized filing changes the target between the preview and confirmation.
  const stale = await choose(current.proposals[0], "accept", "This reason must stay unpublished.");
  excluded.push(stale.reviewed.reason, stale.reviewed.reviewEventId);
  assert.equal(await fileUnder(search), 2);
  await press("Confirm acceptance");
  assert.deepEqual((await next(review, { status: 409 })).input, stale);
  await dialog.getByRole("alert").filter({ hasText: "Refresh proposals" }).waitFor();
  assert.equal(await button("Confirm acceptance").count(), 0);
  await press("Refresh proposals");
  const corrected = await pending();
  assert.partialDeepStrictEqual(corrected.current, { revision: 2, target: { id: search, revision: 2 } });
  assert.equal(corrected.proposals.length, 4);
  assert.ok(corrected.proposals.every(item => !item.eligible));
  await dialog.getByText("From earlier filings").waitFor();
  const unshared = await previewSubmission(corrected, "Keep a local search index.");
  assert.equal(await fileUnder(null), 3);
  await press("Share with project");
  assert.deepEqual((await next(share, { status: 409 })).input,
    { action: "confirm", consent: "share-with-project", ...unshared });
  await dialog.getByRole("alert").filter({ hasText: "Refresh proposals" }).waitFor();
  await press("Refresh proposals");
  assert.partialDeepStrictEqual((await pending()).current, { revision: 3, target: null, shareFeature: null });
  await dialog.getByText("Assignment removed.").waitFor();
  assert.equal(await button("Write project submission").count(), 0);
  counts(6, 2, 3);
  await briefing(target);

  await db.buildProjectMember.update({ where: { projectId_userId: {
    projectId: fixture.projectId, userId: original.reviewerId,
  } }, data: { revokedAt: new Date() } });
  await press("Refresh proposals");
  assert.deepEqual((await next(review, { status: 403 })).input, { action: "pending", eventId });
  await denied(page);
  await pollingStopped(page, await noMoreCalls());
  assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length]), [0, 0]);
  counts(6, 2, 3);
  assert.deepEqual(await unaffected(), before);
});
