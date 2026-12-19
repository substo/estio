import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { LibraryAssociationReview } from "@/lib/build/review-note-association-api";
import { importVideo, note, search } from "./compare-owner-journey.test.fixture";
import { call, denied, open, pollingStopped, reply } from "./offline-browser";

const { eventId } = note;
const url = "/api/build/review-note-association";
const memory = "/api/build/product-memory";
const recordedAt = "2026-12-20T13:00:00.123Z";
const target = { id: importVideo.id, revision: 1 };
const read = { action: "review", eventId };
const history = { action: "history", eventId };
const choices: LibraryAssociationReview["choices"] = {
  status: "choose", eventId, partial: false, reason: "multiple-features", candidates: [
    { ...importVideo, revision: 1, match: "name", placement: "consistent", link: "verified" },
    { ...search, revision: 2, match: "none", placement: "conflict", link: "owner-described" },
  ],
};
const item = (revision: number) => ({
  revision, recordedAt, target: revision % 2 ? target : null, disposition: "idea" as const, reason: "Reason #" + revision, outcome: null,
});
function snapshot(revision = 0): LibraryAssociationReview {
  const ref = (n: number) => ({ changeId: "abcdef01-2345-4678-9abc-00000000000" + n,
    expectedRevision: revision, reviewRef: String(n).repeat(180) });
  return { status: "review", eventId, choices, current: revision ? item(revision) : null, options: [
    { action: "file", target, ...ref(4) }, { action: "file", target: { id: search.id, revision: 2 }, ...ref(5) },
    { action: "unfile", target: null, ...ref(6) },
  ] };
}

async function start(t: TestContext, width = 1440) {
  const { page } = await open(t, { width });
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const press = (name: string) => button(name).press("Enter");
  const dialog = page.getByRole("dialog", { name: "Saved comments" });
  const panel = dialog.getByRole("region", { name: "Comment filing" });
  const why = panel.getByRole("textbox", { name: "Why (optional)" });
  const count = () => page.evaluate(() => window.dearBuildFixture.calls.length);
  const review = async (index: number, value: unknown, action = "Review filing") => {
    await press(action);
    await call(page, index, url, read);
    await reply(page, index, 200, value);
  };
  async function openNote(index: number) {
    await press("Saved comments");
    await call(page, index, memory, { action: "recent-review-notes" });
    await reply(page, index, 200, { items: [{ eventId, recordedAt, kind: "element", placementKey: note.selection.placement.key }], partial: false });
    await dialog.getByRole("button", { name: /Add source in the Library header/ }).press("Enter");
    await call(page, index + 1, memory, { action: "read-review-note", eventId });
    await reply(page, index + 1, 200, { ...note, recordedAt, origin: "https://estio.co", edition: "estio",
      environment: "production", release: { revision: "a".repeat(40), buildId: "historical-build" } });
    await dialog.getByText(note.comment.trim()).waitFor();
  }
  await call(page, 0);
  await reply(page, 0, 200, { control: null, nodes: [], edges: [], jobs: [] });
  await openNote(1);
  return { page, button, press, dialog, panel, why, count, review, openNote };
}

for (const width of [390, 1440]) test(`explicit keyboard choices, drafts, long prose and focus at ${width}px`, async t => {
  const { page, button, press, dialog, panel, why, count, review, openNote } = await start(t, width);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  assert.equal(await button("Review filing").evaluate(el => el === document.activeElement), true);
  await review(3, snapshot());
  await panel.getByText("Unfiled · No changes yet").waitFor();
  assert.equal(await panel.getByRole("heading", { name: "Comment filing · Estio" }).evaluate(el => el === document.activeElement), true);
  assert.equal(await panel.getByRole("radio", { checked: true }).count(), 0);
  assert.equal(await button("Confirm filing").isDisabled(), true);
  await button("Refresh filing").press("Tab");
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowDown");
  assert.equal(await panel.getByRole("radio", { name: /^Search saved sources/ }).isChecked(), true);
  assert.equal(await panel.getByRole("radio", { name: /^Request/ }).isChecked(), true);
  const prose = "  <strong>\n" + "W".repeat(3986) + "  ";
  await why.fill(prose);
  assert.equal(await count(), 4);
  assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth), true);
  assert.equal(await panel.evaluate(el => el.scrollWidth <= el.clientWidth), true);
  await press("Back to features");
  assert.equal(await button("Review filing").evaluate(el => el === document.activeElement), true);
  await review(4, snapshot());
  assert.equal(await why.inputValue(), prose);
  assert.equal(await panel.getByRole("radio", { checked: true }).count(), 0);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await page.clock.runFor(50);
  assert.equal(await button("Saved comments").evaluate(el => el === document.activeElement), true);
  await openNote(5);
  await review(7, snapshot());
  assert.equal(await why.inputValue(), prose);
  assert.equal(await count(), 8);
  assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length]), [0, 0]);
});

test("binds two history pages, drops mixed history and never substitutes an older target", async t => {
  const { page, press, button, panel, review, why } = await start(t);
  const latest = snapshot(22);
  await review(3, latest);
  await panel.getByText("Unfiled · Assignment removed").waitFor();
  await why.fill("Unsent reason");
  await press("View correction history");
  await call(page, 4, url, history);
  const rows = Array.from({ length: 22 }, (_, i) => item(22 - i));
  const first = { status: "history", eventId, items: rows.slice(0, 20), beforeRevision: 3 };
  await reply(page, 4, 200, first);
  await button("Older changes").waitFor();
  assert.equal(await panel.getByRole("listitem").count(), 20);
  await press("Older changes");
  await call(page, 5, url, { ...history, beforeRevision: 3 });
  await reply(page, 5, 200, { ...first, items: rows.slice(20), beforeRevision: null });
  await panel.getByRole("listitem").last().getByText("Reason #1", { exact: false }).waitFor();
  assert.equal(await panel.getByRole("listitem").count(), 22);
  assert.equal(await button("Older changes").count(), 0);
  assert.equal(await panel.getByRole("listitem").nth(20).evaluate(el => el === document.activeElement), true);
  await press("Hide history");
  assert.equal(await why.inputValue(), "Unsent reason");
  await press("View correction history");
  await call(page, 6, url, history);
  await reply(page, 6, 200, { ...first, items: [{ ...rows[0], reason: "Mixed response" }, ...rows.slice(1, 20)] });
  await call(page, 7, url, read);
  assert.equal(await panel.getByRole("listitem").count(), 0);
  assert.equal(await panel.getByRole("radio").count(), 0);
  await reply(page, 7, 200, snapshot(21));
  await panel.getByRole("alert").filter({ hasText: "Couldn’t check" }).waitFor();
  assert.equal(await panel.getByText(/Mixed response|Reason #21/).count(), 0);
  const changed = snapshot(23);
  await review(8, { ...changed, current: { ...changed.current, target: { ...target, revision: 3 } } }, "Refresh filing");
  await panel.getByText("Previously recorded feature · Product revision 3").waitFor();
  assert.equal(await why.inputValue(), "Unsent reason");
});

test("only the exact disabled response stops filing, and only filing", async t => {
  const { page, button, press, panel, review, dialog, openNote } = await start(t);
  const disabled = { error: "Review note filing disabled" };
  await review(3, { ...snapshot(1), options: [] });
  await panel.getByText(/No verified choices/).waitFor();
  assert.equal(await panel.getByRole("radio").count(), 0);
  assert.equal(await button("Confirm removal").count(), 0);
  for (const [i, body] of [{ error: "Not Found" }, { ...disabled, diagnostic: "Private error" }].entries()) {
    await press("Refresh filing");
    await call(page, 4 + i, url, read);
    await reply(page, 4 + i, 404, body);
    await panel.getByRole("alert").filter({ hasText: "Couldn’t check" }).waitFor();
  }
  await press("Refresh filing");
  await call(page, 6, url, read);
  await press("Back to features");
  await reply(page, 6, 404, disabled);
  await dialog.getByText(/Filing and correction history are disabled/).waitFor();
  assert.equal(await button("Review filing").count(), 0);
  await press("Compare features");
  await call(page, 7, memory, { action: "suggest-review-note-features", eventId });
  await reply(page, 7, 200, choices);
  await dialog.getByText(search.purpose).waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await openNote(8);
  assert.equal(await button("Review filing").count(), 0);
  assert.equal(await dialog.getByText("Private error").count(), 0);
});

test("a missing note clears the selection, malformed options cannot enable a change", async t => {
  const { page, panel, review, dialog, count } = await start(t);
  const malformed = snapshot();
  malformed.options.reverse();
  await review(3, malformed);
  await panel.getByRole("alert").waitFor();
  assert.equal(await panel.getByRole("radio").count(), 0);
  await review(4, null, "Refresh filing");
  await dialog.getByText("This saved comment is unavailable.").waitFor();
  assert.equal(await panel.count(), 0);
  assert.equal(await dialog.getByText(note.comment.trim()).count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Back to recent comments");
  assert.equal(await count(), 5);
});

test("uncertain replies keep one exact command across close and block replacement until a definite outcome", async t => {
  const { page, button, panel, press, count, review, why, dialog, openNote } = await start(t);
  const snapshot0 = snapshot();
  await review(3, snapshot0);
  await panel.getByRole("radio", { name: /^Import video/ }).check();
  await panel.getByRole("radio", { name: /^Idea/ }).check();
  const reason = "  Keep this exact draft.\n ";
  await why.fill(reason);
  const command = { ...snapshot0.options[0], eventId, disposition: "idea", reason };
  const receipt = { status: "saved", revision: 1, changeId: command.changeId, eventId, recordedAt };
  const replies: [number, unknown][] = [[503, { error: "Review note association unavailable" }],
    [201, receipt], [200, { ...receipt, changeId: snapshot0.options[1].changeId }],
    [409, { error: "Review note association conflict", private: true }], [404, { error: "Not Found" }]];
  for (const [i, [status, value]] of replies.entries()) {
    await press(i ? "Retry same change" : "Confirm filing");
    await call(page, 4 + i, url, command);
    await reply(page, 4 + i, status, value);
    await button("Retry same change").waitFor();
    assert.equal(await panel.getByRole("radio").count(), 0);
    assert.equal(await panel.getByRole("textbox").count(), 0);
    assert.equal(await count(), 5 + i);
  }
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await openNote(9);
  await review(11, snapshot(2));
  await panel.getByText("Unfiled · Assignment removed").waitFor();
  await press("Retry same change");
  await call(page, 12, url, command);
  await reply(page, 12, 200, receipt);
  await call(page, 13, url, read);
  await reply(page, 13, 200, snapshot(1));
  await panel.getByRole("alert").filter({ hasText: "Couldn’t check" }).waitFor();
  assert.equal(await button("Retry same change").count(), 0);
  assert.equal(await panel.getByText("Current filing", { exact: true }).count(), 0);
  await review(14, snapshot(2), "Refresh filing");
  await panel.getByText("Unfiled · Assignment removed").waitFor();
  assert.equal(await page.evaluate(() => window.dearBuildFixture.calls[4].body === window.dearBuildFixture.calls[12].body), true);
  assert.equal(await dialog.evaluate(el => /reviewRef|changeId|expectedRevision/.test(el.innerHTML)), false);
});

for (const status of [401, 403]) test(`late filing denial ${status} clears the workspace without JSON`, async t => {
  const { page, press, review, panel, why } = await start(t);
  await review(3, snapshot(1));
  await why.fill("Private draft");
  await panel.getByRole("radio", { name: "Remove assignment" }).check();
  await panel.getByRole("radio", { name: /^Undecided/ }).check();
  await press("Confirm removal");
  await call(page, 4, url, { ...snapshot(1).options[2], eventId, disposition: "undecided", reason: "Private draft" });
  await press("Back to recent comments");
  await reply(page, 4, status, "Raw denial", true);
  await denied(page);
  await pollingStopped(page, 5);
});

test("late choices and history cannot replace a refreshed removal", async t => {
  const { page, press, review, panel, count } = await start(t);
  await press("Review filing");
  await call(page, 3, url, read);
  await review(4, snapshot(1), "Refresh filing");
  await press("View correction history");
  await call(page, 5, url, history);
  await review(6, snapshot(2), "Refresh filing");
  await panel.getByText("Unfiled · Assignment removed").waitFor();
  await reply(page, 5, 200, { status: "history", eventId, items: [item(1)], beforeRevision: null });
  await reply(page, 3, 200, snapshot(1));
  await page.clock.runFor(50);
  assert.equal(await panel.getByRole("listitem").count(), 0);
  assert.equal(await panel.getByRole("radio", { name: "Remove assignment" }).count(), 0);
  assert.equal(await panel.getByText("Unfiled · Assignment removed").count(), 1);
  assert.equal(await panel.getByText(/Reason #1/).count(), 0);
  assert.equal(await count(), 7);
});

test("a strict input rejection retains prose for correction, and a null write clears the note", async t => {
  const { page, press, review, panel, why, dialog, count } = await start(t);
  const reason = "  First reason  ";
  const select = async () => {
    await panel.getByRole("radio", { name: /^Import video/ }).check();
    await panel.getByRole("radio", { name: /^Idea/ }).check();
  };
  await review(3, snapshot());
  await select();
  await why.fill(reason);
  await press("Confirm filing");
  const command = { ...snapshot().options[0], eventId, disposition: "idea", reason };
  await call(page, 4, url, command);
  await reply(page, 4, 400, { error: "Invalid review note association" });
  await panel.getByRole("alert").filter({ hasText: "check your entries" }).waitFor();
  assert.equal(await panel.getByText("Retry same change").count(), 0);
  await review(5, snapshot(), "Refresh filing");
  assert.equal(await why.inputValue(), reason);
  await select();
  await why.fill("Corrected reason");
  await press("Confirm filing");
  await call(page, 6, url, { ...command, reason: "Corrected reason" });
  await reply(page, 6, 200, null);
  await dialog.getByText("This saved comment is unavailable.").waitFor();
  assert.equal(await panel.count(), 0);
  assert.equal(await count(), 7);
});
