import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Locator, Page } from "playwright";
import type { PendingPage, Proposal, ReviewRequest, ShareRequest } from "@/lib/build/review-guidance-api";
import type { ReviewNoteDetail } from "@/lib/build/review-history-api";
import { call, denied, open, pollingStopped, reply } from "./offline-browser";

const id = (n: number) => "abcdef01-2345-4678-9abc-" + String(n).padStart(12, "0");
const eventId = id(1);
const otherId = id(2);
const recordedAt = "2026-12-20T13:00:00.123Z";
const earlier = "2026-12-20T12:00:00.123Z";
const note: NonNullable<ReviewNoteDetail> = {
  eventId, recordedAt, origin: "https://estio.co", edition: "estio", environment: "production",
  selectionSource: "reviewer-reported",
  selection: { kind: "page", routeTemplate: "/studio/library", viewportClass: "narrow" },
  comment: "Private capture about my source 📝", goal: "Private goal about my saved note",
  release: { revision: "a".repeat(40), buildId: "fixture-build" },
};
const memory = "/api/build/product-memory";
const reviewApi = "/api/build/review-guidance";
const shareApi = "/api/build/review-guidance-share";
const feature = { id: "feature-" + id(10), name: "Import a video URL", purpose: "Save a video URL in Library.", app: "both", revision: 3 } as const;
const { id: featureId, revision: featureRevision } = feature;
const current: NonNullable<PendingPage["current"]> = {
  revision: 4, disposition: "request", target: { id: featureId, revision: featureRevision }, shareFeature: feature,
};
const removed: PendingPage["current"] = { revision: 5, disposition: "undecided", target: null, shareFeature: null };
const feedback = { text: "  A repeated URL can open an existing source. 📝\n\n <img src=private>  ", reason: "  Keep human notes.  " };
const decision = { text: "Reuse the existing source.", reason: "Keep one set of notes." };
const reviewReason = "  I checked this rule with the project.\n\n  ";
const reference = "a".repeat(128);
const pending = (fields: Partial<PendingPage> = {}): PendingPage =>
  ({ status: "pending", eventId, current, proposals: [], cursor: null, before: null, ...fields });
const lookup = (eventId = note.eventId, before?: string) => ({ action: "pending", eventId, ...(before && { before }) });
const find = (id = eventId) => ({ action: "read-review-note", eventId: id });

type Share = Extract<ShareRequest, { action: "confirm" }>;
type Review = Extract<ReviewRequest, { action: "confirm" }>;
const share: Share = { action: "confirm", consent: "share-with-project", reviewRef: reference, reviewed: {
  eventId, classificationRevision: current.revision, policyVersion: 1, audience: "project", edition: "estio",
  consentId: id(11), feature, feedback: { ...feedback, recordId: id(12), eventId: id(13), submissionId: id(14) },
  decision: { ...decision, recordId: id(15), eventId: id(16) },
} };
const sharePreview = { status: "review", reviewed: share.reviewed, reviewRef: reference };
const shareInput = { action: "review", eventId, classificationRevision: current.revision, feedback, decision };
const shareReceipt = { status: "saved", consentId: share.reviewed.consentId, recordedAt };
const proposal: Proposal = {
  eventId, classificationRevision: current.revision, draftEventId: share.reviewed.decision.eventId, audience: "project",
  edition: "estio", disposition: "request", feature, activeRevision: null, eligible: true, recordedAt,
  feedback: { ...feedback, recordId: share.reviewed.feedback.recordId, eventId: share.reviewed.feedback.eventId, revision: 1 },
  decision: { ...share.reviewed.decision, revision: 1, kind: "decision", status: "pending",
    citation: { recordId: share.reviewed.feedback.recordId, revision: 1 } },
};
function reviewCopy(outcome: "accept" | "dismiss"): Review {
  const { recordedAt, eligible, ...copy } = proposal;
  return { action: "confirm", consent: "publish-review-reason",
    reviewed: { ...copy, outcome, reason: reviewReason, reviewEventId: id(17) } };
}
const reviewInput = (outcome: "accept" | "dismiss") => ({
  action: "preview", eventId, classificationRevision: current.revision, draftEventId: proposal.draftEventId,
  outcome, reason: reviewReason,
});

const focus = (page: Page, name: string) => page.locator(":focus").filter({ hasText: name }).waitFor();
async function start(t: TestContext, width = 1440, guidance = true) {
  const { page } = await open(t, { width, guidance });
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  const dialog = page.getByRole("dialog", { name: "Saved comments" });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const heading = (name: string) => dialog.getByRole("heading", { name, exact: true });
  const field = (name: string) => dialog.getByRole("textbox", { name, exact: true });
  const press = async (target: string | Locator) => {
    await (typeof target === "string" ? button(target) : target).press("Enter");
  };
  const proposalRow = (text: string = feature.name) => dialog.locator("summary").filter({ hasText: text });
  const rows = () => dialog.getByRole("button", { name: /^Library page/ });
  let index = 0;
  const receive = async (url: string, input: unknown, value?: unknown, status = 200) => {
    const next = index++;
    await call(page, next, url, input);
    if (value !== undefined) await reply(page, next, status, value);
    return next;
  };
  const noCalls = async () => {
    await page.clock.runFor(250);
    assert.equal(await page.evaluate(() => window.dearBuildFixture.calls.length), index);
  };
  const disconnect = (i: number) => page.evaluate(i => window.dearBuildFixture.disconnect(i), i);
  const recent = async () => {
    await press("Saved comments");
    await receive(memory, { action: "recent-review-notes" }, { items: [
      { eventId, recordedAt, kind: "page", placementKey: null },
      { eventId: otherId, recordedAt: earlier, kind: "page", placementKey: null },
    ], partial: false });
  };
  const original = async (second = false) => {
    const id = second ? otherId : eventId;
    await press(rows().nth(second ? 1 : 0));
    await receive(memory, find(id), { ...note, eventId: id, recordedAt: second ? earlier : recordedAt });
    await heading("Original comment").waitFor();
  };
  const show = async (value?: PendingPage, event?: string) => {
    await press("Project guidance");
    const i = await receive(reviewApi, lookup(event), value);
    await focus(page, "Project guidance");
    return i;
  };
  const fillShare = async () => {
    await field("Project feedback").fill(feedback.text);
    await field("Feedback reason").fill(feedback.reason);
    await field("Proposed decision").fill(decision.text);
    await field("Decision reason").fill(decision.reason);
  };
  const select = async () => {
    await press(proposalRow());
    await press("Review proposal");
    await heading("Review proposal").waitFor();
  };
  await receive("/api/build", null, { control: null, nodes: [], edges: [], jobs: [] });
  await recent();
  await original();
  return { page, dialog, button, heading, field, press, rows, recent, original, receive, noCalls, disconnect, show,
    fillShare, select, proposalRow };
}

test("the normal Workspace has no guidance control or idle request", async t => {
  const ui = await start(t, 1440, false);
  assert.equal(await ui.button("Project guidance").count(), 0);
  await ui.noCalls();
});

for (const width of [1440, 390]) test(`separate keyboard submission and outcome confirmation at ${width}px`, async t => {
  const ui = await start(t, width);
  const { page, dialog, button, heading, field, press, noCalls, receive } = ui;
  await noCalls();
  const selectionSource = dialog.getByText("Reviewer-reported", { exact: true });
  await selectionSource.waitFor({ state: "visible" });
  const first = await ui.show(pending());
  await selectionSource.waitFor({ state: "hidden" });
  assert.deepEqual(await page.evaluate(i => {
    const { method, mode, cache, redirect, headers } = window.dearBuildFixture.calls[i];
    return { method, mode, cache, redirect, headers };
  }, first), { method: "POST", mode: "same-origin", cache: "no-store", redirect: "error", headers: { "content-type": "application/json" } });
  await dialog.getByText("No pending proposals found.").waitFor();
  await press("Write project submission");
  await focus(page, "Write project submission");
  for (const label of ["Project feedback", "Feedback reason", "Proposed decision", "Decision reason"]) {
    assert.equal(await field(label).inputValue(), "");
  }
  assert.equal(await button("Preview submission").isDisabled(), true);
  await ui.fillShare();
  await press("Back to proposals");
  await focus(page, "Write project submission");
  await press("Write project submission");
  assert.equal(await field("Project feedback").inputValue(), feedback.text);
  await press("Preview submission");
  await receive(shareApi, shareInput, { ...sharePreview, reviewed: { ...share.reviewed, decision: { ...share.reviewed.decision, reason: "Changed" } } });
  await dialog.getByText("Couldn’t verify this preview. Preview again.").waitFor();
  assert.equal(await button("Share with project").count(), 0);
  await press("Preview submission");
  await receive(shareApi, shareInput, sharePreview);
  await focus(page, "Preview project submission");
  assert.equal(await dialog.locator("dd").filter({ hasText: "A repeated URL" }).textContent(), feedback.text);
  assert.equal(await dialog.locator("img").count(), 0);
  assert.equal(await dialog.getByText("Project audience · Estio guidance · Filing revision 4").count(), 1);
  await noCalls();
  await press("Share with project");
  await receive(shareApi, share, shareReceipt);
  await receive(reviewApi, lookup(), pending({ proposals: [proposal] }));
  await dialog.getByText("Submission saved. Check pending proposals below.").waitFor();
  await ui.select();
  assert.equal(await field("Project review reason").inputValue(), "");
  assert.equal(await dialog.getByRole("radio", { checked: true }).count(), 0);
  assert.equal(await button("Preview review").isDisabled(), true);
  const outcome = width === 390 ? "dismiss" : "accept";
  const label = outcome === "accept" ? "Accept proposal" : "Dismiss proposal";
  const confirmation = outcome === "accept" ? "Confirm acceptance" : "Confirm dismissal";
  const command = reviewCopy(outcome);
  await dialog.getByRole("radio", { name: label }).press("Space");
  await field("Project review reason").fill(reviewReason);
  await press("Preview review");
  await receive(reviewApi, reviewInput(outcome), { status: "preview", reviewed: command.reviewed });
  await focus(page, "Preview proposal review");
  await dialog.getByRole("paragraph").filter({ hasText: "Pending decision · Revision 1 · No active predecessor" }).waitFor();
  await dialog.getByRole("paragraph").filter({ hasText: "Feedback citation · Revision 1 · " + proposal.feedback.recordId }).waitFor();
  assert.equal(await dialog.getByText("Project review reason", { exact: true }).locator("..").locator("p").last().textContent(), reviewReason);
  await press("Edit draft");
  assert.equal(await button(confirmation).count(), 0);
  assert.equal(await field("Project review reason").inputValue(), reviewReason);
  await press("Preview review");
  await receive(reviewApi, reviewInput(outcome), { status: "preview", reviewed: command.reviewed });
  await heading("Preview proposal review").waitFor();
  assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth), true);
  await noCalls();
  await press(confirmation);
  await receive(reviewApi, command, { status: "saved", reviewEventId: command.reviewed.reviewEventId, recordedAt });
  await receive(reviewApi, lookup(), pending());
  await dialog.getByText(outcome === "accept" ? "Acceptance saved." : "Dismissal saved.").waitFor();
  await press("Back to original comment");
  await focus(page, "Project guidance");
  await selectionSource.waitFor({ state: "visible" });
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await page.clock.runFor(50);
  await focus(page, "Saved comments");
  await noCalls();
  assert.deepEqual(await page.evaluate(() => [
    localStorage.length, sessionStorage.length, window.dearBuildFixture.calls
      .filter(c => c.url.includes("review-guidance")).some(c => /Private capture|Private goal|reviewer-reported/.test(c.body ?? "")),
  ]), [0, 0, false]);
});

test("older pages can follow an empty page and reject duplicates, cursor loops and mixed filings", async t => {
  const ui = await start(t, 390);
  const { dialog, button, press, receive } = ui;
  const historical: Proposal = { ...proposal, classificationRevision: 3, eligible: false,
    feature: { ...feature, revision: 2, name: "Import video at filing" } };
  const before = id(90);
  const next = id(91);
  const initial = pending({ before });
  const older = pending({ cursor: before, proposals: [historical], before: next });
  await ui.show(initial);
  await dialog.getByText("No pending proposals on this page.").waitFor();
  await press("Older proposals");
  await receive(reviewApi, lookup(eventId, before), older);
  await dialog.getByRole("heading", { name: "From earlier filings" }).waitFor();
  const row = ui.proposalRow(historical.feature.name);
  assert.equal(await row.evaluate(el => el === document.activeElement), true);
  await press(row);
  await dialog.getByText("This proposal is unavailable for review under the current filing and Product revision.").waitFor();
  assert.equal(await button("Review proposal").count(), 0);
  for (const invalid of [
    pending({ cursor: next, proposals: [historical] }),
    pending({ cursor: next, before }),
  ]) {
    await press("Older proposals");
    await receive(reviewApi, lookup(eventId, next), invalid);
    await dialog.getByRole("alert").filter({ hasText: "The filing or proposals changed." }).waitFor();
    assert.equal(await row.count(), 0);
    await press("Refresh proposals");
    await receive(reviewApi, lookup(), initial);
    await press("Older proposals");
    await receive(reviewApi, lookup(eventId, before), older);
    await row.waitFor();
  }
  await press("Older proposals");
  await receive(reviewApi, lookup(eventId, next), pending({ cursor: next }));
  await dialog.getByText("End of proposals.").waitFor();
  assert.equal(await button("Older proposals").count(), 0);
  await press("Refresh proposals");
  await receive(reviewApi, lookup(), initial);
  await press("Older proposals");
  await receive(reviewApi, lookup(eventId, before), pending({ cursor: before, current: removed }));
  await dialog.getByRole("alert").filter({ hasText: "The filing or proposals changed." }).waitFor();
  await press("Refresh proposals");
  await receive(reviewApi, lookup(), initial);
  await dialog.getByRole("alert").filter({ hasText: "The filing or proposals changed." }).waitFor();
  await ui.noCalls();
});

test("refresh, another original and a higher filing revision discard stale work", async t => {
  const ui = await start(t);
  const { page, dialog, press, receive, field, button } = ui;
  const slow = await ui.show();
  await press("Refresh proposals");
  await receive(reviewApi, lookup(), pending({ current: null }));
  await dialog.getByText("No filing yet.").waitFor();
  await reply(page, slow, 200, pending());
  await ui.noCalls();
  assert.equal(await button("Write project submission").count(), 0);
  await press("Refresh proposals");
  await receive(reviewApi, lookup(), pending());
  await press("Write project submission");
  await ui.fillShare();
  await press("Preview submission");
  const oldPreview = await receive(shareApi, shareInput);
  await press("Back to recent comments");
  await ui.original(true);
  await ui.show(pending({ eventId: otherId }), otherId);
  await press("Write project submission");
  assert.equal(await field("Project feedback").inputValue(), "");
  await reply(page, oldPreview, 200, sharePreview);
  await ui.noCalls();
  assert.equal(await button("Share with project").count(), 0);
  await press("Back to recent comments");
  await ui.original();
  await press("Check delivery");
  const delivery = await receive(memory, { action: "read-review-note-routing", eventId });
  await ui.show(pending());
  await press("Write project submission");
  assert.equal(await field("Project feedback").inputValue(), feedback.text);
  await press("Preview submission");
  await receive(shareApi, shareInput, sharePreview);
  await button("Share with project").waitFor();
  await reply(page, delivery, 200, { eventId, current: { revision: 5, disposition: "undecided", target: null },
    delivery: { state: "unknown", reason: "held" } });
  await dialog.getByRole("alert").filter({ hasText: "The filing or proposals changed." }).waitFor();
  assert.equal(await button("Share with project").count(), 0);
  await press("Refresh proposals");
  await receive(reviewApi, lookup(), pending());
  await dialog.getByRole("alert").filter({ hasText: "The filing or proposals changed." }).waitFor();
  await press("Refresh proposals");
  await receive(reviewApi, lookup(), pending({ current: removed }));
  await dialog.getByText("Assignment removed.").waitFor();
  assert.equal(await button("Write project submission").count(), 0);
  await ui.noCalls();
});

test("returning from guidance requires a fresh delivery check before previewing routing", async t => {
  const ui = await start(t);
  const { page, dialog, button, press, receive } = ui;
  const delivery = { state: "unknown", reason: "held" };
  await press("Check delivery");
  await receive(memory, { action: "read-review-note-routing", eventId }, {
    eventId, current: { revision: current.revision, disposition: current.disposition, target: { ...current.target, comparison: "matched" } },
    delivery,
  });
  await dialog.getByText("Change 4 · Request").waitFor();
  await press("Preview routing");
  const check = await receive(memory, { action: "preview-review-note-routing", eventId, classificationRevision: current.revision });
  await ui.show(pending());
  await reply(page, check, 200, { eventId, classificationRevision: current.revision, advice: "incomplete", delivery });
  await press("Back to original comment");
  await focus(page, "Project guidance");
  await dialog.getByText(/Refresh delivery to check the latest assignment/).waitFor();
  assert.equal(await dialog.getByText(/cannot verify all open work/).count(), 0);
  assert.equal(await button("Preview routing").isDisabled(), true);
  await ui.noCalls();
});

test("recovers a lost share receipt after removal and keeps the original lookup separate", async t => {
  const ui = await start(t);
  const { page, dialog, button, press, receive } = ui;
  await ui.show(pending());
  await press("Write project submission");
  await ui.fillShare();
  await press("Preview submission");
  await receive(shareApi, shareInput, sharePreview);
  await press("Share with project");
  const save = await receive(shareApi, share);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await ui.disconnect(save);
  await ui.recent();
  await ui.original();
  await ui.show(pending({ current: removed }));
  await dialog.getByText("Assignment removed.").waitFor();
  await button("Check receipt").waitFor();
  await ui.noCalls();
  assert.equal(await dialog.getByText("Submission saved. Check pending proposals below.").count(), 0);
  await press("Check receipt");
  await receive(memory, find(), note);
  await receive(shareApi, { action: "recover", reviewed: share.reviewed, reviewRef: share.reviewRef },
    { ...shareReceipt, consentId: id(80) });
  await dialog.getByText("DearBuild couldn’t verify the result. Check the receipt before you continue.").waitFor();
  await ui.noCalls();
  await press("Check receipt");
  await receive(memory, find(), note);
  await receive(shareApi, { action: "recover", reviewed: share.reviewed, reviewRef: share.reviewRef }, shareReceipt);
  await receive(reviewApi, lookup(), pending({ current: removed }));
  await dialog.getByText("Submission saved. Check pending proposals below.").waitFor();
  await dialog.getByText("Assignment removed.").waitFor();
  assert.equal(await button("Write project submission").count(), 0);
  await ui.noCalls();
});

test("a missing review receipt requires a fresh preview and keeps the review draft", async t => {
  const ui = await start(t);
  const { dialog, button, press, receive, field } = ui;
  await ui.show(pending({ proposals: [proposal] }));
  await ui.select();
  await dialog.getByRole("radio", { name: "Accept proposal" }).press("Space");
  await field("Project review reason").fill(reviewReason);
  await press("Preview review");
  const command = reviewCopy("accept");
  await receive(reviewApi, reviewInput("accept"), { status: "preview", reviewed: command.reviewed });
  await press("Confirm acceptance");
  await receive(reviewApi, command, { error: "Guidance unavailable" }, 503);
  await dialog.getByText("DearBuild couldn’t verify the result. Check the receipt before you continue.").waitFor();
  await press("Check receipt");
  await receive(memory, find(), note);
  await receive(reviewApi, { action: "recover", reviewed: command.reviewed }, { error: "Guidance conflict" }, 409);
  await dialog.getByText("No matching receipt. Refresh proposals and preview again before confirming.").waitFor();
  assert.equal(await button("Confirm acceptance").count(), 0);
  assert.equal(await button("Check receipt").count(), 0);
  await press("Refresh proposals");
  await receive(reviewApi, lookup(), pending({ proposals: [proposal] }));
  await ui.select();
  assert.equal(await field("Project review reason").inputValue(), reviewReason);
  assert.equal(await dialog.getByRole("radio", { name: "Accept proposal" }).isChecked(), true);
  await ui.noCalls();
});

test("an obsolete malformed denial clears the whole private Workspace", async t => {
  const ui = await start(t);
  const { page, press } = ui;
  const pendingRequest = await ui.show();
  await press("Back to recent comments");
  await ui.original(true);
  await ui.show(pending({ eventId: otherId }), otherId);
  await reply(page, pendingRequest, 403, "Raw denial", true);
  await denied(page);
  await pollingStopped(page, 6);
});

test("only the exact disabled response stops guidance and null clears the original", async t => {
  const ui = await start(t);
  const { dialog, button, press, receive } = ui;
  const first = await ui.show();
  await reply(ui.page, first, 404, { error: "Guidance disabled", extra: true });
  await dialog.getByText("Couldn’t load proposals. Refresh proposals to try again.").waitFor();
  await press("Refresh proposals");
  await receive(reviewApi, lookup(), null);
  await dialog.getByText("This saved comment is unavailable.").waitFor();
  assert.equal(await button("Project guidance").count(), 0);
  await press("Back to recent comments");
  await ui.original();
  const canonical = await ui.show();
  await reply(ui.page, canonical, 404, { error: "Guidance disabled" });
  await dialog.getByText("Project proposal lookup is unavailable.").waitFor();
  await press("Back to original comment");
  assert.equal(await button("Project guidance").count(), 0);
  await ui.heading("Original comment").waitFor();
  await ui.noCalls();
});
