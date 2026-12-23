import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { Locator } from "playwright";
import { openOwnerVisit, ownerSession } from "../../app/(main)/dearbuild/offline-owner.test.fixture";
import { reviewNoteDetail } from "../../lib/build/review-history-api";
import { associationCommandFor, associationReceiptFor, associationReviewFor } from "../../lib/build/review-note-association-api";
import { scanSources, sourceFileId } from "../../lib/build/scanner";
import { signInTestAdmin } from "../../lib/build/test-postgres";

const memory = "POST /api/build/product-memory";
const filing = "POST /api/build/review-note-association";
const file = "app/(main)/studio/(tenant)/library/page.tsx";

test("the original owner files the reported selection once through Workspace", { timeout: 55_000 }, async t => {
  const input = JSON.parse(readFileSync(0, "utf8"));
  assert.equal(process.env.NODE_ENV, "test");
  assert.match(input.dir, /^\/tmp\/dearbuild-test-[a-zA-Z0-9]+$/);
  const detail = reviewNoteDetail.parse(input.detail);
  assert.ok(detail && detail.selection.kind === "element" && detail.goal !== undefined);
  const { eventId, recordedAt, release, comment, goal } = detail;
  process.env.DATABASE_URL = process.env.DIRECT_URL =
    "postgresql://serving@127.0.0.1:55439/postgres?host=" + encodeURIComponent(input.dir);
  process.env.DEARBUILD_ASSOCIATION_REVIEW_KEY = randomBytes(32).toString("hex");
  const owner = await ownerSession(t, async () => {
    const { default: db } = await import("../../lib/db");
    t.after(() => db.$disconnect());
    return { db, ...await signInTestAdmin(t) };
  });
  const { db, project, post } = owner;
  assert.equal(owner.admin.internalUserId, "private-admin");
  const { reconcile } = await import("../../lib/build/store");
  await reconcile(project, scanSources(release.revision, [file], () => "fixture"));
  const feature = { id: "feature-" + randomUUID(), revision: 1 };
  assert.deepEqual(await post("POST /api/build/product-identity", {
    action: "create-feature-from-page", id: feature.id, app: "both", primaryArea: "Studio",
    pageId: sourceFileId(file), pageRevision: 1, name: "Add source", purpose: "Import a video from a URL",
  }), feature);
  const target = { ...feature, app: "estio" };
  const index = { action: "feature-comments", target, after: null };
  const control = await db.buildControl.findMany();
  async function checkPrivate(count: number) {
    assert.equal(await db.buildReviewNote.count(), 1);
    assert.equal(await db.buildReviewNoteAssociation.count(), count);
    assert.deepEqual(await db.buildControl.findMany(), control);
    assert.deepEqual(await db.$transaction([
      db.buildReviewGuidanceConsent.count(), db.buildReviewGuidanceReview.count(), db.buildGuidancePermit.count(),
      db.buildMemoryEvent.count(), db.buildRoutingInbox.count(), db.buildRoutingAttempt.count(),
      db.buildRoutingReceipt.count(), db.buildJob.count(), db.buildTalk.count(),
    ]), Array(9).fill(0));
  }
  const { page, next, noMoreCalls } = await openOwnerVisit(t, 390, owner);
  const press = (name: string) => page.getByRole("button", { name, exact: true }).press("Enter");
  async function read(input: object, route: typeof memory | typeof filing = memory) {
    const call = await next(route);
    assert.deepEqual(call.input, input);
    return call.output;
  }
  async function original(dialog: Locator) {
    for (const [heading, text] of [["Original comment", comment], ["Original goal", goal]]) {
      const prose = dialog.getByRole("heading", { name: heading, exact: true }).locator("..").locator("p");
      await prose.waitFor();
      assert.equal(await prose.textContent(), text);
    }
    const placement = dialog.getByText("Studio Library target", { exact: true }).locator("..").locator("dd");
    await placement.getByText("Reviewer-reported", { exact: true }).waitFor();
    await placement.getByText("This selection comes from the reviewer.", { exact: true }).waitFor();
    assert.match(await placement.innerText(), /^Add source in the Library header · Wide view/);
    assert.equal(await dialog.getByText("Reviewer-reported", { exact: true }).count(), 1);
  }
  await next("GET /api/build");
  await press("Saved comments");
  const saved = page.getByRole("dialog", { name: "Saved comments" });
  assert.deepEqual(await read({ action: "recent-review-notes" }), { partial: false, items: [
    { eventId, recordedAt, kind: "element", placementKey: detail.selection.placement.key },
  ] });
  const recent = saved.getByRole("button", { name: /^Add source in the Library header/ });
  await recent.waitFor();
  assert.equal(await saved.getByText("Reviewer-reported", { exact: true }).count(), 0);
  await recent.press("Enter");
  assert.deepEqual(await read({ action: "read-review-note", eventId }), detail);
  await original(saved);
  for (const [field, value] of [["Release revision", release.revision], ["Build ID", release.buildId]]) {
    assert.equal(await saved.getByText(field, { exact: true }).locator("..").locator("dd").textContent(), value);
  }

  await press("Review filing");
  const review = { action: "review", compare: true, eventId };
  const snapshot = associationReviewFor(eventId).parse(await read(review, filing));
  assert.ok(snapshot);
  assert.equal(snapshot.current, null);
  assert.equal(snapshot.choices.candidates.length, 1);
  assert.partialDeepStrictEqual(snapshot.choices.candidates[0], { ...feature, name: "Add source", placement: "consistent" });
  await saved.getByRole("radio", { name: /^Add source/ }).press("Space");
  await saved.getByRole("radio", { name: /^Idea/ }).press("Space");
  await noMoreCalls();
  await checkPrivate(0);
  assert.deepEqual(await post(memory, index), { target, status: "unknown", items: [], after: null, next: null, incomplete: false });

  await press("Confirm filing");
  const write = await next(filing);
  const command = associationCommandFor(snapshot).parse(write.input);
  assert.deepEqual(command.target, feature);
  assert.equal(command.disposition, "idea");
  assert.equal(associationReceiptFor(command).parse(write.output)?.revision, 1);
  const refreshed = associationReviewFor(eventId, 1).parse(await read(review, filing));
  assert.equal(refreshed?.comparison, "matched");
  assert.partialDeepStrictEqual(refreshed?.current, { revision: 1, disposition: "idea", target: feature });
  await saved.getByText("Change 1 was saved.").waitFor();
  await page.keyboard.press("Escape");
  await saved.waitFor({ state: "detached" });
  await page.clock.runFor(50);
  await checkPrivate(1);

  const row = page.locator(`[id="item-${feature.id}"]`);
  await row.locator("button[aria-controls^=detail-]").press("Enter");
  await page.getByRole("combobox", { name: "App", exact: true }).selectOption("estio");
  await row.getByRole("button", { name: "Filed comments", exact: true }).press("Enter");
  const filed = page.getByRole("dialog", { name: "Filed comments" });
  const expected = { target, status: "filed", after: null, next: null, incomplete: false, items: [
    { eventId, recordedAt, classificationRevision: 1, featureRevision: feature.revision, disposition: "idea", relation: "review" },
  ] };
  assert.deepEqual(await read(index), expected);
  const reference = filed.getByRole("button", { name: /^Comment 1 ·/ });
  await reference.waitFor();
  assert.equal(await filed.getByText("Reviewer-reported", { exact: true }).count(), 0);
  await reference.press("Enter");
  assert.deepEqual(await read(index), expected);
  assert.deepEqual(await read({ action: "read-review-note", eventId }), detail);
  assert.deepEqual(await read({ action: "read-review-note-routing", eventId }), { eventId,
    current: { revision: 1, disposition: "idea", target: { ...feature, comparison: "matched" } },
    delivery: { state: "unknown", reason: "no-evidence" } });
  await original(filed);
  await noMoreCalls();
  await checkPrivate(1);
});
