import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Page } from "playwright";
import type { OwnerOverview } from "@/lib/build/product-overview-api";
import type { RecentReviewNotes, ReviewNoteDetail } from "@/lib/build/review-history-api";
import type { ReviewNoteFeatures } from "@/lib/build/review-note-features-api";
import type { WorkspaceNode } from "@/lib/build/workspace-view";
import { call, denied, open, pollingStopped, reply } from "./offline-browser";

type Feature = ReviewNoteFeatures["candidates"][number];
const api = "/api/build/product-memory";
const first = "abcdef01-2345-4678-9abc-000000000002";
const second = "abcdef01-2345-4678-9abc-000000000001";
const references: RecentReviewNotes = {
  items: [
    { eventId: first, recordedAt: "2026-12-19T13:00:00.000Z", kind: "element", placementKey: "studio.library.add-source" },
    { eventId: second, recordedAt: "2026-12-19T12:00:00.000Z", kind: "page", placementKey: null },
  ], partial: false,
};
const note: NonNullable<ReviewNoteDetail> = {
  eventId: first, recordedAt: references.items[0].recordedAt, origin: "https://estio.co", edition: "estio",
  environment: "production", release: { revision: "a".repeat(40), buildId: "historical-build" },
  comment: "  Private saved comment about Add source.\n\nKeep this wording.  ", goal: "Keep one copy.\n",
  selection: { kind: "element", placement: { key: "studio.library.add-source", version: 1,
    routeTemplate: "/studio/library", viewportClass: "narrow", position: { x: 0.125, y: 0.5 } } },
};
const importVideo: Feature = {
  id: "feature-import-video", revision: 3, app: "both", name: "Import video", purpose: "<b>Save a video URL</b>\n\n" + "W".repeat(3900),
  link: "owner-described", match: "alias", placement: "consistent",
};
const search: Feature = {
  id: "feature-search", revision: 2, app: "estio", name: "Search saved sources", purpose: "Find a saved video by words.",
  link: "verified", match: "none", placement: "conflict",
};
const renamed: Feature = { ...importVideo, revision: 4, name: "Import a video URL" };
const node = ({ id, revision, name, purpose, app }: Feature): WorkspaceNode => ({
  id, revision, spec: { name, purpose, app, kind: "feature", primaryArea: "Studio", naming: "owner", product: "studio" },
});
const snapshot = (...features: Feature[]) => ({ control: null, nodes: features.map(node), edges: [], jobs: [] });
const suggestions = (overrides: Partial<ReviewNoteFeatures> = {}): ReviewNoteFeatures => ({
  eventId: first, status: "suggestion", reason: "linked-alias", partial: false, candidates: [importVideo], ...overrides,
});
const choices = suggestions({ status: "choose", reason: "multiple-features", candidates: [importVideo, search] });
const compareRequest = (eventId = first) => ({ action: "suggest-review-note-features", eventId });
const overviewRequest = ({ id, revision }: Feature) => ({ action: "overview", target: { id, revision, app: "estio" } });
function overview({ id, revision, name, app }: Feature): OwnerOverview {
  return {
    subject: { id, revision, name, scope: app, app: "estio", kind: "feature" },
    status: "found",
    scopes: [{ app: "estio", omitted: 0, accepted: [{
      kind: "decision", text: "Private accepted guidance", reason: "Retain the original.",
      citation: { subjectId: id, app: "estio", recordId: "decision-1", revision: 4 },
      feedbackCitation: { subjectId: id, app: "estio", recordId: "feedback-1", revision: 1 },
    }] }, ...(app === "both" ? [{ app: "both" as const, accepted: [], omitted: 0 }] : [])],
    openWork: { status: "verified",
      proposals: [{ jobId: "proposal-1", revision: 1, title: "Consider a clearer label", state: "proposed", stage: "proposal" }],
      tasks: [{ jobId: "task-1", revision: 4, title: "Check saved imports", state: "approved", stage: "queued" }] },
    release: { status: "unknown" },
  };
}

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const dialog = (page: Page) => page.getByRole("dialog", { name: "Saved comments" });
const comparison = (page: Page) => dialog(page).getByRole("region", { name: "Library features" });
const productOverview = (page: Page) => dialog(page).getByRole("region", { name: "Product overview" });
const inspect = (page: Page, name = importVideo.name) => comparison(page).getByRole("listitem")
  .filter({ has: page.getByRole("heading", { name, exact: true }) }).getByRole("button", { name: "View Product overview" });
const recorded = (page: Page, name = "Original comment") => dialog(page).getByRole("heading", { name }).locator("..").locator("p");
const focus = (page: Page, label: string) => page.waitForFunction(text => document.activeElement?.textContent?.trim() === text, label);
const postActions = (page: Page) => page.evaluate(() => window.dearBuildFixture.calls.filter(item => item.method === "POST")
  .map(item => (item.input as { action: string }).action));
const selectFirst = (page: Page) => dialog(page).getByRole("button", { name: /Add source in the Library header/ });

async function start(t: TestContext, width = 1440) {
  const { page } = await open(t, { width });
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  await call(page, 0);
  await reply(page, 0, 200, snapshot(importVideo, search));
  await page.getByRole("heading", { name: "Product", exact: true }).waitFor();
  return page;
}

async function openNote(page: Page, index = 1) {
  await button(page, "Saved comments").press("Enter");
  await call(page, index, api, { action: "recent-review-notes" });
  await reply(page, index, 200, references);
  await selectFirst(page).press("Enter");
  await call(page, index + 1, api, { action: "read-review-note", eventId: first });
  await reply(page, index + 1, 200, note);
  await recorded(page).waitFor();
}

async function compare(page: Page, index: number, eventId = first) {
  await button(page, "Compare features").press("Enter");
  await call(page, index, api, compareRequest(eventId));
}

for (const width of [390, 1440]) test(`compares unselected purposes and opens one Estio overview at ${width}px`, async t => {
  const page = await start(t, width);
  await openNote(page);
  const originalBox = await recorded(page).boundingBox();
  const comparisonBox = await comparison(page).boundingBox();
  assert.ok(originalBox && comparisonBox);
  if (width === 390) assert.ok(comparisonBox.y > originalBox.y + originalBox.height);
  else assert.ok(comparisonBox.x > originalBox.x + originalBox.width);
  assert.deepEqual(await postActions(page), ["recent-review-notes", "read-review-note"]);
  await focus(page, "Back to recent comments");
  await page.keyboard.press("Tab");
  await focus(page, "Compare features");
  await compare(page, 3);
  await comparison(page).getByText("Checking Library features…").waitFor();
  await reply(page, 3, 200, choices);
  await comparison(page).getByText("Several features fit this Library page. Compare their purposes.").waitFor();
  assert.deepEqual(await comparison(page).getByRole("heading", { level: 4 }).allTextContents(), [importVideo.name, search.name]);
  assert.equal(await comparison(page).getByText(importVideo.purpose.slice(0, 25), { exact: false }).textContent(), importVideo.purpose);
  await comparison(page).getByText(search.purpose).waitFor();
  await comparison(page).getByText("Uses an approved alternate name.").waitFor();
  await comparison(page).getByText("The saved control points to a different type of action.").waitFor();
  assert.equal(await comparison(page).locator("b, [aria-selected], [aria-checked], [aria-pressed], input").count(), 0);
  assert.equal(await dialog(page).evaluate(element => element.scrollWidth <= element.clientWidth), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.keyboard.press("Tab");
  assert.equal(await inspect(page).evaluate(element => element === document.activeElement), true);
  await page.keyboard.press("Space");
  await call(page, 4, api, overviewRequest(importVideo));
  await productOverview(page).getByText("Checking the current Product overview…").waitFor();
  await focus(page, "Product overview");
  await reply(page, 4, 200, overview(importVideo));
  await productOverview(page).getByText("Import video · Estio · Product revision 3").waitFor();
  await productOverview(page).getByText("Private accepted guidance").waitFor();
  await productOverview(page).getByText("Check saved imports").waitFor();
  await productOverview(page).getByText("Consider a clearer label").waitFor();
  await productOverview(page).getByText("Release status is unknown.").waitFor();
  assert.equal(await productOverview(page).getByRole("button").count(), 1);
  assert.equal(await dialog(page).getByText(note.release.buildId).isVisible(), false);
  await button(page, "Back to saved comment").press("Enter");
  assert.equal(await inspect(page).evaluate(element => element === document.activeElement), true);
  assert.equal(await recorded(page).textContent(), note.comment);
  assert.equal(await recorded(page, "Original goal").textContent(), note.goal);
  await page.keyboard.press("Escape");
  await dialog(page).waitFor({ state: "detached" });
  await page.clock.runFor(50);
  await focus(page, "Saved comments");
  assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length]), [0, 0]);
  assert.deepEqual(await postActions(page), ["recent-review-notes", "read-review-note", "suggest-review-note-features", "overview"]);
});

test("shows suggestion, partial, missing and conflicting evidence without promoting a remaining feature", async t => {
  const page = await start(t);
  await openNote(page);
  const cases: [ReviewNoteFeatures | null, RegExp, number][] = [
    [suggestions(), /^Suggested feature.*alternate name/, 1],
    [suggestions({ status: "review", reason: "placement-uncertain", candidates: [search] }), /^The saved control conflicts/, 1],
    [suggestions({ status: "review", reason: "changed-revision" }), /^The Product scan and the saved comment have different revisions/, 1],
    [suggestions({ status: "review", reason: "incomplete-links", partial: true }), /^Results are incomplete.*links/, 1],
    [suggestions({ status: "review", reason: "limit", partial: true, candidates: [] }), /^Results are incomplete.*limit/, 0],
    [suggestions({ status: "review", reason: "no-feature", candidates: [] }), /^DearBuild found no eligible feature/, 0],
    [null, /^Feature comparison is unavailable/, 0],
  ];
  for (const [index, [result, message, count]] of cases.entries()) {
    await compare(page, 3 + index);
    await reply(page, 3 + index, 200, result);
    await comparison(page).getByRole("status").filter({ hasText: message }).waitFor();
    assert.equal(await comparison(page).getByRole("listitem").count(), count);
    assert.equal(await comparison(page).locator("input, [aria-selected], [aria-pressed]").count(), 0);
  }
  assert.equal(await recorded(page).textContent(), note.comment);
  assert.equal((await postActions(page)).includes("overview"), false);
});

test("rejects mismatched and malformed results, retries a failure and stops on a rejected request", async t => {
  const page = await start(t);
  await openNote(page);
  const replies: [number, unknown][] = [[200, suggestions({ eventId: second })],
    [200, { ...choices, approved: true }], [503, {}], [400, { error: "Private rejected request" }]];
  for (const [index, [status, value]] of replies.entries()) {
    await compare(page, 3 + index);
    await reply(page, 3 + index, status, value);
    await comparison(page).getByRole("alert").filter({ hasText: status === 400 ? "couldn’t request" : "Couldn’t load" }).waitFor();
    assert.equal(await comparison(page).getByRole("listitem").count(), 0);
  }
  await button(page, "Compare features").press("Enter");
  assert.equal((await postActions(page)).length, 6);
  assert.equal(await recorded(page).textContent(), note.comment);
  assert.doesNotMatch(await dialog(page).textContent() ?? "", /Private rejected request/);
});

test("discards comparisons for a closed dialog or an earlier comment", async t => {
  const page = await start(t);
  await openNote(page);
  await compare(page, 3);
  await button(page, "Back to recent comments").press("Enter");
  assert.equal(await selectFirst(page).evaluate(element => element === document.activeElement), true);
  await dialog(page).getByRole("button", { name: /^Library page/ }).press("Enter");
  await call(page, 4, api, { action: "read-review-note", eventId: second });
  await reply(page, 4, 200, { ...note, eventId: second, recordedAt: references.items[1].recordedAt, comment: "Private second comment",
    selection: { kind: "page", routeTemplate: "/studio/library", viewportClass: "wide" } });
  await compare(page, 5, second);
  await reply(page, 3, 200, suggestions());
  await reply(page, 5, 200, suggestions({ eventId: second, status: "review", reason: "page-or-region" }));
  await comparison(page).getByText(/The comment covers the page or an area/).waitFor();
  await compare(page, 6, second);
  await page.keyboard.press("Escape");
  await dialog(page).waitFor({ state: "detached" });
  await reply(page, 6, 200, suggestions({ eventId: second }));
  await openNote(page, 7);
  assert.equal(await comparison(page).getByRole("listitem").count(), 0);
});

test("an obsolete overview cannot reopen or replace a new read, and a mismatched reply can be retried", async t => {
  const page = await start(t);
  await openNote(page);
  await compare(page, 3);
  await reply(page, 3, 200, choices);
  await inspect(page).press("Enter");
  await call(page, 4, api, overviewRequest(importVideo));
  await button(page, "Back to saved comment").press("Enter");
  await inspect(page, search.name).press("Enter");
  await call(page, 5, api, overviewRequest(search));
  await reply(page, 4, 200, overview(importVideo));
  await reply(page, 5, 200, overview(importVideo));
  await productOverview(page).getByRole("alert").filter({ hasText: "Couldn’t load the Product overview." }).waitFor();
  assert.equal(await productOverview(page).getByText("Private accepted guidance").count(), 0);
  await button(page, "Retry overview").press("Enter");
  await call(page, 6, api, overviewRequest(search));
  await reply(page, 6, 200, overview(search));
  await productOverview(page).getByText(/Search saved sources · Estio/).waitFor();
});

test("a rename conflict requires a fresh comparison and deliberate inspection of the new revision", async t => {
  const page = await start(t);
  await openNote(page);
  await compare(page, 3);
  await reply(page, 3, 200, suggestions());
  await inspect(page).press("Enter");
  await call(page, 4, api, overviewRequest(importVideo));
  await reply(page, 4, 409, { error: "Product memory conflict" });
  await call(page, 5);
  await reply(page, 5, 200, snapshot(renamed));
  await productOverview(page).getByRole("alert").filter({ hasText: "no longer matches" }).waitFor();
  assert.equal(await productOverview(page).getByText("Private accepted guidance").count(), 0);
  await button(page, "Back to saved comment").press("Enter");
  await focus(page, "Compare features");
  assert.equal(await inspect(page).count(), 0);
  assert.equal(await recorded(page).textContent(), note.comment);
  await compare(page, 6);
  await reply(page, 6, 200, suggestions({ candidates: [renamed] }));
  await comparison(page).getByRole("heading", { name: renamed.name }).waitFor();
  assert.equal((await postActions(page)).filter(action => action === "overview").length, 1);
  await inspect(page, renamed.name).press("Enter");
  await call(page, 7, api, overviewRequest(renamed));
  await reply(page, 7, 200, overview(renamed));
  await productOverview(page).getByText("Import a video URL · Estio · Product revision 4").waitFor();
  await page.clock.runFor(15_000);
  await call(page, 8);
  await reply(page, 8, 200, snapshot({ ...renamed, revision: 5 }));
  await productOverview(page).getByRole("alert").filter({ hasText: "no longer matches" }).waitFor();
  assert.equal(await productOverview(page).getByText("Private accepted guidance").count(), 0);
});

test("a stale choice already known to Product never sends an overview request", async t => {
  const page = await start(t);
  await openNote(page);
  await compare(page, 3);
  await reply(page, 3, 200, suggestions({ candidates: [{ ...importVideo, revision: 2 }] }));
  await inspect(page).press("Enter");
  await call(page, 4);
  await reply(page, 4, 200, snapshot(importVideo));
  await productOverview(page).getByRole("alert").filter({ hasText: "no longer matches" }).waitFor();
  assert.equal((await postActions(page)).includes("overview"), false);
});

test("checks Product on demand when the initial Workspace lacks the suggested feature", async t => {
  const { page } = await open(t);
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  await call(page, 0);
  await reply(page, 0, 200, snapshot(search));
  await openNote(page);
  await compare(page, 3);
  await reply(page, 3, 200, suggestions());
  await inspect(page).press("Enter");
  await call(page, 4);
  await reply(page, 4, 200, snapshot(importVideo));
  await call(page, 5, api, overviewRequest(importVideo));
  await reply(page, 5, 200, overview(importVideo));
  await productOverview(page).getByText("Import video · Estio · Product revision 3").waitFor();
});

test("a workspace refresh during inspection discards an overview of the old revision", async t => {
  const page = await start(t);
  await openNote(page);
  await compare(page, 3);
  await reply(page, 3, 200, suggestions());
  await inspect(page).press("Enter");
  await call(page, 4, api, overviewRequest(importVideo));
  await page.clock.runFor(15_000);
  await call(page, 5);
  await reply(page, 5, 200, snapshot(renamed));
  await productOverview(page).getByRole("alert").filter({ hasText: "no longer matches" }).waitFor();
  await reply(page, 4, 200, overview(importVideo));
  await button(page, "Back to saved comment").press("Enter");
  assert.equal(await inspect(page).count(), 0);
  assert.doesNotMatch(await dialog(page).textContent() ?? "", /Private accepted guidance/);
});

for (const status of [401, 403, 404]) test(`late HTTP ${status} still clears the private view`, async t => {
  const page = await start(t);
  await openNote(page);
  await compare(page, 3);
  await button(page, "Back to recent comments").press("Enter");
  await selectFirst(page).press("Enter");
  await call(page, 4, api, { action: "read-review-note", eventId: first });
  await reply(page, 4, 200, note);
  await compare(page, 5);
  await reply(page, 5, 200, suggestions());
  await inspect(page).press("Enter");
  await call(page, 6, api, overviewRequest(importVideo));
  await reply(page, 3, status, { error: status === 404 ? "Product memory disabled" : "Raw denial" });
  if (status === 404) {
    await dialog(page).waitFor({ state: "detached" });
    await page.getByText("Saved comments are unavailable.").waitFor();
    await page.clock.runFor(50);
    await focus(page, "Saved comments");
  } else await denied(page);
  await reply(page, 6, 200, overview(importVideo));
  if (status !== 404) await pollingStopped(page, 7);
  assert.doesNotMatch(await page.locator("body").textContent() ?? "", /Private saved comment|Private accepted guidance/);
});

test("returning from an overview preserves the unsent Product memory draft", async t => {
  const page = await start(t);
  const row = page.locator(`[id="item-${importVideo.id}"]`);
  await row.locator("button[aria-controls^=detail-]").press("Enter");
  await row.getByRole("button", { name: "Decisions and feedback" }).press("Enter");
  await row.getByRole("button", { name: "Estio", exact: true }).press("Enter");
  const target = { subjectId: importVideo.id, kind: "feature", app: "estio", nodeRevision: importVideo.revision };
  await call(page, 1, api, { action: "read", target, afterPosition: 0 });
  await reply(page, 1, 200, { target, items: [], related: [], nextPosition: null });
  const draft = page.getByRole("textbox", { name: "Your exact words" });
  const reason = page.getByRole("textbox", { name: "Reason", exact: true });
  await draft.fill("Keep this Product feedback draft.\nKeep this line too.");
  await reason.fill("Keep the unsent reason.");
  await openNote(page, 2);
  await compare(page, 4);
  await reply(page, 4, 200, suggestions());
  await inspect(page).press("Enter");
  await call(page, 5, api, overviewRequest(importVideo));
  await reply(page, 5, 200, overview(importVideo));
  await productOverview(page).getByText("Private accepted guidance").waitFor();
  await button(page, "Back to saved comment").press("Enter");
  await page.keyboard.press("Escape");
  await dialog(page).waitFor({ state: "detached" });
  assert.equal(await draft.inputValue(), "Keep this Product feedback draft.\nKeep this line too.");
  assert.equal(await reason.inputValue(), "Keep the unsent reason.");
  assert.doesNotMatch((await postActions(page)).join(" "), /write|talk|confirm/);
});
