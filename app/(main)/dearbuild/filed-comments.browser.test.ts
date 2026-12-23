import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Locator, Page } from "playwright";
import type { FeatureCommentPage } from "@/lib/build/feature-comments-api";
import type { OwnerMemoryRequest } from "@/lib/build/product-memory-api";
import type { LibraryAssociationReview } from "@/lib/build/review-note-association-api";
import type { RoutingStatus } from "@/lib/build/routing-owner-status-api";
import type { WorkspaceNode } from "@/lib/build/workspace-view";
import { call, denied, open, pollingStopped, reply } from "./offline-browser";

const feature = { id: "feature-import-video", revision: 3, spec: {
  kind: "feature", app: "both", name: "Import video", primaryArea: "Studio", naming: "owner", product: "studio",
  purpose: "Keep one source and keep its notes.",
} } satisfies WorkspaceNode;
const crm = { ...feature, id: "feature-crm", spec: { ...feature.spec, name: "CRM import", primaryArea: "CRM" } } satisfies WorkspaceNode;
const estimate = { ...feature, id: "feature-unconfirmed", spec: { ...feature.spec, name: "Possible import", primaryArea: undefined } } satisfies WorkspaceNode;
const own = { ...feature, id: "feature-estio", spec: { ...feature.spec, name: "Estio import", app: "estio" } } satisfies WorkspaceNode;
const snapshot = (node: WorkspaceNode = feature) => ({ nodes: [node, crm, estimate, own], edges: [], jobs: [], control: null });
const target = { id: feature.id, revision: feature.revision, app: "estio" } as const;
const eventId = "abcdef01-2345-4678-9abc-000000000001";
const recordedAt = "2026-12-19T13:00:00.123Z";
const idea = { eventId, recordedAt, classificationRevision: 4, disposition: "idea", featureRevision: 2, relation: "historical" } as const;
const request = { ...idea, eventId: "abcdef01-2345-4678-9abc-000000000002", disposition: "request",
  featureRevision: 3, relation: "review" } as const;
const pageResult = (items: FeatureCommentPage["items"], after: string | null = null, next: string | null = null,
  incomplete = false): FeatureCommentPage => ({ target, status: items.length ? "filed" : "unknown", items, after, next, incomplete });
const index = pageResult([request, idea], null, null, true);
const empty = pageResult([]);
const memory = { subjectId: feature.id, nodeRevision: feature.revision, kind: "feature", app: "estio" } as const;
const history = { action: "read", target: memory, afterPosition: 0 } as const;
const exact = "  <strong>Original Library note</strong>\n\n  " + "W".repeat(220) + " 📝  ";
const goal = "\n Keep human notes.\n ";
const note = { eventId, recordedAt, comment: exact, goal,
  selection: { kind: "page", routeTemplate: "/studio/library", viewportClass: "narrow" },
  origin: "https://estio.co", edition: "estio", environment: "production",
  release: { revision: "a".repeat(40), buildId: "private-fixture" },
} as const;
const reported = { ...note, selectionSource: "reviewer-reported" } as const;
const reportedRegion = { ...reported, selection: {
  ...note.selection, kind: "region", frame: "library-root-v1",
  bounds: { left: 0, top: 125, right: 750, bottom: 1000 },
} } as const;
const selectionSource = "Reviewer-reported";
const selectionExplanation = "This selection comes from the reviewer.";
const routing = { eventId, current: { revision: 4, disposition: "idea", target: {
  id: feature.id, revision: 2, comparison: "stale",
} }, delivery: { state: "confirmed", sequence: 2, classificationRevision: 1, relation: "superseded" } } satisfies RoutingStatus;

const button = (where: Page | Locator, name: string | RegExp) => where.getByRole("button", { name, exact: true });
const row = (page: Page, id = feature.id) => page.locator(`[id="item-${id}"]`);
const trigger = (page: Page, id = feature.id) => button(row(page, id), "Filed comments");
const dialog = (page: Page) => page.getByRole("dialog", { name: "Filed comments", exact: true });
const count = (page: Page) => page.evaluate(() => window.dearBuildFixture.calls.length);

async function start(t: TestContext, width: number) {
  const { page } = await open(t, { width });
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  await call(page, 0);
  await reply(page, 0, 200, snapshot());
  await page.getByRole("heading", { name: "Product", exact: true }).waitFor();
  let next = 1;
  async function request(url: string, input: unknown) {
    const current = next++;
    await call(page, current, url, input);
    return {
      reply: (value: unknown, status = 200) => reply(page, current, status, value),
      disconnect: () => page.evaluate(i => window.dearBuildFixture.disconnect(i), current),
    };
  }
  async function product(node: WorkspaceNode) {
    const current = next++;
    await call(page, current);
    await reply(page, current, 200, snapshot(node));
  }
  const expect = (input: OwnerMemoryRequest) => request("/api/build/product-memory", input);
  const filing = (input: unknown) => request("/api/build/review-note-association", input);
  return { page, expect, filing, product };
}
const indexRequest = (value: FeatureCommentPage = index) =>
  ({ action: "feature-comments", target: value.target, after: value.after }) as const;
const detailRequest = { action: "read-review-note", eventId } as const;
const routingRequest = { action: "read-review-note-routing", eventId } as const;
const expand = (page: Page, id = feature.id) => row(page, id).locator("button[aria-controls^=detail-]").press("Enter");
const edition = (page: Page, app: string) => page.getByRole("combobox", { name: "App", exact: true }).selectOption(app);

async function focused(locator: Locator) {
  await locator.waitFor();
  await locator.page().clock.runFor(50);
  assert.equal(await locator.evaluate(el => el === document.activeElement), true);
}

for (const mode of ["legacy", "reported"] as const)
for (const width of [1440, 390]) {
  test(`Filed comments provides keyboard access to a ${mode} original and incomplete results at ${width}px`, async t => {
    const detail = mode === "legacy" ? note : width === 390 ? reportedRegion : reported;
    const { page, expect } = await start(t, width);
    assert.equal(await trigger(page).count(), 0);
    await expand(page);
    await expand(page, own.id);
    assert.equal(await trigger(page).count(), 0);
    assert.equal(await trigger(page, own.id).count(), 1);
    await edition(page, "substo");
    assert.equal(await trigger(page).count(), 0);
    await edition(page, "estio");
    await page.getByRole("group", { name: "Status" }).getByRole("button", { name: /^Done/ }).press("Enter");
    await expand(page, crm.id);
    await expand(page, estimate.id);
    assert.equal(await trigger(page, crm.id).count(), 0);
    assert.equal(await trigger(page, estimate.id).count(), 0);
    assert.equal(await count(page), 1);

    // Keep an unsent feedback form and an unsaved name edit mounted.
    await button(row(page), "Decisions and feedback").press("Enter");
    await (await expect(history)).reply({ target: memory, items: [], related: [], nextPosition: null });
    const text = page.getByRole("textbox", { name: "Your exact words" });
    await text.fill("  Unsent Product feedback.\n ");
    await button(row(page), "Edit name and aliases").press("Enter");
    const name = page.getByRole("textbox", { name: "Name", exact: true });
    await name.fill("Unsent Product name");

    await trigger(page).press("Enter");
    const getIndex = await expect(indexRequest());
    const refresh = button(dialog(page), "Refresh filed comments");
    await focused(refresh);
    await getIndex.reply(index);
    const first = button(dialog(page), /^Comment 1/);
    const second = button(dialog(page), /^Comment 2/);
    await second.waitFor();
    assert.equal(await count(page), 3);
    await dialog(page).getByText(/Some filings on this page could not be verified/).waitFor();
    assert.equal(await second.locator("time").getAttribute("datetime"), recordedAt);
    await first.getByText("Review required", { exact: false }).waitFor();
    await second.getByText(/Saved feature revision 2/).waitFor();
    await second.getByText(/Historical revision · Review required/).waitFor();
    assert.doesNotMatch(await dialog(page).textContent() ?? "", /abcdef01|feature-import-video|fixture|Original Library note|Reviewer-reported/);

    await page.keyboard.press("Shift+Tab");
    await focused(button(dialog(page), "Close"));
    await page.keyboard.press("Shift+Tab");
    await focused(second);
    await page.keyboard.press("Enter");
    await focused(button(dialog(page), "Back to filed comments"));
    await (await expect(indexRequest())).reply(index);
    await (await expect(detailRequest)).reply(detail);
    const routingReply = await expect(routingRequest);
    assert.equal(await dialog(page).getByRole("heading", { name: "Original comment" }).count(), 0);
    assert.equal(await dialog(page).getByText(selectionSource, { exact: true }).count(), 0);
    await routingReply.reply(routing);

    const original = dialog(page).getByRole("heading", { name: "Original comment" }).locator("..").locator("p");
    await original.waitFor();
    assert.equal(await original.textContent(), exact);
    assert.equal(await original.evaluate(el => getComputedStyle(el).whiteSpace), "pre-wrap");
    assert.equal(await dialog(page).getByRole("heading", { name: "Original goal" }).locator("..").locator("p").textContent(), goal);
    const target = dialog(page).locator("dt").filter({ hasText: "Studio Library target" }).locator("..").locator("dd");
    if (mode === "reported") {
      const targetName = detail.selection.kind === "region" ? "Area of the Library page" : "Library page";
      assert.match(await target.innerText(), new RegExp(`^${targetName} · Narrow view`));
      await target.getByText(selectionSource, { exact: true }).waitFor({ state: "visible" });
      await target.getByText(selectionExplanation, { exact: true }).waitFor({ state: "visible" });
    } else {
      assert.equal(await target.count(), 0);
      assert.equal(await dialog(page).getByText(selectionSource, { exact: true }).count(), 0);
      assert.equal(await dialog(page).getByText(selectionExplanation, { exact: true }).count(), 0);
    }
    assert.equal(await dialog(page).locator("strong, input, [aria-selected], [aria-checked]").count(), 0);
    assert.doesNotMatch(await dialog(page).textContent() ?? "", /abcdef01|feature-import-video|private-fixture/);
    await dialog(page).getByText("Historical revision · Review required", { exact: true }).waitFor();
    const evidence = dialog(page).getByText("Delivery evidence", { exact: true });
    await evidence.press("Enter");
    await dialog(page).getByText(/applies only to earlier classification 1.*Delivery was confirmed/).waitFor();
    assert.doesNotMatch(await evidence.locator("..").textContent() ?? "", /Reviewer-reported/);
    assert.equal(await dialog(page).evaluate(el => el.scrollWidth <= el.clientWidth), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

    await button(dialog(page), "Back to filed comments").press("Enter");
    await focused(second);
    assert.equal(await dialog(page).getByText(selectionSource, { exact: true }).count(), 0);
    await page.keyboard.press("Escape");
    await dialog(page).waitFor({ state: "detached" });
    await focused(trigger(page));
    assert.equal(await text.inputValue(), "  Unsent Product feedback.\n ");
    assert.equal(await name.inputValue(), "Unsent Product name");
    assert.deepEqual(await page.evaluate(() => [location.search, location.hash, localStorage.length, sessionStorage.length]), ["", "", 0, 0]);

    await trigger(page).press("Enter");
    await (await expect(indexRequest())).reply(empty);
    await dialog(page).getByText("No filed comments could be verified. Other comments may exist.").waitFor();
    assert.equal(await dialog(page).getByRole("listitem").count(), 0);
    await refresh.press("Enter");
    await (await expect(indexRequest())).reply({ ...empty, incomplete: true });
    await dialog(page).getByText(/Some filings on this page could not be verified/).waitFor();
    await button(dialog(page), "Close").click();
    await focused(trigger(page));
    assert.equal(await name.inputValue(), "Unsent Product name");
    assert.equal(await count(page), 8);
  });
}

const tied = Array.from({ length: 45 }, (_, i) => ({
  ...idea, eventId: "abcdef01-2345-4678-9abc-" + String(45 - i).padStart(12, "0"),
}));
const cursor = (prefix: string) => prefix.repeat(117) + "A";
const secondBoundary = cursor("B");
const thirdBoundary = cursor("C");
const freshThirdBoundary = cursor("D");
const firstPage = pageResult(tied.slice(0, 20), null, secondBoundary);
const secondPage = pageResult(tied.slice(20, 40), secondBoundary, thirdBoundary);
const thirdPage = pageResult(tied.slice(40), thirdBoundary);

for (const width of [1440, 390]) {
  test(`reaches page 3 of tied comments and returns by keyboard at ${width}px`, async t => {
    const { page, expect } = await start(t, width);
    await edition(page, "estio");
    await expand(page);
    const filed = dialog(page);
    const refresh = button(filed, "Refresh filed comments");
    const newer = button(filed, "Newer comments");
    const older = button(filed, "Older comments");
    const rows = filed.getByRole("listitem");
    const pageLabel = (position: number) => filed.getByText("Page " + position, { exact: true });

    await trigger(page).press("Enter");
    const pending = await expect(indexRequest(firstPage));
    await focused(refresh);
    assert.equal(await older.isDisabled(), true);
    assert.equal(await newer.isDisabled(), true);
    await pending.reply(firstPage);
    await pageLabel(1).waitFor();
    assert.equal(await rows.count(), 20);
    assert.equal(await newer.isDisabled(), true);
    await newer.press("Enter");
    assert.equal(await count(page), 2);

    await page.keyboard.press("Tab");
    await focused(older);
    await page.keyboard.press("Enter");
    const second = await expect(indexRequest(secondPage));
    await filed.getByText("Loading filed comments…").waitFor();
    assert.equal(await older.isDisabled(), true);
    assert.equal(await newer.isDisabled(), true);
    await older.press("Enter");
    assert.equal(await count(page), 3);
    await second.reply(secondPage);
    await pageLabel(2).waitFor();
    await focused(older);
    assert.equal(await rows.count(), 20);
    await older.press("Enter");
    await (await expect(indexRequest(thirdPage))).reply(thirdPage);
    await pageLabel(3).waitFor();
    assert.equal(await rows.count(), 5);
    assert.equal(await older.isDisabled(), true);
    assert.equal(await newer.isEnabled(), true);
    assert.equal(await filed.getByText(/Some filings on this page could not be verified/).count(), 0);

    const selected = button(filed, /^Comment 5 ·/);
    await selected.press("Enter");
    await (await expect(indexRequest(thirdPage))).reply(thirdPage);
    await (await expect(detailRequest)).reply(note);
    await (await expect(routingRequest)).reply(routing);
    await filed.getByText(exact.trim()).waitFor();
    const back = button(filed, "Back to filed comments");
    await focused(back);
    await back.press("Enter");
    await focused(selected);

    await newer.press("Enter");
    const refreshedSecond = { ...secondPage, next: freshThirdBoundary };
    await (await expect(indexRequest(secondPage))).reply(refreshedSecond);
    await pageLabel(2).waitFor();
    await focused(newer);
    await older.press("Enter");
    const refreshedThird = { ...thirdPage, after: freshThirdBoundary };
    await (await expect(indexRequest(refreshedThird))).reply(refreshedThird);
    await pageLabel(3).waitFor();
    await newer.press("Enter");
    await (await expect(indexRequest(secondPage))).reply(refreshedSecond);
    await pageLabel(2).waitFor();
    await newer.press("Enter");
    await (await expect(indexRequest(firstPage))).reply(firstPage);
    await pageLabel(1).waitFor();
    assert.equal(await newer.isDisabled(), true);
    assert.equal(await filed.evaluate(el => el.scrollWidth <= el.clientWidth), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(await page.evaluate(() => [location.search, location.hash, localStorage.length, sessionStorage.length]), ["", "", 0, 0]);
    assert.equal(await filed.locator(`[href*="${secondBoundary}"]`).count(), 0);
    assert.doesNotMatch(await filed.textContent() ?? "", new RegExp(`${secondBoundary}|${thirdBoundary}|${freshThirdBoundary}`));
    await closeDialog(page, filed, trigger(page));
    await trigger(page).press("Enter");
    await (await expect(indexRequest(firstPage))).reply(firstPage);
    await pageLabel(1).waitFor();
    assert.equal(await newer.isDisabled(), true);
  });
}

test("an empty incomplete page allows continuation and a changed older filing needs a new choice", async t => {
  const { page, expect } = await start(t, 390);
  await edition(page, "estio");
  await expand(page);
  const filed = dialog(page);
  const older = button(filed, "Older comments");
  const newer = button(filed, "Newer comments");
  const missing = filed.getByText("Some filings on this page could not be verified.");
  const selected = button(filed, /^Comment 5 ·/);

  await trigger(page).press("Enter");
  await (await expect(indexRequest(firstPage))).reply(firstPage);
  await filed.getByText("Page 1", { exact: true }).waitFor();
  await older.press("Enter");
  await (await expect(indexRequest(secondPage))).reply(pageResult([], secondBoundary, thirdBoundary, true));
  await missing.waitFor();
  await filed.getByText(/No filed comments could be verified/).waitFor();
  assert.equal(await filed.getByRole("listitem").count(), 0);
  assert.equal(await newer.isEnabled(), true);
  await older.press("Enter");
  await (await expect(indexRequest(thirdPage))).reply(thirdPage);
  await selected.press("Enter");
  const replacement = { ...idea, classificationRevision: 5, disposition: "request" } as const;
  const corrected = pageResult([...thirdPage.items.slice(0, -1), replacement], thirdBoundary, null, true);
  await (await expect(indexRequest(thirdPage))).reply(corrected);
  await filed.getByText(/Check this list and choose again/).waitFor();
  await missing.waitFor();
  assert.equal(await older.isDisabled(), true);
  assert.equal(await count(page), 5);
  await selected.getByText(/Request · Saved feature revision 2/).waitFor();
  await focused(button(filed, "Refresh filed comments"));

  await selected.press("Enter");
  await (await expect(indexRequest(thirdPage))).reply(corrected);
  await (await expect(detailRequest)).reply(note);
  await (await expect(routingRequest)).reply({
    ...routing, current: { revision: 6, disposition: "undecided", target: null },
  });
  await (await expect(indexRequest(thirdPage))).reply(corrected);
  await filed.getByText(/Check this list and choose again/).waitFor();
  assert.equal(await selected.count(), 0);
  assert.equal(await filed.getByRole("listitem").count(), 4);
  assert.equal(await filed.getByRole("heading", { name: "Original comment" }).count(), 0);
  await button(filed, "Refresh filed comments").press("Enter");
  await (await expect(indexRequest(firstPage))).reply(firstPage);
  await filed.getByText("Page 1", { exact: true }).waitFor();
  assert.equal(await newer.isDisabled(), true);
});

test("a cursor conflict reloads Product and discards the older page and its cursors", async t => {
  const { page, expect, product } = await start(t, 1440);
  await edition(page, "estio");
  await expand(page);
  const filed = dialog(page);
  const older = button(filed, "Older comments");
  const newer = button(filed, "Newer comments");

  await trigger(page).press("Enter");
  await (await expect(indexRequest(firstPage))).reply(firstPage);
  await filed.getByText("Page 1", { exact: true }).waitFor();
  await older.press("Enter");
  await (await expect(indexRequest(secondPage))).reply({ error: "Product memory conflict" }, 409);
  await product(feature);
  await filed.getByText(/Return to Product and open Filed comments again/).waitFor();
  assert.equal(await filed.getByRole("listitem").count(), 0);
  assert.equal(await older.count(), 0);
  assert.equal(await newer.count(), 0);
  const returnToProduct = button(filed, "Return to Product");
  await focused(returnToProduct);
  await returnToProduct.press("Enter");
  await focused(trigger(page));
  await trigger(page).press("Enter");
  await (await expect(indexRequest(firstPage))).reply(firstPage);
  await filed.getByText("Page 1", { exact: true }).waitFor();
  assert.equal(await newer.isDisabled(), true);

  await older.press("Enter");
  const stale = await expect(indexRequest(secondPage));
  const updated = { ...feature, revision: feature.revision + 1 };
  await page.clock.fastForward(15_000);
  await product(updated);
  await filed.getByText(/Return to Product and open Filed comments again/).waitFor();
  await stale.reply(secondPage);
  assert.equal(await filed.getByRole("listitem").count(), 0);
  await returnToProduct.press("Enter");
  await focused(trigger(page));
  await trigger(page).press("Enter");
  const updatedPage = { ...empty, target: { ...target, revision: updated.revision } };
  await (await expect(indexRequest(updatedPage))).reply(updatedPage);
  await filed.getByText("Page 1", { exact: true }).waitFor();
  assert.equal(await newer.isDisabled(), true);
});

test("late paging denial clears the Workspace after refresh, close and a new Product selection", async t => {
  const { page, expect } = await start(t, 390);
  await edition(page, "estio");
  await expand(page);
  await expand(page, own.id);
  const filed = dialog(page);
  const older = button(filed, "Older comments");
  await trigger(page).press("Enter");
  await (await expect(indexRequest(firstPage))).reply(firstPage);
  await filed.getByText("Page 1", { exact: true }).waitFor();
  await older.press("Enter");
  const stale = await expect(indexRequest(secondPage));
  await button(filed, "Refresh filed comments").press("Enter");
  await (await expect(indexRequest(firstPage))).reply(firstPage);
  await stale.reply(secondPage);
  await page.clock.runFor(50);
  await filed.getByText("Page 1", { exact: true }).waitFor();
  assert.equal(await filed.getByText("Page 2", { exact: true }).count(), 0);
  await older.press("Enter");
  const pending = await expect(indexRequest(secondPage));
  await closeDialog(page, filed, trigger(page));
  await trigger(page, own.id).press("Enter");
  const otherPage = { ...empty, target: { ...target, id: own.id } };
  const other = await expect(indexRequest(otherPage));
  await pending.reply({ error: "Forbidden" }, 403);
  await denied(page);
  await other.reply(otherPage);
  await pollingStopped(page, 6);
});

test("a rename refreshes Product and a mixed correction or removal requires a new selection", async t => {
  const { page, expect, product } = await start(t, 1440);
  await edition(page, "estio");
  await expand(page);

  await trigger(page).press("Enter");
  await (await expect(indexRequest())).reply(index);
  await button(dialog(page), /^Comment 2/).press("Enter");
  await (await expect(indexRequest())).reply({ error: "Product memory conflict" }, 409);
  const renamed = { ...feature, spec: { ...feature.spec, name: "Save a video URL" }, revision: 4 };
  const renamedTarget = { ...target, revision: 4 };
  await product(renamed);
  await dialog(page).getByText(/Return to Product and open Filed comments again/).waitFor();
  assert.equal(await dialog(page).getByRole("listitem").count(), 0);
  await button(dialog(page), "Return to Product").press("Enter");
  await focused(trigger(page));
  await row(page).getByText(renamed.spec.name, { exact: true }).waitFor();

  const renamedIndex = { ...index, target: renamedTarget, items: [idea] };
  await trigger(page).press("Enter");
  await (await expect(indexRequest(renamedIndex))).reply(renamedIndex);
  await button(dialog(page), /^Comment 1/).press("Enter");
  // The head changed before the fresh index read. Do not fetch the original.
  const newer = { ...renamedIndex, items: [{ ...idea, classificationRevision: 5 }] };
  await (await expect(indexRequest(renamedIndex))).reply(newer);
  await dialog(page).getByText(/Check this list and choose again/).waitFor();
  assert.equal(await count(page), 6);

  for (const invalid of [
    { ...reported, recordedAt: "2026-12-19T13:00:00.124Z" },
    { ...reported, eventId: request.eventId },
    { ...reported, selectionSource: "verified" },
    { ...reported, selectionSource: null },
    { ...reported, selection: { ...reported.selection, viewportClass: "unsupported" } },
    { ...reported, unexpected: true },
  ]) {
    await button(dialog(page), /^Comment 1/).press("Enter");
    await (await expect(indexRequest(renamedIndex))).reply(newer);
    await (await expect(detailRequest)).reply(invalid);
    await (await expect(indexRequest(renamedIndex))).reply(newer);
    await dialog(page).getByText(/Check this list and choose again/).waitFor();
    assert.doesNotMatch(await dialog(page).textContent() ?? "", /Original Library note|Reviewer-reported/);
  }

  await button(dialog(page), /^Comment 1/).press("Enter");
  await (await expect(indexRequest(renamedIndex))).reply(newer);
  await (await expect(detailRequest)).reply(reported);
  await (await expect(routingRequest)).reply({
    ...routing, current: { revision: 6, disposition: "undecided", target: null },
  });
  assert.doesNotMatch(await dialog(page).textContent() ?? "", /Original Library note|Reviewer-reported/);
  const reconcile = await expect(indexRequest(renamedIndex));
  // An older response cannot reintroduce a removed classification.
  await reconcile.reply(newer);
  await dialog(page).getByText(/No filed comments could be verified/).waitFor();
  await dialog(page).getByText(/Some filings on this page could not be verified/).waitFor();
  assert.equal(await dialog(page).getByRole("listitem").count(), 0);
});

test("refresh, Back and close discard late successes, while a late denial clears the Workspace", async t => {
  const { page, expect } = await start(t, 390);
  await edition(page, "estio");
  await expand(page);
  await trigger(page).press("Enter");
  const old = await expect(indexRequest());
  await button(dialog(page), "Refresh filed comments").press("Enter");
  const current = await expect(indexRequest());
  await old.reply(empty);
  await dialog(page).getByText("Loading filed comments…").waitFor();
  await current.reply(index);
  await button(dialog(page), /^Comment 2/).press("Enter");
  await (await expect(indexRequest())).reply(index);
  const original = await expect(detailRequest);
  await button(dialog(page), "Back to filed comments").press("Enter");
  await original.reply(reported);
  await page.clock.runFor(50);
  assert.equal(await dialog(page).getByText(selectionSource, { exact: true }).count(), 0);
  await button(dialog(page), /^Comment 2/).press("Enter");
  await (await expect(indexRequest())).reply(index);
  await (await expect(detailRequest)).reply(reported);
  const delivery = await expect(routingRequest);
  await page.keyboard.press("Escape");
  await focused(trigger(page));
  await trigger(page).press("Enter");
  const reopened = await expect(indexRequest());
  await delivery.reply({ error: "Forbidden" }, 403);
  await denied(page);
  assert.equal(await page.getByText(selectionSource, { exact: true }).count(), 0);
  await reopened.reply(index);
  await pollingStopped(page, 9);
});

test("the index ignores malformed successes and a late 404 closes Product memory", async t => {
  const { page, expect } = await start(t, 1440);
  await edition(page, "estio");
  await expand(page);
  await trigger(page).press("Enter");
  await (await expect(indexRequest())).reply(index, 201);
  const unavailable = dialog(page).getByRole("alert").filter({ hasText: "Couldn’t load filed comments" });
  await unavailable.waitFor();

  const refresh = button(dialog(page), "Refresh filed comments");
  await refresh.press("Enter");
  await (await expect(indexRequest())).reply({ ...index, target: { ...target, revision: 1 } });
  await unavailable.waitFor();
  assert.equal(await dialog(page).getByRole("listitem").count(), 0);

  await refresh.press("Enter");
  const pending = await expect(indexRequest());
  await page.keyboard.press("Escape");
  await focused(trigger(page));
  await pending.reply({ error: "Private upstream message" }, 404);
  await trigger(page).waitFor({ state: "detached" });
  await page.getByRole("heading", { name: "Product", exact: true }).waitFor();
  assert.equal(await button(row(page), "Decisions and feedback").count(), 0);
  assert.equal(await page.getByRole("dialog").count(), 0);
  assert.doesNotMatch(await page.locator("body").textContent() ?? "", /Private upstream message/);
  assert.equal(await count(page), 4);
});

const removal = { ...routing, current: { revision: 5, disposition: "undecided", target: null } } satisfies RoutingStatus;
const reviewRequest = { action: "review", compare: true, eventId } as const;

async function selectSavedComment({ page, expect }: Awaited<ReturnType<typeof start>>) {
  const saved = page.getByRole("dialog", { name: "Saved comments" });
  await button(page, "Saved comments").press("Enter");
  await (await expect({ action: "recent-review-notes" })).reply({
    items: [{ eventId, recordedAt, kind: "page", placementKey: null }], partial: false,
  });
  await button(saved, /^Library page/).press("Enter");
  await (await expect(detailRequest)).reply(note);
  return saved;
}

async function closeDialog(page: Page, view: Locator, opener: Locator) {
  await page.keyboard.press("Escape");
  await view.waitFor({ state: "detached" });
  await focused(opener);
}

function filingReview(revision: number, assigned: boolean): LibraryAssociationReview {
  const featureTarget = { id: feature.id, revision: 2 };
  return {
    status: "review", eventId,
    current: { revision, recordedAt, target: assigned ? featureTarget : null, disposition: "idea", reason: null, outcome: null },
    choices: { status: "suggestion", eventId, partial: false, reason: "linked-name", candidates: [{
      ...featureTarget, name: feature.spec.name, purpose: feature.spec.purpose, app: "both",
      match: "name", placement: "consistent", link: "verified",
    }] },
    options: [
      { action: "file", target: featureTarget, expectedRevision: revision, reviewRef: "a".repeat(180),
        changeId: "abcdef01-2345-4678-9abc-00000000400" + revision },
      { action: "unfile", target: null, expectedRevision: revision, reviewRef: "b".repeat(180),
        changeId: "abcdef01-2345-4678-9abc-00000000500" + revision },
    ],
  };
}

test("a delivery removal excludes the older Product reference without hiding another event", async t => {
  const fixture = await start(t, 390);
  const { page, expect, filing } = fixture;
  await edition(page, "estio");
  await expand(page);

  const saved = await selectSavedComment(fixture);
  await button(saved, "Review filing").press("Enter");
  await (await filing(reviewRequest)).reply({ error: "Review note filing disabled" }, 404);
  await saved.getByText(/Filing and correction history are disabled/).waitFor();
  await button(saved, "Check delivery").press("Enter");
  await (await expect(routingRequest)).reply(removal);
  await saved.getByText("Unfiled · Assignment removed").waitFor();
  await closeDialog(page, saved, button(page, "Saved comments"));

  await trigger(page).press("Enter");
  await (await expect(indexRequest())).reply(index);
  const filed = dialog(page);
  await filed.getByText(/Request · Saved feature revision 3/).waitFor();
  assert.equal(await filed.getByRole("listitem").count(), 1);

  await button(filed, "Refresh filed comments").press("Enter");
  await (await expect(indexRequest())).reply({ ...index, items: [idea] });
  await filed.getByText(/No filed comments could be verified/).waitFor();
  assert.equal(await filed.getByRole("listitem").count(), 0);

  await page.reload();
  await call(page, 0);
  await reply(page, 0, 200, snapshot());
  await page.getByRole("heading", { name: "Product", exact: true }).waitFor();
  await edition(page, "estio");
  await expand(page);
  await trigger(page).press("Enter");
  await call(page, 1, "/api/build/product-memory", indexRequest());
  await reply(page, 1, 200, index);
  await filed.getByText(/Idea · Saved feature revision 2/).waitFor();
  assert.equal(await filed.getByRole("listitem").count(), 2);
});

test("a Product routing check rejects older delivery and filing reviews in Saved comments", async t => {
  const fixture = await start(t, 1440);
  const { page, expect, filing } = fixture;
  await edition(page, "estio");
  await expand(page);
  await trigger(page).press("Enter");
  await (await expect(indexRequest())).reply(index);
  const filed = dialog(page);
  await button(filed, /^Comment 2/).press("Enter");
  await (await expect(indexRequest())).reply(index);
  await (await expect(detailRequest)).reply(note);
  await (await expect(routingRequest)).reply(removal);
  await (await expect(indexRequest())).reply(index);
  await filed.getByText(/Check this list and choose again/).waitFor();
  await closeDialog(page, filed, trigger(page));

  const saved = await selectSavedComment(fixture);
  await button(saved, "Check delivery").press("Enter");
  await (await expect(routingRequest)).reply(routing);
  await saved.getByText(/Couldn’t check delivery/).waitFor();
  assert.equal(await saved.getByText("Change 4 · Idea", { exact: true }).count(), 0);
  await button(saved, "Review filing").press("Enter");
  const expectedHeading = saved.getByRole("heading", { name: "Comment filing · Estio" });
  await focused(expectedHeading);
  await (await filing(reviewRequest)).reply(filingReview(4, true));
  await saved.getByText(/Couldn’t check the current filing/).waitFor();
  assert.equal(await saved.getByRole("heading", { name: "Current filing" }).count(), 0);
  await button(saved, "Refresh filing").press("Enter");
  await (await filing(reviewRequest)).reply(filingReview(5, false));
  await saved.getByText("Unfiled · Assignment removed", { exact: true }).waitFor();
  await button(saved, "Back to features").press("Enter");
  await focused(button(saved, "Review filing"));
  await button(saved, "Refresh delivery").press("Enter");
  await (await expect(routingRequest)).reply(removal);
  await saved.getByText("Unfiled · Assignment removed", { exact: true }).waitFor();
  assert.equal(await saved.getByText(exact.trim()).textContent(), exact);
});

test("an exact older receipt resolves a retry and a late correction advances Product", async t => {
  const fixture = await start(t, 1440);
  const { page, expect, filing } = fixture;
  await edition(page, "estio");
  await expand(page);
  const saved = await selectSavedComment(fixture);
  const panel = saved.getByRole("region", { name: "Comment filing" });
  const reason = "  Keep the original note.\n ";
  const why = panel.getByRole("textbox", { name: "Why (optional)" });
  const filed = dialog(page);
  const newer = { ...index, items: [{ ...idea, classificationRevision: 5 }] };

  async function submitRemoval(revision: number, draft?: string) {
    await panel.getByRole("radio", { name: "Remove assignment" }).check();
    await panel.getByRole("radio", { name: /^Undecided/ }).check();
    if (draft) await why.fill(draft);
    await button(panel, "Confirm removal").press("Enter");
    const command = { ...filingReview(revision, true).options[1], eventId, disposition: "undecided",
      ...(draft ? { reason: draft } : {}) };
    return { request: await filing(command), command };
  }
  const receipt = (revision: number, changeId: string) => ({ status: "saved", revision, changeId, eventId, recordedAt });
  await button(saved, "Review filing").press("Enter");
  await (await filing(reviewRequest)).reply(filingReview(3, true));
  const first = await submitRemoval(3, reason);
  await first.request.disconnect();
  await button(panel, "Retry same change").waitFor();
  await closeDialog(page, saved, button(page, "Saved comments"));

  await trigger(page).press("Enter");
  await (await expect(indexRequest())).reply(newer);
  await button(filed, /^Comment 1/).waitFor();
  await closeDialog(page, filed, trigger(page));

  await selectSavedComment(fixture);
  await button(saved, "Review filing").press("Enter");
  await (await filing(reviewRequest)).reply(filingReview(5, true));
  assert.equal(await panel.getByText(reason.trim()).textContent(), "Why · " + reason);
  await button(panel, "Retry same change").press("Enter");
  const retry = await filing(first.command);
  const bodies = await page.evaluate(() => window.dearBuildFixture.calls
    .filter(call => call.url === "/api/build/review-note-association" && (call.input as { action?: string }).action === "unfile")
    .map(call => call.body));
  assert.equal(bodies.length, 2);
  assert.equal(bodies[0], bodies[1]);
  await retry.reply(receipt(4, first.command.changeId));
  await (await filing(reviewRequest)).reply(filingReview(4, false));
  await panel.getByText("Change 4 was saved.").waitFor();
  await panel.getByText(/Couldn’t check the current filing/).waitFor();
  assert.equal(await panel.getByRole("heading", { name: "Current filing" }).count(), 0);
  assert.equal(await button(panel, "Retry same change").count(), 0);

  await button(panel, "Refresh filing").press("Enter");
  await (await filing(reviewRequest)).reply(filingReview(5, true));
  await why.waitFor();
  assert.equal(await why.inputValue(), "");
  const latest = await submitRemoval(5);
  await closeDialog(page, saved, button(page, "Saved comments"));
  await trigger(page).press("Enter");
  await filed.getByText(/Wait for the filing check to finish, then refresh/).waitFor();
  assert.equal(await button(filed, "Refresh filed comments").isDisabled(), true);
  await latest.request.reply(receipt(6, latest.command.changeId));

  await filed.getByText(/Refresh filed comments to check for filing changes/).waitFor();
  await focused(button(filed, "Refresh filed comments"));
  await button(filed, "Refresh filed comments").press("Enter");
  await (await expect(indexRequest())).reply(newer);
  await filed.getByText(/No filed comments could be verified/).waitFor();
  assert.equal(await filed.getByRole("listitem").count(), 0);
  assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length]), [0, 0]);
});
