import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { featureCommentsFor, type FeatureCommentsRequest } from "@/lib/build/feature-comments-api";
import type { OwnerMemoryRequest } from "@/lib/build/product-memory-api";
import { recentReviewNotes } from "@/lib/build/review-history-api";
import { associationCommandFor, associationReceiptFor, associationReviewFor } from "@/lib/build/review-note-association-api";
import { importVideo, memory, note, openCompareOwner, release, renamed, search } from "./compare-owner-journey.test.fixture";
import { denied } from "./offline-browser";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const filing = "POST /api/build/review-note-association";
const { eventId } = note;

test("the owner traces a historical filing to an original outside the recent list through the real handlers", {
  skip: !bin, timeout: 60_000,
}, async t => {
  const key = "DEARBUILD_ASSOCIATION_REVIEW_KEY";
  const previous = process.env[key];
  process.env[key] = randomBytes(32).toString("hex");
  t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  const owner = await openCompareOwner(t, bin!);
  const { page, next, post, db, project, admin, recordedAt, state, renameImport, revokeOwner } = owner;
  const { reviewNoteColumns } = await import("@/lib/build/review-note-storage");
  const newer = Array.from({ length: 25 }, () => {
    const data = reviewNoteColumns(Buffer.from(JSON.stringify({ ...note, eventId: randomUUID(), comment: "More recent note" })), {
      projectId: project.projectId, reviewerId: admin.internalUserId, editionKey: "estio", origin: "https://estio.co",
      environment: "production", sessionVerifier: "d".repeat(64), release,
    });
    assert.ok(data);
    return { ...data, recordedAt: new Date(Date.parse(recordedAt) + 60_000) };
  });
  await db.buildReviewNote.createMany({ data: newer });
  const recent = recentReviewNotes.parse(await post(memory, { action: "recent-review-notes" }));
  assert.equal(recent.partial, true);
  assert.equal(recent.items.some(item => item.eventId === eventId), false);

  async function assign(id: string | null, revision: number) {
    const review = associationReviewFor(eventId).parse(await post(filing, { action: "review", eventId }));
    assert.ok(review);
    const option = review.options.find(option => (option.target?.id ?? null) === id);
    assert.ok(option);
    const command = associationCommandFor(review).parse({ ...option, eventId, disposition: id ? "request" : "undecided" });
    assert.equal(associationReceiptFor(command).parse(await post(filing, command))?.revision, revision);
  }

  const originalTarget = { id: importVideo.id, revision: 1, app: "estio" } as const;
  const renamedTarget = { ...originalTarget, revision: 2 };
  const searchTarget = { ...originalTarget, id: search.id };
  const row = (id: string) => page.locator(`[id="item-${id}"]`);
  const expand = (id: string) => row(id).locator("button[aria-controls^=detail-]").press("Enter");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const opener = (id: string) => row(id).getByRole("button", { name: "Filed comments", exact: true });
  const dialog = page.getByRole("dialog", { name: "Filed comments" });
  const choose = () => dialog.getByRole("button", { name: /^Comment 1/ }).press("Enter");
  const absent = () => dialog.getByText("No filed comments could be verified. Other comments may exist.").waitFor();
  async function read(input: OwnerMemoryRequest, status = 200) {
    const actual = await next(memory, { status });
    assert.deepEqual(actual.input, input);
    return actual.output;
  }
  async function index(target: FeatureCommentsRequest["target"]) {
    return featureCommentsFor(target).parse(await read({ action: "feature-comments", target }));
  }
  async function close(id: string) {
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await page.clock.runFor(50);
    assert.equal(await opener(id).evaluate(el => el === document.activeElement), true);
  }
  async function exact(label: string, value: string) {
    const prose = dialog.getByRole("heading", { name: label, exact: true }).locator("..").locator("p");
    await prose.waitFor();
    assert.equal(await prose.textContent(), value);
  }

  await assign(importVideo.id, 1);
  await next("GET /api/build");
  await expand(importVideo.id);
  assert.equal(await opener(importVideo.id).count(), 0);
  await page.getByRole("combobox", { name: "App", exact: true }).selectOption("estio");
  await opener(importVideo.id).press("Enter");
  assert.deepEqual((await index(originalTarget)).items, [{
    eventId, recordedAt, classificationRevision: 1, disposition: "request", featureRevision: 1, relation: "review",
  }]);
  await renameImport();
  const afterRename = await state();

  await choose();
  assert.deepEqual(await read({ action: "feature-comments", target: originalTarget }, 409), { error: "Product memory conflict" });
  await next("GET /api/build");
  await dialog.getByText(/Return to Product and open Filed comments again/).waitFor();
  await button("Return to Product").press("Enter");
  await page.clock.runFor(50);
  assert.equal(await opener(importVideo.id).evaluate(el => el === document.activeElement), true);

  await opener(importVideo.id).press("Enter");
  await dialog.getByText(`${renamed} · Estio`).waitFor();
  assert.equal((await index(renamedTarget)).items[0].relation, "historical");
  await choose();
  await index(renamedTarget);
  await read({ action: "read-review-note", eventId });
  await read({ action: "read-review-note-routing", eventId });
  await exact("Original comment", note.comment);
  await exact("Original goal", note.goal);
  await dialog.getByText("Historical revision · Review required", { exact: true }).waitFor();
  await close(importVideo.id);
  assert.deepEqual(await state(), afterRename);

  await opener(importVideo.id).press("Enter");
  await index(renamedTarget);
  await choose();
  await index(renamedTarget);
  await read({ action: "read-review-note", eventId });
  await assign(search.id, 2);
  await read({ action: "read-review-note-routing", eventId });
  assert.equal((await index(renamedTarget)).status, "unknown");
  await absent();
  assert.equal(await dialog.getByRole("heading", { name: "Original comment" }).count(), 0);
  await close(importVideo.id);

  await expand(search.id);
  await opener(search.id).press("Enter");
  assert.deepEqual((await index(searchTarget)).items, [{
    eventId, recordedAt, featureRevision: 1, classificationRevision: 2, disposition: "request", relation: "review",
  }]);
  await assign(null, 3);
  const afterRemoval = await state();
  await choose();
  assert.equal((await index(searchTarget)).status, "unknown");
  await absent();
  await close(search.id);
  assert.deepEqual(await state(), afterRemoval);

  // An owner can leave Saved comments while a submission is unresolved.
  // Wait for that response, then read the current index on explicit refresh.
  await button("Saved comments").press("Enter");
  const saved = page.getByRole("dialog", { name: "Saved comments" });
  const recentFromBrowser = recentReviewNotes.parse(await read({ action: "recent-review-notes" }));
  const newest = recentFromBrowser.items[0];
  await saved.getByRole("button", { name: /^Add source in the Library header/ }).first().press("Enter");
  await read({ action: "read-review-note", eventId: newest.eventId });
  await button("Review filing").press("Enter");
  const review = await next(filing);
  assert.deepEqual(review.input, { action: "review", eventId: newest.eventId });
  await saved.getByRole("radio", { name: /^Search saved sources/ }).press("Space");
  await saved.getByRole("radio", { name: /^Idea/ }).press("Space");
  await button("Confirm filing").press("Enter");
  await page.keyboard.press("Escape");
  await saved.waitFor({ state: "detached" });
  await page.clock.runFor(50);
  await opener(search.id).press("Enter");
  await dialog.getByText("Wait for the filing check to finish, then refresh.").waitFor();
  await next(filing, { loseReceipt: true });
  await dialog.getByText("Refresh filed comments to check for filing changes.").waitFor();
  await button("Refresh filed comments").press("Enter");
  assert.equal((await index(searchTarget)).items[0].eventId, newest.eventId);
  await dialog.getByRole("listitem").waitFor();
  await close(search.id);

  await opener(search.id).press("Enter");
  await close(search.id);
  await revokeOwner();
  const afterDenial = await state();
  await read({ action: "feature-comments", target: searchTarget }, 403);
  await denied(page);
  assert.deepEqual(await state(), afterDenial);
});
