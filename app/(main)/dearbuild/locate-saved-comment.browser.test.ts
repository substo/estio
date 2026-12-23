import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Locator, Page } from "playwright";
import type { ReviewNoteDetail } from "@/lib/build/review-history-api";
import { associationReviewFor } from "@/lib/build/review-note-association-api";
import { call, denied, open, reply } from "./offline-browser";

type Original = NonNullable<ReviewNoteDetail>;
const memory = "/api/build/product-memory";
const main: Original = {
  eventId: "abcdef01-2345-4678-9abc-000000000003",
  recordedAt: "2026-12-20T13:00:00.123Z",
  origin: "https://estio.co", edition: "estio", environment: "production",
  selection: { kind: "element", placement: { key: "studio.library.add-source", version: 1,
    routeTemplate: "/studio/library", viewportClass: "narrow", position: { x: 0.125, y: 0.5 } } },
  comment: "  Private original 📝\nKeep this wording.  ",
  goal: " Private original goal.\n ",
  release: { revision: "a".repeat(40), buildId: "historical-build" },
};
const documentSelection = { routeTemplate: "/studio/library", viewportClass: "narrow" } as const;
const pageNote: Original = { ...main, eventId: main.eventId.slice(0, -1) + "2", comment: "Private page comment",
  selection: { ...documentSelection, kind: "page" } };
const region: Original = { ...main, eventId: main.eventId.slice(0, -1) + "1", comment: "Private region comment",
  selection: { ...documentSelection, kind: "region", frame: "library-root-v1",
    bounds: { left: 10, top: 20, right: 200, bottom: 500 } } };
const originals = [main, pageNote, region];
const items = originals.map(({ eventId, recordedAt, selection }) => ({
  eventId, recordedAt, kind: selection.kind, placementKey: selection.kind === "element" ? selection.placement.key : null,
}));
const labels = ["Add source in the Library header", "Library page", "Area of the Library page"];
const saved = { items, partial: false };
const read = (original: Original) => ({ action: "read-review-note", eventId: original.eventId });
const recent = { action: "recent-review-notes" };
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const focused = (locator: Locator) => locator.evaluate(element => element === document.activeElement);
const ready = (page: Page) => page.locator("button:enabled").filter({ hasText: /^Locate in Library$/ }).waitFor();
const prepared = (page: Page, index: number) => page.waitForFunction(i => window.locateFixture?.state().length > i, index);
const state = (page: Page) => page.evaluate(() => window.locateFixture.state());
const count = (page: Page) => page.evaluate(() => window.dearBuildFixture.calls.length);
const status = (page: Page, name: RegExp) => page.getByRole("region", { name: "Locate saved comment" }).getByText(name);

async function start(t: TestContext, { width = 1440, locate = true } = {}) {
  const { page, documents } = await open(t, { width, locate });
  const dialog = page.getByRole("dialog", { name: "Saved comments" });
  const row = (index: number) => dialog.getByRole("button", { name: new RegExp("^" + labels[index]) });
  const locateButton = button(page, "Locate in Library");
  const originalHeading = dialog.getByRole("heading", { name: "Original comment" });
  const press = (name: string) => button(page, name).press("Enter");
  async function recentList(index: number, label = "Saved comments") {
    await press(label);
    await call(page, index, memory, recent);
    await reply(page, index, 200, saved);
    await row(0).waitFor();
  }
  async function select(index: number, which = 0, value: unknown = originals[which]) {
    const original = originals[which];
    await row(which).press("Enter");
    await call(page, index, memory, read(original));
    await reply(page, index, 200, value);
    if (value === original) await originalHeading.waitFor();
  }
  return { page, documents, dialog, row, locateButton, originalHeading, press, recentList, select };
}

for (const width of [1440, 390]) test(`one trusted click per prepared attempt at ${width} × 844`, async t => {
  const { page, documents, dialog, locateButton, originalHeading, recentList, select } = await start(t, { width });
  await recentList(0);
  assert.equal(await locateButton.count(), 0);
  await select(1);
  await prepared(page, 0);
  assert.equal(await locateButton.isDisabled(), true);
  assert.equal(await focused(button(page, "Back to recent comments")), true);
  await locateButton.dispatchEvent("click");
  assert.equal(await count(page), 2);
  assert.equal(await originalHeading.locator("..").locator("p").textContent(), main.comment);
  assert.equal(await dialog.getByRole("heading", { name: "Original goal" }).locator("..").locator("p").textContent(), main.goal);
  assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth), true);

  for (const [index, gesture] of (["Enter", "Space", "pointer"] as const).entries()) {
    if (index) {
      await page.keyboard.press("Tab");
      assert.equal(await focused(button(page, "Prepare a new attempt")), true);
      await page.keyboard.press("Enter");
      await prepared(page, index);
      assert.equal(await locateButton.isDisabled(), true);
    }
    await page.evaluate(i => window.locateFixture.resolve(i, "ready"), index);
    await ready(page);
    if (gesture === "pointer") await locateButton.click();
    else {
      await locateButton.focus();
      await page.keyboard.press(gesture);
    }
    await call(page, index + 2, memory, read(main));
    await status(page, /Connecting to Studio Library/).waitFor();
    assert.equal(await locateButton.isDisabled(), true);
    assert.equal(await focused(status(page, /Connecting to Studio Library/).locator("..")), true);
    await page.keyboard.press("Enter");
    assert.equal(await count(page), index + 3);
    await reply(page, index + 2, 200, main);
    await status(page, /Sent the saved selection.*Check that tab for the result/).waitFor();
  }
  assert.deepEqual(await page.evaluate(() => window.locateFixture.launches), [0, 0, 1]
    .map(detail => ({ trusted: true, active: true, enabled: true, dispatching: true, detail })));
  await page.evaluate(() => window.locateFixture.end(2));
  await status(page, /attempt ended after sending/).waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await page.waitForFunction(() => document.activeElement?.textContent === "Saved comments");
  assert.equal(await count(page), 5);
  assert.equal(documents(), 1);
  assert.doesNotMatch(await page.locator("body").innerText(), /Private original/);
  assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length]), [0, 0]);
});

test("switching, dismissal, refresh and a fresh read of the same original discard old preparations", async t => {
  const { page, dialog, row, locateButton, press, recentList, select } = await start(t, { width: 390 });
  await recentList(0);
  await select(1);
  await prepared(page, 0);
  await press("Back to recent comments");
  assert.equal(await focused(row(0)), true);
  assert.deepEqual(await state(page), [{ aborted: true, selected: false }]);
  await select(2, 1);
  await prepared(page, 1);
  await page.evaluate(() => window.locateFixture.resolve(0, "ready"));
  await status(page, /whole Library page/).waitFor();
  assert.equal(await locateButton.isDisabled(), true);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await recentList(3);
  await recentList(4, "Refresh comments");
  await select(5);
  await prepared(page, 2);
  await page.evaluate(() => window.locateFixture.resolve(1, "ready"));
  assert.equal(await locateButton.isDisabled(), true);
  assert.deepEqual(await state(page), [
    { aborted: true, selected: false }, { aborted: true, selected: false }, { aborted: false, selected: true },
  ]);
  await page.evaluate(() => window.locateFixture.resolve(2, "ready"));
  await ready(page);
  await press("Back to recent comments");
  await select(6, 2);
  await prepared(page, 3);
  await status(page, /past area.*current position is unknown/).waitFor();
  assert.deepEqual((await state(page))[2], { aborted: true, selected: false });
  assert.equal(await count(page), 7);
});

test("unavailable, expired, failed and detached attempts need explicit owner action", async t => {
  const { page, dialog, locateButton, press, recentList, select } = await start(t);
  await recentList(0);
  await select(1);
  for (const [index, result] of (["unavailable", "expired", "error", "ready"] as const).entries()) {
    await prepared(page, index);
    await page.evaluate(({ index, result }) => window.locateFixture.resolve(index, result), { index, result });
    if (result === "ready") break;
    await status(page, result === "error" ? /couldn’t prepare Locate/ : /unavailable/).waitFor();
    assert.equal(await locateButton.isDisabled(), true);
    await press("Prepare a new attempt");
  }
  await ready(page);
  await locateButton.focus();
  await page.evaluate(() => window.locateFixture.end(3));
  await status(page, /unavailable/).waitFor();
  assert.equal(await focused(status(page, /unavailable/).locator("..")), true);
  await press("Prepare a new attempt");
  await prepared(page, 4);
  await page.evaluate(() => window.locateFixture.resolve(4, "ready"));
  await ready(page);
  await locateButton.press("Enter");
  await call(page, 2, memory, read(main));
  await reply(page, 2, 503, { error: "Private request failure" });
  await status(page, /couldn’t confirm the transfer/).waitFor();
  assert.doesNotMatch(await dialog.innerText(), /Private request failure|Private preparation failure/);
  await press("Prepare a new attempt");
  await prepared(page, 5);
  await page.evaluate(() => window.locateFixture.resolve(5, "ready"));
  await ready(page);
  await locateButton.press("Enter");
  await call(page, 3, memory, read(main));
  await reply(page, 3, 200, main);
  await status(page, /Sent the saved selection/).waitFor();
  await page.evaluate(() => {
    window.locateFixture.reattach(5);
    window.locateFixture.end(5);
  });
  await status(page, /needs reattachment/).waitFor();
  assert.equal(await button(page, "Prepare a new attempt").count(), 0);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await recentList(4);
  await select(5);
  await status(page, /needs reattachment/).waitFor();
  assert.equal(await locateButton.isDisabled(), true);
  assert.equal((await state(page)).length, 6);
  assert.equal(await count(page), 6);
});

test("owner document loss cancels preparation and leaves the filing draft and its focus in place", async t => {
  const { page, dialog, locateButton, press, recentList, select } = await start(t);
  await recentList(0);
  await select(1);
  await prepared(page, 0);
  await press("Review filing");
  const association = "/api/build/review-note-association";
  await call(page, 2, association, { action: "review", compare: true, eventId: main.eventId });
  const feature = { id: "feature-abcdef01-2345-4678-9abc-000000000001", revision: 1 };
  const filingReview = associationReviewFor(main.eventId).parse({ status: "review", eventId: main.eventId, current: null,
    choices: { status: "suggestion", eventId: main.eventId, partial: false, reason: "linked-name", candidates: [
      { ...feature, name: "Import video", purpose: "Save a source.", app: "estio", match: "name", placement: "consistent", link: "verified" },
    ] },
    options: [{ action: "file", target: feature, changeId: pageNote.eventId, expectedRevision: 0, reviewRef: "a".repeat(180) },
      { action: "unfile", target: null, changeId: region.eventId, expectedRevision: 0, reviewRef: "b".repeat(180) }],
  });
  await reply(page, 2, 200, filingReview);
  const draft = dialog.getByRole("textbox", { name: "Why (optional)" });
  await draft.fill("Keep my unsent filing draft.");
  await page.evaluate(() => {
    window.locateFixture.loseHost();
    window.locateFixture.resolve(0, "ready");
  });
  await status(page, /unavailable/).waitFor();
  assert.deepEqual(await state(page), [{ aborted: true, selected: false }]);
  assert.equal(await locateButton.isDisabled(), true);
  assert.equal(await draft.inputValue(), "Keep my unsent filing draft.");
  assert.equal(await focused(draft), true);
  assert.equal(await count(page), 3);
});

test("a late launch denial clears the Workspace after switching originals", async t => {
  const { page, locateButton, press, recentList, select } = await start(t);
  await recentList(0);
  await select(1);
  await prepared(page, 0);
  await page.evaluate(() => window.locateFixture.resolve(0, "ready"));
  await ready(page);
  await locateButton.press("Space");
  await call(page, 2, memory, read(main));
  await press("Back to recent comments");
  await select(3, 1);
  await prepared(page, 1);
  await reply(page, 2, 403, "Private denial", true);
  await denied(page);
  await page.evaluate(() => window.locateFixture.resolve(1, "ready"));
  assert.deepEqual(await state(page), [{ aborted: true, selected: false }, { aborted: true, selected: false }]);
  assert.equal(await count(page), 4);
});

test("only a validated original can prepare and the production caller has no Locate capability", async t => {
  const injected = await start(t);
  await injected.recentList(0);
  await injected.select(1, 0, pageNote);
  await injected.dialog.getByText("Couldn’t load this comment.").waitFor();
  assert.equal(await injected.locateButton.count(), 0);
  await injected.press("Retry comment");
  await call(injected.page, 2, memory, read(main));
  await reply(injected.page, 2, 200, null);
  await injected.dialog.getByText("This saved comment is unavailable.").waitFor();
  assert.deepEqual(await state(injected.page), []);

  const production = await start(t, { locate: false });
  await call(production.page, 0);
  await reply(production.page, 0, 200, { control: null, nodes: [], edges: [], jobs: [] });
  await production.recentList(1);
  await production.select(2);
  assert.equal(await production.locateButton.count(), 0);
  assert.equal(await count(production.page), 3);
});
