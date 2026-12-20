import assert from "node:assert/strict";
import test from "node:test";
import { ownerMemoryPage, type OwnerMemoryRequest } from "@/lib/build/product-memory-api";
import { ownerOverview } from "@/lib/build/product-overview-api";
import { recentReviewNotes, reviewNoteDetail } from "@/lib/build/review-history-api";
import { reviewNoteFeaturesFor } from "@/lib/build/review-note-features-api";
import { guidance, importVideo, memory, note, openCompareOwner, release, renamed, search } from "./compare-owner-journey.test.fixture";
import { denied, pollingStopped } from "./offline-browser";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const draft = { text: "  Keep this unsent feedback.\nKeep this line 📝.  ", reason: "  Retain my draft reason.\n " };

test("the Library owner compares a persisted comment and inspects exact Estio Product revisions", {
  skip: !bin, timeout: 60_000,
}, async t => {
  const { page, next, state, recordedAt, reason, renameImport, revokeOwner } = await openCompareOwner(t, bin!);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog", { name: "Saved comments" });
  const comparison = dialog.getByRole("region", { name: "Library features" });
  const overview = dialog.getByRole("region", { name: "Product overview" });
  const openOverview = (name: string) => comparison.getByRole("listitem")
    .filter({ has: page.getByRole("heading", { name, exact: true }) }).getByRole("button", { name: "View Product overview" });
  const history = page.locator(`[id="item-${search.id}"]`);
  const words = page.getByRole("textbox", { name: "Your exact words" });
  const why = page.getByRole("textbox", { name: "Reason", exact: true });
  const requests = () => page.evaluate(() => window.dearBuildFixture.calls.map(call =>
    call.method === "GET" ? call.method : (call.input as { action: string }).action));
  const exactText = async (label: string, value: string) => {
    const prose = dialog.getByRole("heading", { name: label, exact: true }).locator("..").locator("p");
    await prose.waitFor();
    assert.equal(await prose.textContent(), value);
  };
  async function original() {
    await exactText("Original comment", note.comment);
    await exactText("Original goal", note.goal);
    await dialog.getByText("Add source in the Library header · Narrow view").waitFor();
    await dialog.getByText(release.buildId, { exact: true }).waitFor();
    assert.doesNotMatch(await dialog.innerText(), /Reviewer-reported|This selection comes from the reviewer/);
    await dialog.getByText(release.revision, { exact: true }).waitFor();
  }
  async function read(input: OwnerMemoryRequest, status = 200) {
    const call = await next(memory, { status });
    assert.deepEqual(call.input, input);
    return call.output;
  }
  async function openNote() {
    await button("Saved comments").press("Enter");
    assert.deepEqual(recentReviewNotes.parse(await read({ action: "recent-review-notes" })), {
      partial: false, items: [{ eventId: note.eventId, recordedAt, kind: "element", placementKey: note.selection.placement.key }],
    });
    await dialog.getByRole("button", { name: /Add source in the Library header/ }).press("Enter");
    assert.deepEqual(reviewNoteDetail.parse(await read({ action: "read-review-note", eventId: note.eventId })), {
      ...note, recordedAt, origin: "https://estio.co", edition: "estio", environment: "production",
      release: { revision: release.revision, buildId: release.buildId },
    });
    await original();
  }
  const compareRequest = { action: "suggest-review-note-features", eventId: note.eventId } as const;
  async function compare(name: string, revision: number, match: "name" | "alias") {
    await button("Compare features").press("Enter");
    assert.deepEqual(reviewNoteFeaturesFor(note.eventId).parse(await read(compareRequest)), {
      eventId: note.eventId, status: "choose", reason: "multiple-features", partial: false,
      candidates: [
        { ...importVideo, name, revision, match, link: "owner-described", placement: "consistent" },
        { ...search, revision: 1, match: "none", link: "owner-described", placement: "conflict" },
      ],
    });
    await comparison.getByText("Several features fit this Library page. Compare their purposes.").waitFor();
    await comparison.getByText(importVideo.purpose, { exact: true }).waitFor();
    await comparison.getByText(search.purpose, { exact: true }).waitFor();
    assert.deepEqual(await comparison.getByRole("heading", { level: 4 }).allTextContents(), [name, search.name]);
    assert.equal(await comparison.locator("input, [aria-selected], [aria-checked], [aria-pressed]").count(), 0);
    await original();
    assert.equal(await overview.count(), 0);
  }
  const requestOverview = (revision: number) => ({
    action: "overview", target: { id: importVideo.id, app: "estio", revision },
  } as const);
  async function inspect(name: string, revision: number) {
    await openOverview(name).press("Enter");
    const result = ownerOverview.parse(await read(requestOverview(revision)));
    assert.deepEqual(result, {
      subject: { ...requestOverview(revision).target, name, kind: "feature", scope: "both" },
      status: "found", release: { status: "unknown" }, openWork: { status: "unknown", proposals: [], tasks: [] },
      scopes: [{ app: "estio", omitted: 0, accepted: [{
        kind: "decision", text: guidance, reason,
        citation: { app: "estio", subjectId: importVideo.id, recordId: "fixture-decision", revision: 2 },
        feedbackCitation: { app: "estio", subjectId: importVideo.id, recordId: "fixture-feedback", revision: 1 },
      }] }, { app: "both", omitted: 0, accepted: [] }],
    });
    await overview.getByText(`${name} · Estio · Product revision ${revision}`).waitFor();
    await overview.getByText(guidance, { exact: true }).waitFor();
    await overview.getByText("Release status is unknown.").waitFor();
    await button("Back to saved comment").press("Enter");
    assert.equal(await openOverview(name).evaluate(element => element === document.activeElement), true);
    await original();
  }

  const prepared = await state();
  await next("GET /api/build");
  await history.locator("button[aria-controls^=detail-]").press("Enter");
  await history.getByRole("button", { name: "Decisions and feedback" }).press("Enter");
  const target = { subjectId: search.id, nodeRevision: 1, kind: "feature", app: "estio" } as const;
  assert.deepEqual(ownerMemoryPage.parse(await read({ action: "read", target, afterPosition: 0 })),
    { target, items: [], related: [], nextPosition: null });
  await words.fill(draft.text);
  await why.fill(draft.reason);

  await openNote();
  assert.deepEqual(await requests(), ["GET", "read", "recent-review-notes", "read-review-note"]);
  await compare(importVideo.name, 1, "name");
  assert.deepEqual((await requests()).slice(4), [compareRequest.action]);
  assert.equal(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await inspect(importVideo.name, 1);
  assert.deepEqual(await state(), prepared);

  // Rename through the real identity handler while the browser still holds the old comparison.
  await renameImport();
  const afterRename = await state();
  await openOverview(importVideo.name).press("Enter");
  assert.deepEqual(await read(requestOverview(1), 409), { error: "Product memory conflict" });
  await next("GET /api/build");
  await overview.getByRole("alert").filter({ hasText: "no longer matches the current Product record" }).waitFor();
  assert.equal(await overview.getByText(guidance, { exact: true }).count(), 0);
  await button("Back to saved comment").press("Enter");
  assert.equal(await button("Compare features").evaluate(element => element === document.activeElement), true);
  assert.equal(await comparison.getByRole("listitem").count(), 0);
  await original();
  await compare(renamed, 2, "alias");
  assert.equal((await requests()).filter(action => action === "overview").length, 2);
  await inspect(renamed, 2);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  assert.equal(await words.inputValue(), draft.text);
  assert.equal(await why.inputValue(), draft.reason);
  assert.deepEqual(await state(), afterRename);

  await openNote();
  await revokeOwner();
  const afterRevocation = await state();
  await button("Compare features").press("Enter");
  assert.deepEqual(await read(compareRequest, 403), { error: "Forbidden" });
  await denied(page);
  const visible = await page.locator("body").textContent() ?? "";
  for (const text of [note.comment, note.goal, release.buildId, renamed, guidance]) assert.equal(visible.includes(text), false);
  assert.equal(await words.count(), 0);
  assert.equal(await why.count(), 0);
  assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length]), [0, 0]);
  const expected = ["GET", "read", "recent-review-notes", "read-review-note", compareRequest.action, "overview",
    "overview", "GET", compareRequest.action, "overview", "recent-review-notes", "read-review-note", compareRequest.action];
  await pollingStopped(page, expected.length);
  assert.deepEqual(await requests(), expected);
  assert.deepEqual(await state(), afterRevocation);
});
