import assert from "node:assert/strict";
import { test } from "node:test";
import type { Page } from "playwright";
import type { RecentReviewNotes, ReviewNoteDetail } from "@/lib/build/review-history-api";
import { call, denied, open, pollingStopped, reply } from "./offline-browser";

const api = "/api/build/product-memory";
const recent = { action: "recent-review-notes" };
const find = (item: Reference) => ({ action: "read-review-note", eventId: item.eventId });
const empty = { items: [], partial: false };
const snapshot = { control: null, nodes: [], edges: [], jobs: [] };
type Reference = RecentReviewNotes["items"][number];
const reference = (n: number, kind: Reference["kind"], placementKey: Reference["placementKey"] = null): Reference => ({
  eventId: "abcdef01-2345-4678-9abc-" + String(n).padStart(12, "0"),
  recordedAt: new Date(Date.UTC(2026, 11, 19, 12, 0, n)).toISOString(),
  kind, placementKey,
});
const header = reference(20, "element", "studio.library.add-source");
const emptyLibrary = reference(19, "element", "studio.library.add-source-empty");
const search = reference(18, "element", "studio.library.search");
const region = reference(17, "region");
const wholePage = reference(16, "page");
const two = { items: [header, wholePage], partial: false };
const partial = { items: [header, emptyLibrary, search, region, wholePage,
  ...Array.from({ length: 15 }, (_, index) => reference(15 - index, "page"))], partial: true };
const comment = "  Private capture 📝\r\n\t<img src=bad onerror=alert(1)>\n\n" + "W".repeat(3920) + "  ";
const goal = "\tKeep this goal.\r\n Keep the blank line.\n\n ";
const note: NonNullable<ReviewNoteDetail> = {
  eventId: header.eventId, recordedAt: header.recordedAt,
  origin: "https://estio.co", edition: "estio", environment: "production",
  selection: { kind: "element", placement: { key: "studio.library.add-source", version: 1,
    routeTemplate: "/studio/library", viewportClass: "narrow", position: { x: 0.125, y: 0.5 } } },
  comment, goal, release: { revision: "a".repeat(40), buildId: "b".repeat(128) },
};
const reported = { ...note, selectionSource: "reviewer-reported" } as const;
const selectionSource = "Reviewer-reported";
const selectionExplanation = "This selection comes from the reviewer.";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const dialog = (page: Page) => page.getByRole("dialog", { name: "Saved comments" });
const opener = (page: Page) => button(page, "Saved comments");
const refresh = (page: Page) => button(page, "Refresh comments");
const back = (page: Page) => button(page, "Back to recent comments");
const firstRow = (page: Page) => dialog(page).getByRole("button", { name: /Add source in the Library header/ });
const pageRow = (page: Page) => dialog(page).getByRole("button", { name: /^Library page/ }).first();
const requests = (page: Page) => page.evaluate(() => window.dearBuildFixture.calls.filter(item => item.url === "/api/build/product-memory").length);
const focus = (page: Page, label: string) => page.waitForFunction(text => document.activeElement?.textContent?.trim() === text, label);
async function showRecent(page: Page, index = 1) {
  await opener(page).press("Enter");
  await call(page, index, api, recent);
  await focus(page, "Refresh comments");
}

test("phone keyboard opens comments on demand after a failed Workspace load and retry", async t => {
  const { page } = await open(t, { width: 390 });
  await call(page, 0);
  assert.equal(await opener(page).count(), 0);
  await reply(page, 0, 503, {});
  await page.getByText("Couldn’t load DearBuild.").waitFor();
  assert.equal(await opener(page).count(), 0);
  await button(page, "Retry refresh").press("Enter");
  await call(page, 1);
  assert.equal(await opener(page).count(), 0);
  await reply(page, 1, 200, snapshot);
  await opener(page).waitFor();
  assert.equal(await requests(page), 0);
  await showRecent(page, 2);
  await dialog(page).getByText("Loading recent comments…").waitFor();
  await reply(page, 2, 200, empty);
  await dialog(page).getByText("You have no saved comments for Studio Library.").waitFor();
  assert.equal(await button(page,"Unfiled only").count(),0);
  await page.keyboard.press("Tab");
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Close");
  await page.keyboard.press("Shift+Tab");
  await focus(page, "Refresh comments");
  await page.keyboard.press("Escape");
  await dialog(page).waitFor({ state: "detached" });
  await focus(page, "Saved comments");
  await page.clock.fastForward(46_000);
  assert.equal(await requests(page), 1);
  await showRecent(page, await page.evaluate(() => window.dearBuildFixture.calls.length));
  assert.equal(await dialog(page).getByText("You have no saved comments for Studio Library.").count(), 0);
});

for (const [mode, detail] of [["legacy", note], ["reported", reported]] as const)
for (const width of [390, 1440]) test(`lists recent targets first and shows one ${mode} original at ${width}px`, async t => {
  const { page } = await open(t, { width });
  await call(page, 0);
  await reply(page, 0, 200, snapshot);
  await showRecent(page);
  await reply(page, 1, 200, partial);
  await dialog(page).getByText("Showing the 20 most recent comments. Older comments exist.").waitFor();
  const list = dialog(page).getByRole("list");
  assert.equal(await list.getByRole("listitem").count(), 20);
  assert.equal(await dialog(page).getByText(selectionSource, { exact: true }).count(), 0);
  assert.match((await list.getByRole("listitem").allTextContents()).slice(0, 5).join("\n"),
    /^Add source in the Library header.*\nAdd first source in the empty Library.*\nSubmit Library search.*\nArea of the Library page.*\nLibrary page/);
  assert.deepEqual(await list.locator("time").evaluateAll(times => times.map(time => time.getAttribute("datetime"))),
    partial.items.map(item => item.recordedAt));
  assert.equal(await requests(page), 1);
  await firstRow(page).press("Space");
  await call(page, 2, api, find(header));
  await focus(page, "Back to recent comments");
  await reply(page, 2, 200, detail);
  const original = dialog(page).getByRole("heading", { name: "Original comment" });
  await original.waitFor();
  assert.equal(await original.locator("..").locator("p").textContent(), comment);
  assert.equal(await dialog(page).getByRole("heading", { name: "Original goal" }).locator("..").locator("p").textContent(), goal);
  assert.equal(await dialog(page).locator("img, script").count(), 0);
  await dialog(page).getByRole("heading", { name: "At the time of the comment" }).waitFor();
  const target = dialog(page).locator("dt").filter({ hasText: "Studio Library target" }).locator("..").locator("dd");
  assert.match(await target.innerText(), /^Add source in the Library header · Narrow view/);
  const label = target.getByText(selectionSource, { exact: true });
  const explanation = target.getByText(selectionExplanation, { exact: true });
  if (mode === "reported") {
    await label.waitFor({ state: "visible" });
    await explanation.waitFor({ state: "visible" });
  } else {
    assert.equal(await label.count(), 0);
    assert.equal(await explanation.count(), 0);
  }
  const revision = dialog(page).locator("dt").filter({ hasText: "Release revision" }).locator("..").locator("dd");
  assert.equal(await revision.textContent(), note.release.revision);
  await dialog(page).getByText(note.release.buildId, { exact: true }).waitFor({ state: "attached" });
  assert.deepEqual(await dialog(page).evaluate(element => ({
    dialogFits: element.scrollWidth <= element.clientWidth,
    pageFits: document.documentElement.scrollWidth <= innerWidth,
  })), { dialogFits: true, pageFits: true });
  await dialog(page).getByText("Check Product for current behavior and work status.").scrollIntoViewIfNeeded();
  assert.equal(await page.evaluate(() => location.pathname + location.search + location.hash), "/dearbuild");
  assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length]), [0, 0]);
  await back(page).press("Enter");
  await firstRow(page).evaluate(element => { if (element !== document.activeElement) throw new Error("Focus did not return to the selected comment."); });
  assert.equal(await original.count(), 0);
  assert.equal(await dialog(page).getByText(selectionSource, { exact: true }).count(), 0);
  assert.equal(await requests(page), 2);
});

test("failed, malformed and missing reads have distinct results and explicit retry", async t => {
  const { page } = await open(t);
  await call(page, 0);
  await reply(page, 0, 200, snapshot);
  await showRecent(page);
  await page.evaluate(() => window.dearBuildFixture.disconnect(1));
  await dialog(page).getByRole("alert").waitFor();
  assert.doesNotMatch(await dialog(page).innerText(), /no saved comments/);
  await refresh(page).press("Enter");
  await call(page, 2, api, recent);
  await reply(page, 2, 200, { ...empty, partial: true });
  await dialog(page).getByRole("alert").waitFor();
  await refresh(page).press("Enter");
  await call(page, 3, api, recent);
  await reply(page, 3, 201, two);
  await dialog(page).getByRole("alert").waitFor();
  await refresh(page).press("Enter");
  await call(page, 4, api, recent);
  await reply(page, 4, 200, two);
  await firstRow(page).press("Enter");
  await call(page, 5, api, find(header));
  assert.ok(note.selection.kind === "element");
  const malformed = [
    { ...reported, eventId: wholePage.eventId },
    { ...reported, recordedAt: wholePage.recordedAt },
    { ...reported, selection: { kind: "page", routeTemplate: "/studio/library", viewportClass: "wide" } },
    { ...reported, selection: { ...note.selection, placement: { ...note.selection.placement, key: search.placementKey } } },
    { ...reported, selectionSource: "verified" },
    { ...reported, selectionSource: null },
    { ...reported, selection: { ...note.selection, viewportClass: "unsupported" } },
    { ...reported, unexpected: true },
  ];
  let next = 5;
  for (const invalid of malformed) {
    await reply(page, next++, 200, invalid);
    await dialog(page).getByText("Couldn’t load this comment.").waitFor();
    assert.doesNotMatch(await dialog(page).innerText(), /Private capture|Reviewer-reported/);
    await button(page, "Retry comment").press("Enter");
    await call(page, next, api, find(header));
  }
  await reply(page, next++, 200, null);
  await dialog(page).getByText("This saved comment is unavailable.").waitFor();
  await back(page).press("Enter");
  await pageRow(page).press("Enter");
  await call(page, next, api, find(wholePage));
  await reply(page, next, 400, { error: "Invalid product memory request" });
  await dialog(page).getByText("DearBuild couldn’t request this comment.").waitFor();
  assert.equal(await button(page, "Retry comment").count(), 0);
  assert.equal(await requests(page), next);
});

test("refresh, Back and close discard obsolete successes without delaying a new selection", async t => {
  const { page } = await open(t);
  await call(page, 0);
  await reply(page, 0, 200, snapshot);
  await showRecent(page);
  await refresh(page).press("Enter");
  await call(page, 2, api, recent);
  await reply(page, 2, 200, two);
  await firstRow(page).press("Enter");
  await call(page, 3, api, find(header));
  await back(page).press("Enter");
  await pageRow(page).press("Enter");
  await call(page, 4, api, find(wholePage));
  await reply(page, 4, 200, null);
  await reply(page, 1, 200, empty);
  await reply(page, 3, 200, reported);
  await dialog(page).getByText("This saved comment is unavailable.").waitFor();
  assert.equal(await dialog(page).getByText(selectionSource, { exact: true }).count(), 0);
  await back(page).press("Enter");
  await firstRow(page).press("Enter");
  await call(page, 5, api, find(header));
  await page.keyboard.press("Escape");
  await dialog(page).waitFor({ state: "detached" });
  await showRecent(page, 6);
  await reply(page, 5, 200, reported);
  await reply(page, 6, 200, empty);
  await dialog(page).getByText("You have no saved comments for Studio Library.").waitFor();
  assert.doesNotMatch(await page.locator("body").textContent() ?? "", /Private capture|Reviewer-reported/);
});

test("a late disabled reply closes history, returns focus and stops history requests", async t => {
  const { page } = await open(t);
  await call(page, 0);
  await reply(page, 0, 200, snapshot);
  await showRecent(page);
  await refresh(page).press("Enter");
  await call(page, 2, api, recent);
  await reply(page, 2, 200, two);
  await firstRow(page).press("Enter");
  await call(page, 3, api, find(header));
  await reply(page, 3, 200, note);
  await dialog(page).getByRole("heading", { name: "Original comment" }).waitFor();
  await reply(page, 1, 404, { error: "Product memory disabled" });
  await dialog(page).waitFor({ state: "detached" });
  await focus(page, "Saved comments");
  await page.getByText("Saved comments are unavailable.").waitFor();
  await page.keyboard.press("Enter");
  await page.clock.fastForward(46_000);
  assert.equal(await requests(page), 3);
  assert.doesNotMatch(await page.locator("body").textContent() ?? "", /Private capture/);
  assert.equal(await page.getByRole("navigation", { name: "DearBuild" }).getByRole("link").count(), 3);
  await button(page, "Settings").waitFor();
});

for (const status of [401, 403]) test(`late HTTP ${status} clears history and denies the workspace`, async t => {
  const { page } = await open(t);
  await call(page, 0);
  await reply(page, 0, 200, snapshot);
  await showRecent(page);
  await refresh(page).press("Enter");
  await call(page, 2, api, recent);
  await reply(page, 2, 200, two);
  await firstRow(page).press("Enter");
  await call(page, 3, api, find(header));
  await reply(page, 3, 200, reported);
  await dialog(page).getByText(selectionSource, { exact: true }).waitFor();
  await back(page).press("Enter");
  await pageRow(page).press("Enter");
  await call(page, 4, api, find(wholePage));
  await reply(page, 1, status, "Raw denial", true);
  await denied(page);
  await reply(page, 4, 200, { ...reported, eventId: wholePage.eventId });
  await pollingStopped(page, 5);
  assert.equal(await opener(page).count(), 0);
  assert.equal(await page.getByText(selectionSource, { exact: true }).count(), 0);
});

test("an invalid or obsolete older page cannot replace refreshed comments", async t => {
  const { page } = await open(t, { width: 390 });
  await call(page, 0);
  await reply(page, 0, 200, snapshot);
  await showRecent(page);
  await reply(page, 1, 200, partial);
  const { recordedAt, eventId } = partial.items.at(-1)!;
  const boundary = { recordedAt, eventId };
  const request = { action: "page-review-notes", direction: "older", boundary };
  const response = { direction: "older", boundary, page: { items: [reference(0, "region")], partial: false } };
  const older = button(page, "Older comments");
  let index = 2;
  for (const [status, output] of [
    [200, null],
    [200, { ...response, direction: "newer" }],
    [200, { ...response, boundary: { ...boundary, eventId: header.eventId } }],
    [200, { ...response, page: two }],
    [400, { error: "Invalid product memory request" }],
  ] as const) {
    await older.press("Enter");
    await call(page, index, api, request);
    await reply(page, index++, status, output);
    await dialog(page).getByRole("alert").waitFor();
    assert.equal(await dialog(page).getByRole("listitem").count(), 0);
    await refresh(page).press("Enter");
    await call(page, index, api, recent);
    await reply(page, index++, 200, partial);
  }
  await older.press("Enter");
  await call(page, index, api, request);
  await refresh(page).press("Enter");
  await call(page, index + 1, api, recent);
  await reply(page, index + 1, 200, two);
  await firstRow(page).waitFor();
  await reply(page, index, 200, response);
  await page.clock.runFor(250);
  assert.equal(await dialog(page).getByRole("listitem").count(), 2);
  assert.equal(await button(page, "Newer comments").count(), 0);
  assert.equal(await older.count(), 0);
});
