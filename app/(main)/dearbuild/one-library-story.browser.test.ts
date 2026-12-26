import assert from "node:assert/strict";
import { createSecretKey, randomBytes } from "node:crypto";
import test, { type TestContext } from "node:test";
import { guidancePath, sharePath } from "@/lib/auth/host-routing-policy";
import { ownerBriefingPreview, ownerBriefingPreviewRequest, type OwnerBriefingPreviewRequest } from "@/lib/build/briefing-preview-api";
import { pinFirstPrompt, pinPolicy } from "@/lib/build/pin-first-prompt.test.fixture";
import { ownerIdentityReceipt } from "@/lib/build/product-identity-api";
import { ownerMemoryPage } from "@/lib/build/product-memory-api";
import { ownerOverview } from "@/lib/build/product-overview-api";
import { reviewFixture } from "@/lib/build/review-authority.test.fixture";
import { approvalGate, reviewReads } from "@/lib/build/review-guidance-admission.test.fixture";
import {
  pendingFor, reviewConfirmation, reviewPreviewFor, reviewReceiptFor, reviewResultFor,
  shareConfirmation, sharePreviewFor, shareReceiptFor, shareResultFor,
} from "@/lib/build/review-guidance-api";
import { fixtureKeys, sharingEvidence } from "@/lib/build/review-guidance.test.fixture";
import { associationCommandFor, associationReceiptFor, associationReviewFor } from "@/lib/build/review-note-association-api";
import { webFixture } from "@/lib/build/serving-review-evidence.test.fixture";
import { saveAndReopen } from "@/tests/dearbuild-ingress/delivery/capture-reopen.browser.fixture";
import { captureReopen } from "@/tests/dearbuild-ingress/delivery/capture-reopen.fixture";
import { openOwnerVisit, ownerSession } from "./offline-owner.test.fixture";
import { openLibraryLookup, ownerRecords, question, selectLibraryAlias } from "./owner-lookup-journey.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const filing = "POST /api/build/review-note-association", memory = "POST /api/build/product-memory";
const share = "POST /api/build/review-guidance-share", review = "POST /api/build/review-guidance";
const feedback = { text: "Repeated imports split my annotations across two entries.", reason: "I need one place to edit notes." };
const decision = { text: "Reuse the existing source for a duplicate video URL. Preserve human notes.", reason: "Avoid duplicate entries." };
const approval = "A repeated import must keep the owner's annotations intact.";
const reason = "Private filing reason", outcome = "Private filing outcome";

async function prepare(t: TestContext) {
  const web = await webFixture(t);
  const fixture = await reviewFixture(t, bin!, true);
  // Bootstrap a paused, synthetic review profile before the initial inventory scan.
  await fixture.db.buildControl.create({ data: { projectId: fixture.admin.project.projectId, ...pinPolicy } });
  const capture = await captureReopen(t, fixture, "both");
  const { release, feature, db } = capture;
  const sharing = await sharingEvidence(t, fixture);
  const gate = await approvalGate(t, { ...fixture, sharing, release });
  await gate.install();
  await web.publish(release, { ...release, slot: "green" });
  const { guidanceHandler } = await import("@/lib/build/review-guidance-http");
  const guidance = {
    share: guidanceHandler(sharePath, { client: sharing.client, originals: sharing.originals, key: createSecretKey(randomBytes(32)) }),
    review: guidanceHandler(guidancePath, { ...reviewReads, client: gate.client, proofClient: gate.proofClient,
      originals: sharing.originals, proofs: fixtureKeys("proof-1") }),
  };

  const control = await db.buildControl.findMany();
  assert.equal(control[0].paused, true);
  const { saved, browser } = await saveAndReopen(t, capture);
  await browser.close();
  assert.deepEqual(capture.failures, []);
  assert.equal(capture.renders.size, 1);
  assert.partialDeepStrictEqual(saved, { kind: "element", placementKey: "studio.library.add-source",
    reviewerId: fixture.admin.internalUserId, releaseRevision: release.revision, buildId: release.buildId });
  fixture.select();
  return { ...fixture, feature, saved, control, guidance };
}

type Owner = Awaited<ReturnType<typeof storyOwner>>;
function storyOwner(t: TestContext) {
  return ownerSession(t, () => prepare(t));
}

async function renameFeature(t: TestContext, owner: Owner) {
  const { feature } = owner.fixture;
  const { page, next, noMoreCalls } = await openOwnerVisit(t, 1280, owner);
  await next("GET /api/build");
  const row = page.locator('[id="item-' + feature.id + '"]');
  await row.getByRole("button", { name: /Add source/ }).press("Enter");
  const press = (name: string) => page.getByRole("button", { name, exact: true }).press("Enter");
  await press("Edit name and aliases");
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Import video");
  await page.getByRole("checkbox", { name: /Keep “Add source”/ }).check();
  await press("Review details");
  await press("Confirm name");
  const rename = await next("POST /api/build/product-identity");
  assert.deepEqual(rename.input, {
    action: "confirm-feature", ...feature, name: "Import video", aliases: ["Add source"], priorKeys: [],
    primaryArea: "Studio", app: "both",
  });
  const target = ownerIdentityReceipt.parse(rename.output);
  assert.deepEqual(target, { id: feature.id, revision: feature.revision + 1 });
  await next("GET /api/build");
  await row.getByText(/Confirmed .*You can record feedback/).waitFor();
  await noMoreCalls();
  await page.close();
  return target;
}

async function savedComment(t: TestContext, owner: Owner) {
  const { saved } = owner.fixture;
  const visit = await openOwnerVisit(t, 390, owner);
  const { page, next } = visit;
  const dialog = page.getByRole("dialog", { name: "Saved comments" });
  const press = (name: string) => page.getByRole("button", { name, exact: true }).press("Enter");
  const initial = await next("GET /api/build");
  assert.partialDeepStrictEqual(initial.output, { mode: "lookup-only", savedComments: true, commentFiling: true });
  await press("Saved comments");
  assert.deepEqual((await next(memory)).input, { action: "recent-review-notes" });
  await dialog.locator("li button").first().press("Enter");
  assert.deepEqual((await next(memory)).input, { action: "read-review-note", eventId: saved.eventId });
  await dialog.getByText(saved.comment, { exact: true }).waitFor();
  return { ...visit, dialog, press };
}

async function fileOriginal(t: TestContext, owner: Owner) {
  const { fixture: { saved: { eventId } }, post, db } = owner;
  const target = await renameFeature(t, owner);
  // Shut down ordinary writes. Neither history nor filing permits sharing.
  delete process.env.DEARBUILD_OWNER_IDENTITY_ENABLED;
  delete process.env.DEARBUILD_OWNER_MEMORY_ENABLED;
  process.env.DEARBUILD_OWNER_LOOKUP_ONLY = "1";
  process.env.DEARBUILD_OWNER_HISTORY_ENABLED = "1";
  delete process.env.DEARBUILD_OWNER_FILING_ENABLED;
  delete process.env.DEARBUILD_OWNER_GUIDANCE_ENABLED;
  await post(filing, { action: "review", eventId }, 403);
  process.env.DEARBUILD_OWNER_FILING_ENABLED = "1";
  const { page, next, noMoreCalls, dialog, press } = await savedComment(t, owner);
  await press("Review filing");
  const request = { action: "review", compare: true, eventId };
  const load = await next(filing);
  assert.deepEqual(load.input, request);
  const snapshot = associationReviewFor(eventId).parse(load.output);
  assert.ok(snapshot);
  assert.equal(snapshot.current, null);
  assert.equal(snapshot.choices.candidates.length, 1);
  assert.partialDeepStrictEqual(snapshot.choices.candidates[0], { ...target, name: "Import video", placement: "consistent" });
  const option = snapshot.options.find(o => o.target?.id === target.id);
  assert.ok(option);
  const command = associationCommandFor(snapshot).parse({ ...option, eventId, disposition: "request", reason, outcome });
  assert.deepEqual(command.target, target);
  const panel = dialog.getByRole("region", { name: "Comment filing" });
  await panel.getByRole("radio", { name: /^Import video/ }).press("Space");
  await panel.getByRole("radio", { name: /^Request/ }).press("Space");
  await panel.getByRole("textbox", { name: "Why (optional)" }).fill(reason);
  await panel.getByRole("textbox", { name: "Intended result (optional)" }).fill(outcome);
  await press("Confirm filing");
  const filed = await next(filing);
  assert.deepEqual(filed.input, command);
  const receipt = associationReceiptFor(command).parse(filed.output);
  assert.equal(receipt?.revision, 1);
  const refreshed = await next(filing);
  assert.deepEqual(refreshed.input, request);
  assert.equal(associationReviewFor(eventId, 1).parse(refreshed.output)?.current?.revision, 1);
  await panel.getByText("Current filing", { exact: true }).waitFor();
  await noMoreCalls();
  await page.close();
  assert.equal(await db.buildReviewNoteAssociation.count(), 1);
  assert.equal(await db.buildMemoryEvent.count(), 0);
  assert.equal(await db.buildReviewGuidanceConsent.count(), 0);
  process.env.DEARBUILD_GUIDANCE_ENABLED = "1";
  await post(review, { action: "pending", eventId }, 403);
  await post(share, {}, 403);
  process.env.DEARBUILD_OWNER_GUIDANCE_ENABLED = "1";
  return target;
}

// A second visit while the proposal is pending must still give no approved answer.
async function checkPending(t: TestContext, owner: Owner, target: Awaited<ReturnType<typeof fileOriginal>>) {
  const visit = await openOwnerVisit(t, 390, owner);
  const { page, next, noMoreCalls } = visit;
  await next("GET /api/build");
  await page.getByRole("button", { name: "Product", exact: true }).press("Enter");
  await page.getByRole("combobox", { name: "Edition", exact: true }).selectOption("estio");
  await page.getByRole("textbox", { name: "Question", exact: true }).fill(question);
  const panel = page.getByRole("region", { name: "Ask a question" });
  const preview = panel.getByRole("button", { name: "Preview guidance" });
  const request = { action: "preview", app: "estio", question };
  await preview.press("Enter");
  const suggestion = await next(memory);
  assert.deepEqual(suggestion.input, request);
  assert.partialDeepStrictEqual(ownerBriefingPreview.parse(suggestion.output),
    { status: "review", reason: "weak", match: "none" });
  await panel.getByText(/The match was weak/).waitFor();
  await selectLibraryAlias(visit, target);
  const selection = { ...target, app: "estio" };
  assert.deepEqual((await next(memory)).input, { action: "overview", target: selection });
  await preview.press("Enter");
  const selected = await next(memory);
  assert.deepEqual(selected.input, { ...request, selection });
  const pendingAnswer = ownerBriefingPreview.parse(selected.output);
  assert.partialDeepStrictEqual(pendingAnswer, { status: "unknown", reason: "no-accepted-memory", subject: selection });
  assert.ok("scopes" in pendingAnswer);
  assert.deepEqual(pendingAnswer.scopes, [{ app: "estio", accepted: [], omitted: 0 }, { app: "both", accepted: [], omitted: 0 }]);
  await panel.getByText(/No accepted guidance was found/).waitFor();
  assert.equal(await panel.getByText(decision.text).count(), 0);
  await noMoreCalls();
  await page.close();
}

async function publish(t: TestContext, owner: Owner, target: Awaited<ReturnType<typeof fileOriginal>>) {
  const { db, post, fixture: { saved: { eventId, projectId } } } = owner;
  const { page: browser, next, noMoreCalls, dialog, press } = await savedComment(t, owner);
  await press("Project guidance");
  const pending = async () => {
    const call = await next(review);
    assert.deepEqual(call.input, { action: "pending", eventId });
    const page = pendingFor(eventId, 1).parse(call.output);
    assert.ok(page);
    assert.partialDeepStrictEqual(page.current, { revision: 1, disposition: "request", target });
    return page;
  };
  const page = await pending();
  assert.deepEqual(page.proposals, []);
  const input = sharePreviewFor(page, feedback, decision);
  const field = (name: string) => dialog.getByRole("textbox", { name, exact: true });
  await press("Write project submission");
  for (const [label, value] of [["Project feedback", feedback.text], ["Feedback reason", feedback.reason],
    ["Proposed decision", decision.text], ["Decision reason", decision.reason]]) {
    assert.equal(await field(label).inputValue(), "");
    await field(label).fill(value);
  }
  await press("Preview submission");
  const draft = await next(share);
  assert.deepEqual(draft.input, input);
  const preview = shareResultFor(input, page).parse(draft.output);
  assert.ok(preview);
  const { reviewed, reviewRef } = preview;
  assert.partialDeepStrictEqual(reviewed, { eventId, audience: "project", edition: "estio",
    feature: { ...target, name: "Import video" }, feedback, decision });
  assert.equal(await db.buildMemoryEvent.count(), 0);
  assert.equal(await db.buildReviewGuidanceConsent.count(), 0);
  const submit = shareConfirmation.parse({ action: "confirm", consent: "share-with-project", reviewed, reviewRef });
  await dialog.getByText("Project audience · Estio guidance · Filing revision 1").waitFor();
  await dialog.getByText(decision.text, { exact: true }).waitFor();
  await press("Share with project");
  const shared = await next(share);
  assert.deepEqual(shared.input, submit);
  assert.ok(shareReceiptFor(submit).parse(shared.output));
  const { proposals } = await pending();
  assert.equal(proposals.length, 1);
  const proposal = proposals[0];
  const original = { recordId: reviewed.feedback.recordId, revision: 1 };
  const accepted = { recordId: reviewed.decision.recordId, revision: 2 };
  assert.partialDeepStrictEqual(proposal, { eligible: true, draftEventId: reviewed.decision.eventId,
    feedback: { ...original, ...feedback, eventId: reviewed.feedback.eventId },
    decision: { ...reviewed.decision, status: "pending", revision: 1, citation: original } });

  const previewQuestion = { action: "preview", app: "estio", question };
  await checkPending(t, owner, target);

  const intent = reviewPreviewFor(proposal, "accept", approval);
  const row = dialog.locator("details").filter({ hasText: proposal.decision.text });
  await row.locator("summary").press("Enter");
  await row.getByRole("button", { name: "Review proposal" }).press("Enter");
  assert.equal(await dialog.getByRole("radio", { checked: true }).count(), 0);
  await dialog.getByRole("radio", { name: "Accept proposal" }).press("Space");
  await field("Project review reason").fill(approval);
  await press("Preview review");
  const acceptance = await next(review);
  assert.deepEqual(acceptance.input, intent);
  const check = reviewResultFor(intent, proposal).parse(acceptance.output);
  await dialog.getByText(approval, { exact: true }).waitFor();
  assert.ok(check);
  const confirm = reviewConfirmation.parse({ action: "confirm", consent: "publish-review-reason", reviewed: check.reviewed });
  const { reviewEventId } = confirm.reviewed;
  const scope = { app: "estio", subjectId: target.id };
  const rule = { kind: "decision", text: decision.text, reason: approval };
  const guidance = { ...rule, citation: { ...scope, ...accepted }, feedbackCitation: { ...scope, ...original } };
  const { readAgentBriefing } = await import("@/lib/build/agent-briefing");
  const hidden = ["Private observation", "Add source duplicated", "Private goal", "Café", reason, outcome, eventId,
    reviewed.consentId, reviewRef, reviewed.feedback.submissionId, reviewed.feedback.eventId, proposal.draftEventId,
    reviewEventId, feedback.text, feedback.reason, decision.reason];
  async function checkBriefing(approved: boolean) {
    for (const app of ["estio", "substo"] as const) {
      const { withOwnerLookup, adminProject, BuildForbidden } = await import("@/lib/build/project-access");
      const req = new Request("https://estio.co/api/build", { headers: await require("next/headers").headers() });
      const result = await withOwnerLookup(req, "GET", async actor => {
        assert.throws(() => adminProject(actor, "write"), BuildForbidden);
        return readAgentBriefing({ app, question, selection: { ...target, app } }, actor);
      });
      assert.ok("scopes" in result);
      const visible = approved && app === "estio";
      assert.equal(result.status, visible ? "found" : "unknown");
      assert.partialDeepStrictEqual(result.subject, { ...target, app });
      assert.deepEqual(result.openWork.items, []);
      assert.deepEqual(result.scopes, [{ app, omitted: 0, accepted: visible ? [{ ...rule,
        citation: { ...guidance.citation, projectId }, feedbackCitation: { ...guidance.feedbackCitation, projectId } }] : [] },
        { app: "both", accepted: [], omitted: 0 }]);
      const { promptBlock, ...data } = result;
      const line = promptBlock.match(/\n<dearbuild-evidence>\n([^\n]+)\n<\/dearbuild-evidence>$/);
      assert.ok(line);
      assert.deepEqual(JSON.parse(line[1]), data);
      for (const value of [...hidden, ...(visible ? [] : [decision.text, approval, original.recordId, accepted.recordId])])
        assert.ok(!promptBlock.includes(value), "Private or inactive evidence in briefing");
    }
  }

  assert.equal(await db.buildMemoryEvent.count(), 2);
  assert.equal(await db.buildReviewGuidanceReview.count(), 0);
  await checkBriefing(false);
  await press("Confirm acceptance");
  const approved = await next(review);
  assert.deepEqual(approved.input, confirm);
  assert.ok(reviewReceiptFor(confirm).parse(approved.output));
  assert.deepEqual((await pending()).proposals, []);
  await dialog.getByText("Acceptance saved.").waitFor();
  await noMoreCalls();
  await browser.close();
  await checkBriefing(true);
  for (const text of ["Private observation", "Café together", "filing outcome", "split annotations", "annotations intact"]) {
    assert.partialDeepStrictEqual(ownerBriefingPreview.parse(await post(memory, { ...previewQuestion, question: text })),
      { status: "unknown", reason: "no-match", match: "none" });
  }
  assert.equal(await db.buildMemoryEvent.count(), 3);
  assert.equal(await db.buildReviewGuidanceReview.count(), 1);
  const consents = await db.buildReviewGuidanceConsent.findMany({ include: { classification: true, review: true } });
  assert.equal(consents.length, 1);
  assert.partialDeepStrictEqual(consents[0], { eventId, consentId: reviewed.consentId, classificationRevision: 1,
    classification: { eventId, revision: 1, featureId: target.id, featureRevision: target.revision, reason, outcome },
    feedbackEventId: reviewed.feedback.eventId, draftEventId: reviewed.decision.eventId, review: { eventId: reviewEventId } });
  return { original, accepted, guidance, hidden, reviewEventId, feedbackEventId: reviewed.feedback.eventId, draftEventId: proposal.draftEventId };
}

async function lookup(t: TestContext, owner: Owner, target: Awaited<ReturnType<typeof fileOriginal>>,
  { original, accepted, guidance, reviewEventId, feedbackEventId, draftEventId }: Awaited<ReturnType<typeof publish>>) {
  delete process.env.DEARBUILD_OWNER_IDENTITY_ENABLED;
  delete process.env.DEARBUILD_OWNER_MEMORY_ENABLED;
  delete process.env.DEARBUILD_REVIEW_ENABLED;
  process.env.DEARBUILD_OWNER_LOOKUP_ONLY = "1";
  const before = ownerRecords(owner.fixture.sql);
  const visit = await openOwnerVisit(t, 390, owner);
  await openLibraryLookup(visit, target);
  const { page, next, noMoreCalls } = visit;
  const draft = page.getByRole("textbox", { name: "Question", exact: true });
  const panel = page.getByRole("region", { name: "Ask a question" });
  await draft.fill(question);
  const edition = page.getByRole("combobox", { name: "Edition" });
  for (const app of ["estio", "substo"] as const) {
    if (app === "substo") await edition.selectOption(app);
    await panel.getByRole("button", { name: "Preview guidance" }).press("Enter");
    const call = await next(memory);
    assert.deepEqual(call.input, { action: "preview", app, question });
    const answer = ownerBriefingPreview.parse(call.output);
    if (app === "estio") {
      assert.equal(answer.status, "advisory");
      assert.partialDeepStrictEqual(answer.subject, { ...target, app, name: "Import video" });
      assert.deepEqual(answer.scopes, [{ app, accepted: [guidance], omitted: 0 }, { app: "both", accepted: [], omitted: 0 }]);
      await panel.getByText("Suggested subject · Import video").waitFor();
      await panel.getByText(decision.text, { exact: true }).waitFor();
    } else {
      assert.partialDeepStrictEqual(answer, { status: "review", reason: "weak", match: "none" });
      await panel.getByText(/The match was weak/).waitFor();
      assert.equal(await panel.getByText(decision.text).count(), 0);
    }
    assert.equal(await draft.inputValue(), question);
    assert.equal(await page.getByRole("region", { name: "Product overview" }).count(), 0);
    await noMoreCalls();
  }
  await edition.selectOption("estio");
  await selectLibraryAlias(visit, target);
  let chosen: OwnerBriefingPreviewRequest | undefined;
  for (const app of ["estio", "substo"] as const) {
    if (app === "substo") await edition.selectOption(app);
    const selection = { ...target, app };
    const overview = await next(memory);
    assert.deepEqual(overview.input, { action: "overview", target: selection });
    assert.equal(await draft.inputValue(), question);
    await panel.getByRole("button", { name: "Preview guidance" }).press("Enter");
    const call = await next(memory);
    assert.deepEqual(call.input, { action: "preview", app, question, selection });
    const answer = ownerBriefingPreview.parse(call.output);
    assert.ok("scopes" in answer);
    assert.equal(answer.status, app === "estio" ? "found" : "unknown");
    assert.partialDeepStrictEqual(answer.subject, { ...selection, name: "Import video" });
    assert.deepEqual(answer.scopes, [{ app, accepted: app === "estio" ? [guidance] : [], omitted: 0 },
      { app: "both", accepted: [], omitted: 0 }]);
    const summary = ownerOverview.parse(overview.output);
    assert.equal(summary.status, answer.status);
    assert.deepEqual(summary.scopes, answer.scopes);
    await panel.getByText("Guidance preview · " + (app === "estio" ? "Estio" : "Substo")).waitFor();
    const responses = JSON.stringify([overview.output, call.output]);
    assert.doesNotMatch(responses, /Private |consentId|reviewRef/);
    assert.ok(!responses.includes(owner.fixture.saved.eventId));
    if (app === "substo") {
      const visible = responses + await page.locator("body").textContent();
      for (const value of [decision.text, approval, feedback.text, original.recordId, accepted.recordId])
        assert.ok(!visible.includes(value));
      continue;
    }
    chosen = ownerBriefingPreviewRequest.parse(call.input);
    await panel.getByText(decision.text, { exact: true }).waitFor();
    await panel.locator("summary").filter({ hasText: "Reason and citations" }).press("Enter");
    await panel.getByText(approval, { exact: true }).waitFor();
    const entries = page.getByRole("region", { name: "Estio decisions and feedback" });
    for (const [label, ref, status, text] of [
      ["Accepted revision", accepted, "Decision · accepted", decision.text],
      ["Original feedback", original, "Original feedback · recorded", feedback.text],
    ] as const) {
      await panel.getByRole("button", { exact: true,
        name: `Open ${label} · Estio · revision ${ref.revision} · Subject ${target.id} · Record ${ref.recordId}` }).press("Enter");
      const history = await next(memory);
      assert.deepEqual(history.input, { action: "read", target: { subjectId: target.id, nodeRevision: target.revision,
        app, kind: "feature" } });
      const { items } = ownerMemoryPage.parse(history.output);
      assert.equal(items.length, 3);
      assert.partialDeepStrictEqual(items[0], { ...original, ...feedback, eventId: feedbackEventId, status: "recorded", head: true });
      assert.partialDeepStrictEqual(items[1], { recordId: accepted.recordId, revision: 1, eventId: draftEventId,
        status: "draft", current: false, feedback: original });
      assert.partialDeepStrictEqual(items[2], { ...accepted, eventId: reviewEventId, current: true,
        text: decision.text, reason: approval, status: "accepted", feedback: original });
      await entries.getByText("Cited revision", { exact: true }).waitFor();
      await entries.getByText(status + " · revision " + ref.revision, { exact: true }).waitFor();
      await entries.getByText("Record " + ref.recordId, { exact: true }).waitFor();
      await entries.getByText(text, { exact: true }).waitFor();
      await page.getByRole("button", { name: "Close history" }).press("Enter");
    }
  }
  assert.equal(await noMoreCalls(), 10);
  assert.deepEqual(ownerRecords(owner.fixture.sql), before);
  assert.ok(chosen?.selection);
  await page.close();
  return { question: chosen.question, selection: chosen.selection };
}

test("one Add source pin reaches lookup-only Workspace and a separately authorized first prompt", {
  skip: !bin, timeout: 90_000,
}, async t => {
  const owner = await storyOwner(t);
  const { db, fixture: { saved, control } } = owner;
  async function noWork() {
    assert.deepEqual(await db.buildReviewNote.findMany(), [saved]);
    assert.deepEqual(await db.buildControl.findMany(), control);
    assert.deepEqual(await Promise.all([db.buildJob.count(), db.buildTalk.count(), db.buildRoutingInbox.count(),
      db.buildRoutingAttempt.count(), db.buildRoutingReceipt.count(), db.buildGuidancePermit.count()]), [0, 0, 0, 0, 0, 0]);
  }
  await noWork();
  const target = await fileOriginal(t, owner);
  await noWork();
  const { page, next, noMoreCalls, dialog } = await savedComment(t, owner);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Review filing").press("Enter");
  assert.deepEqual((await next(filing)).input, { action: "review", compare: true, eventId: saved.eventId });
  await button("Back to features").press("Enter");
  assert.equal(await button("Check delivery").count(), 0);
  await button("Project guidance").press("Enter");
  assert.deepEqual((await next(review)).input, { action: "pending", eventId: saved.eventId });
  await dialog.getByText("No pending proposals found.").waitFor();
  assert.equal(await noMoreCalls(), 5);
  await page.keyboard.press("Escape");
  await dialog.waitFor({state:"hidden"});
  await button("Product").press("Enter");
  const edition = page.getByRole("combobox", { name: "Edition", exact: true });
  await edition.selectOption("estio");
  await page.getByRole("button", { name: /^Import video/ }).press("Enter");
  assert.deepEqual((await next(memory)).input, { action:"overview", target:{...target,app:"estio"} });
  const index = { action:"feature-comments", target:{...target,app:"estio"}, after:null };
  await button("Filed comments").press("Enter");
  assert.deepEqual((await next(memory)).input, index);
  const filed = page.getByRole("dialog", { name:"Filed comments" });
  await filed.locator("li button").first().press("Enter");
  assert.deepEqual((await next(memory)).input, index);
  assert.deepEqual((await next(memory)).input, { action:"read-review-note", eventId:saved.eventId });
  assert.deepEqual((await next(memory)).input, index);
  await filed.getByText(saved.comment, { exact:true }).waitFor();
  assert.equal(await filed.getByText("Delivery evidence").count(), 0);
  await page.keyboard.press("Escape");
  await edition.selectOption("substo");
  assert.deepEqual((await next(memory)).input, { action:"overview", target:{...target,app:"substo"} });
  assert.equal(await button("Filed comments").count(), 0);
  assert.equal(await noMoreCalls(), 11);
  await page.close();
  assert.equal(await db.buildMemoryEvent.count(), 0);
  const published = await publish(t, owner, target);
  await noWork();
  delete process.env.DEARBUILD_OWNER_GUIDANCE_ENABLED;
  await owner.post(review, { action: "pending", eventId: saved.eventId }, 403);
  delete process.env.DEARBUILD_GUIDANCE_ENABLED;
  delete process.env.DEARBUILD_OWNER_FILING_ENABLED;
  await owner.post(filing, { action: "review", eventId: saved.eventId }, 403);
  delete process.env.DEARBUILD_OWNER_HISTORY_ENABLED;
  await owner.post(memory, index, 403);
  const choice = await lookup(t, owner, target, published);
  await noWork();

  // End the interactive trial. No browser actor, cookies or lookup permission
  // authorize the separate offline run. Leave every write switch off.
  delete process.env.DEARBUILD_OWNER_LOOKUP_ONLY;
  owner.session.userId = "";
  owner.session.isAuthenticated = false;
  const before = ownerRecords(owner.fixture.sql);
  const { internalUserId, clerkUserId } = owner.admin;
  const { projectId, releaseRevision } = saved;
  const { promptBlock, ...data } = await pinFirstPrompt(t, { internalUserId, clerkUserId, projectId },
    releaseRevision, control[0].revision, choice.question, choice.selection);
  const { guidance, hidden } = published;
  assert.deepEqual(data, {
    status: "found", reason: null, match: "explicit", incomplete: true,
    subject: { ...target, app: "estio", name: "Import video", kind: "feature", scope: "both" },
    scopes: [{ app: "estio", omitted: 0, accepted: [{ ...guidance, citation: { ...guidance.citation, projectId },
      feedbackCitation: { ...guidance.feedbackCitation, projectId } }] }, { app: "both", omitted: 0, accepted: [] }],
    openWork: { status: "unknown", reason: null, items: [] }, release: { status: "unknown" },
  });
  assert.deepEqual(JSON.parse(promptBlock.split("\n").at(-2)!), data);
  assert.doesNotMatch(promptBlock, /private-|clerk|threadId|grantId|questionId|Add source|substo/i);
  for (const value of [...hidden, question]) assert.ok(!promptBlock.includes(value), "Unexpected disclosure in first prompt");
  assert.deepEqual(ownerRecords(owner.fixture.sql), before);
  await noWork();
});
