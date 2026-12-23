import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import {
  associationCommandFor, associationHistoryFor, associationReceiptFor, associationReviewFor,
} from "@/lib/build/review-note-association-api";
import { importVideo, memory, note, openCompareOwner, renamed, search } from "./compare-owner-journey.test.fixture";
import { denied } from "./offline-browser";
import { unfiledNotesFor } from "@/lib/build/review-history-api";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const route = "POST /api/build/review-note-association";
const { eventId } = note;
const reason = "  Keep <b>my words</b> 📝.\n  ";
const outcome = "  Keep one copy.\nKeep all my notes.  ";

test("the original owner files, recovers a lost reply after removal, corrects and removes through the real handlers", {
  skip: !bin, timeout: 60_000,
}, async t => {
  const key = "DEARBUILD_ASSOCIATION_REVIEW_KEY";
  const previous = process.env[key];
  process.env[key] = randomBytes(32).toString("hex");
  t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  const { page, state, next, post, revokeOwner, renameImport } = await openCompareOwner(t, bin!);
  const dialog = page.getByRole("dialog", { name: "Saved comments" });
  const filing = dialog.getByRole("region", { name: "Comment filing" });
  const press = (name: string) => page.getByRole("button", { name, exact: true }).press("Enter");
  const select = (name: string) => filing.getByRole("radio", { name: new RegExp("^" + name) }).press("Space");
  const why = filing.getByRole("textbox", { name: "Why (optional)" });
  const result = filing.getByRole("textbox", { name: "Intended result (optional)" });
  const read = { action: "review", compare: true, eventId };
  const query = { action: "unfiled-review-notes", from: null } as const;
  async function checkUnfiled(revision: number | null) {
    const page = unfiledNotesFor(query).parse(await post(memory,query));
    assert.ok(page);
    assert.equal(page.items.find(row => row.eventId === eventId)?.filingRevision ?? null, revision);
    assert.doesNotMatch(JSON.stringify(page), /comment|reason|outcome|authorId|release|target|goal/i);
  }
  async function review(revision: number) {
    const call = await next(route);
    assert.deepEqual(call.input, read);
    const snapshot = associationReviewFor(eventId, revision).parse(call.output);
    assert.ok(snapshot);
    assert.equal(snapshot.current?.revision ?? 0, revision);
    await filing.getByText("Current filing", { exact: true }).waitFor();
    assert.equal(await filing.getByRole("radio", { checked: true }).count(), 0);
    assert.equal(await filing.evaluate(el => el.scrollWidth <= el.clientWidth), true);
    assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth), true);
    return snapshot;
  }
  await next("GET /api/build");
  await checkUnfiled(0);
  await press("Saved comments");
  assert.deepEqual((await next(memory)).input, { action: "recent-review-notes" });
  await press("Unfiled only");
  assert.deepEqual((await next(memory)).input, query);
  await dialog.getByRole("button", { name: /Add source in the Library header/ }).press("Enter");
  assert.deepEqual((await next(memory)).input, { action: "read-review-note", eventId });
  await press("Review filing");
  await review(0);
  await select(importVideo.name);
  await select("Idea");
  await why.fill(reason);
  await result.fill(outcome);
  await renameImport();
  const [original, before, ...other] = await state();
  assert.equal(before.length, 0);
  await press("Confirm filing");
  await next(route, { status: 409 });
  await filing.getByRole("alert").filter({ hasText: "changed" }).waitFor();
  assert.equal(await filing.getByRole("radio").count(), 0);
  await press("Refresh filing");
  const first = await review(0);
  assert.equal(await why.inputValue(), reason);
  assert.equal(await result.inputValue(), outcome);
  await select(renamed);
  await select("Idea");
  await press("Confirm filing");
  const lost = await next(route, { loseReceipt: true });
  const command = associationCommandFor(first).parse(lost.input);
  assert.deepEqual(command.target, { id: importVideo.id, revision: 2 });
  assert.equal(command.disposition, "idea");
  assert.equal(command.reason, reason);
  assert.equal(command.outcome, outcome);
  const receipt = associationReceiptFor(command).parse(lost.output);
  assert.equal(receipt?.revision, 1);
  await checkUnfiled(null);
  await filing.getByText("Retry same change").waitFor();
  assert.equal(await filing.getByRole("textbox").count(), 0);
  assert.equal(await filing.locator("b").count(), 0);

  // The same owner corrects and removes elsewhere while this browser lacks receipt 1.
  for (const [index, target] of [search.id, null].entries()) {
    const snapshot = associationReviewFor(eventId, index + 1).parse(await post(route, read));
    assert.ok(snapshot);
    const option = snapshot.options.find(o => (o.target?.id ?? null) === target);
    const change = associationCommandFor(snapshot).parse({ ...option, eventId, disposition: target ? "request" : "undecided" });
    assert.equal(associationReceiptFor(change).parse(await post(route, change))?.revision, index + 2);
    await checkUnfiled(target ? null : index+2);
  }
  await press("Retry same change");
  const retry = await next(route);
  assert.ok(retry.body === lost.body);
  assert.deepEqual(associationReceiptFor(command).parse(retry.output), receipt);
  await filing.getByText("Change 1 was saved.").waitFor();
  assert.equal(await filing.getByText("Current filing", { exact: true }).count(), 0);
  assert.equal((await review(3)).current?.target, null);
  await filing.getByText("Unfiled · Assignment removed").waitFor();
  assert.equal(await why.inputValue(), "");
  assert.equal(await result.inputValue(), "");

  for (const [index, target] of [importVideo.id, search.id, null].entries()) {
    await select(index === 0 ? renamed : target ? search.name : "Remove assignment");
    await select(index === 0 ? "Idea" : target ? "Request" : "Undecided");
    await why.fill("Reason " + index);
    await result.fill(index === 1 ? outcome : "   ");
    await press(target ? "Confirm filing" : "Confirm removal");
    await next(route);
    const { current } = await review(4 + index);
    assert.equal(current?.target?.id ?? null, target);
    await checkUnfiled(target ? null : index+4);
    assert.equal(current?.disposition, ["idea", "request", "undecided"][index]);
    assert.equal(current?.reason, "Reason " + index);
    assert.equal(current?.outcome, index === 1 ? outcome : null);
  }
  await press("Refresh filing");
  const last = await review(6);
  await press("View correction history");
  const history = await next(route);
  assert.deepEqual(history.input, { action: "history", eventId });
  assert.deepEqual(associationHistoryFor(last).parse(history.output)?.items.map(i => i.revision), [6, 5, 4, 3, 2, 1]);
  await filing.getByRole("listitem").last().getByText(reason.trim()).waitFor();
  assert.equal(await filing.getByRole("listitem").count(), 6);
  for (const text of [note.comment, note.goal]) assert.equal(await dialog.getByText(text.trim()).textContent(), text);
  const routing = { action: "read-review-note-routing", eventId };
  const preview = (classificationRevision: number) => ({ action: "preview-review-note-routing", eventId, classificationRevision });
  await press("Back to features");
  await press("Check delivery");
  const checked = await next(memory);
  assert.deepEqual(checked.input, routing);
  assert.deepEqual(checked.output, { eventId, current: { revision: 6, disposition: "undecided", target: null },
    delivery: { state: "unknown", reason: "no-evidence" } });
  const delivery = dialog.getByRole("region", { name: "Delivery check" });
  await delivery.getByText("Unfiled · Assignment removed").waitFor();
  await delivery.getByText("No routing record is available. Delivery is unknown.").waitFor();
  await press("Preview routing");
  assert.deepEqual((await next(memory)).input, preview(6));
  await delivery.getByText(/You removed the filing/).waitFor();
  await delivery.getByText("No routing record is available. Delivery is unknown.").waitFor();
  const [saved, changes, ...rest] = await state();
  assert.deepEqual(saved, original);
  assert.equal(changes.length, 6);
  assert.deepEqual(rest, other);

  // A local write invalidates the list. Never put the old filtered row
  // back under the owner's keyboard focus after a filing change.
  await press("Back to recent comments");
  await dialog.getByText("Filing changed. Refresh comments to check the unfiled list.").waitFor({timeout:5000});
  assert.equal(await dialog.getByRole("listitem").count(),0);
  assert.equal(await page.evaluate(()=>document.activeElement?.textContent),"Refresh comments");
  await press("Refresh comments");
  const removed = unfiledNotesFor(query).parse((await next(memory)).output);
  assert.equal(removed?.items[0].filingRevision,6);
  await dialog.getByRole("button", { name: /Add source in the Library header/ }).press("Enter");
  assert.deepEqual((await next(memory)).input,{ action: "read-review-note", eventId });
  await press("Check delivery");
  assert.deepEqual((await next(memory)).input,routing);
  await delivery.getByText("Unfiled · Assignment removed").waitFor();

  // Correct the filing between the browser's delivery check and preview request.
  const snapshot = associationReviewFor(eventId, 6).parse(await post(route, read));
  assert.ok(snapshot);
  const option = snapshot.options.find(option => option.target?.id === importVideo.id);
  const change = associationCommandFor(snapshot).parse({ ...option, eventId, disposition: "idea" });
  assert.equal(associationReceiptFor(change).parse(await post(route, change))?.revision, 7);
  await press("Preview routing");
  assert.deepEqual((await next(memory, { status: 409 })).input, preview(6));
  await delivery.getByRole("alert").filter({ hasText: "Refresh delivery" }).waitFor();
  assert.equal(await delivery.getByText(/You removed the filing/).count(), 0);
  await press("Refresh delivery");
  assert.deepEqual((await next(memory)).input, routing);
  await delivery.getByText("Change 7 · Idea").waitFor();
  const beforePreview = await state();
  await press("Preview routing");
  assert.deepEqual((await next(memory)).input, preview(7));
  await delivery.getByText("You filed this as an idea. It requests no work.").waitFor();
  assert.deepEqual(await state(), beforePreview);
  await press("Back to recent comments");
  await press("Refresh comments");
  assert.deepEqual((await next(memory)).input,query);
  await dialog.getByText("No unfiled comments in Studio Library.").waitFor({timeout:5000});
  await press("Unfiled only");
  assert.deepEqual((await next(memory)).input,{ action: "recent-review-notes" });
  await dialog.getByRole("button", { name: /Add source in the Library header/ }).press("Enter");
  assert.deepEqual((await next(memory)).input,{ action: "read-review-note", eventId });
  await press("Check delivery");
  assert.deepEqual((await next(memory)).input,routing);
  await delivery.getByText("Change 7 · Idea").waitFor();
  assert.deepEqual(await state(),beforePreview);
  await revokeOwner();
  await press("Preview routing");
  assert.deepEqual((await next(memory, { status: 403 })).input, preview(7));
  await denied(page);
  assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length]), [0, 0]);
});
