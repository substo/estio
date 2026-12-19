import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Locator, Page } from "playwright";
import type { FeatureComments } from "@/lib/build/feature-comments-api";
import type { OwnerMemoryRequest } from "@/lib/build/product-memory-api";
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
const index = { target, status: "filed", items: [request, idea], partial: true } satisfies FeatureComments;
const empty = { target, status: "unknown", items: [], partial: false } satisfies FeatureComments;
const memory = { subjectId: feature.id, nodeRevision: feature.revision, kind: "feature", app: "estio" } as const;
const history = { action: "read", target: memory, afterPosition: 0 } as const;
const exact = "  <strong>Original Library note</strong>\n\n  " + "W".repeat(220) + " 📝  ";
const goal = "\n Keep human notes.\n ";
const note = { eventId, recordedAt, comment: exact, goal,
  selection: { kind: "page", routeTemplate: "/studio/library", viewportClass: "narrow" },
  origin: "https://estio.co", edition: "estio", environment: "production",
  release: { revision: "a".repeat(40), buildId: "private-fixture" },
};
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
  async function expect(input: OwnerMemoryRequest) {
    const current = next++;
    await call(page, current, "/api/build/product-memory", input);
    return { reply: (value: unknown, status = 200) => reply(page, current, status, value) };
  }
  async function product(node: WorkspaceNode) {
    const current = next++;
    await call(page, current);
    await reply(page, current, 200, snapshot(node));
  }
  return { page, expect, product };
}
const indexRequest = (value: FeatureComments = index) => ({ action: "feature-comments", target: value.target }) as const;
const detailRequest = { action: "read-review-note", eventId } as const;
const routingRequest = { action: "read-review-note-routing", eventId } as const;
const expand = (page: Page, id = feature.id) => row(page, id).locator("button[aria-controls^=detail-]").press("Enter");
const edition = (page: Page, app: string) => page.getByRole("combobox", { name: "App", exact: true }).selectOption(app);

async function focused(locator: Locator) {
  await locator.waitFor();
  await locator.page().clock.runFor(50);
  assert.equal(await locator.evaluate(el => el === document.activeElement), true);
}

for (const width of [1440, 390]) {
  test(`Filed comments provides keyboard access to exact originals and incomplete results at ${width}px`, async t => {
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
    await dialog(page).getByText(/lookup limit or missing evidence/).waitFor();
    assert.equal(await second.locator("time").getAttribute("datetime"), recordedAt);
    await first.getByText("Review required", { exact: false }).waitFor();
    await second.getByText(/Saved feature revision 2/).waitFor();
    await second.getByText(/Historical revision · Review required/).waitFor();
    assert.doesNotMatch(await dialog(page).textContent() ?? "", /abcdef01|feature-import-video|fixture|Original Library note/);

    await page.keyboard.press("Shift+Tab");
    await focused(button(dialog(page), "Close"));
    await page.keyboard.press("Shift+Tab");
    await focused(second);
    await page.keyboard.press("Enter");
    await focused(button(dialog(page), "Back to filed comments"));
    await (await expect(indexRequest())).reply(index);
    await (await expect(detailRequest)).reply(note);
    assert.equal(await dialog(page).getByRole("heading", { name: "Original comment" }).count(), 0);
    await (await expect(routingRequest)).reply(routing);

    const original = dialog(page).getByRole("heading", { name: "Original comment" }).locator("..").locator("p");
    await original.waitFor();
    assert.equal(await original.textContent(), exact);
    assert.equal(await original.evaluate(el => getComputedStyle(el).whiteSpace), "pre-wrap");
    assert.equal(await dialog(page).getByRole("heading", { name: "Original goal" }).locator("..").locator("p").textContent(), goal);
    assert.equal(await dialog(page).locator("strong, input, [aria-selected], [aria-checked]").count(), 0);
    assert.doesNotMatch(await dialog(page).textContent() ?? "", /abcdef01|feature-import-video|private-fixture/);
    await dialog(page).getByText("Historical revision · Review required", { exact: true }).waitFor();
    const evidence = dialog(page).getByText("Delivery evidence", { exact: true });
    await evidence.press("Enter");
    await dialog(page).getByText(/applies only to earlier classification 1.*Delivery was confirmed/).waitFor();
    assert.equal(await dialog(page).evaluate(el => el.scrollWidth <= el.clientWidth), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

    await button(dialog(page), "Back to filed comments").press("Enter");
    await focused(second);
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
    await (await expect(indexRequest())).reply({ ...empty, partial: true });
    await dialog(page).getByText(/lookup limit or missing evidence/).waitFor();
    await button(dialog(page), "Close").click();
    await focused(trigger(page));
    assert.equal(await name.inputValue(), "Unsent Product name");
    assert.equal(await count(page), 8);
  });
}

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

  await button(dialog(page), /^Comment 1/).press("Enter");
  await (await expect(indexRequest(renamedIndex))).reply(newer);
  await (await expect(detailRequest)).reply({ ...note, recordedAt: "2026-12-19T13:00:00.124Z" });
  await (await expect(indexRequest(renamedIndex))).reply(newer);
  await dialog(page).getByText(/Check this list and choose again/).waitFor();

  await button(dialog(page), /^Comment 1/).press("Enter");
  await (await expect(indexRequest(renamedIndex))).reply(newer);
  await (await expect(detailRequest)).reply(note);
  await (await expect(routingRequest)).reply({
    ...routing, current: { revision: 6, disposition: "undecided", target: null },
  });
  assert.doesNotMatch(await dialog(page).textContent() ?? "", /Original Library note/);
  const reconcile = await expect(indexRequest(renamedIndex));
  // An older response cannot reintroduce a removed classification.
  await reconcile.reply(newer);
  await dialog(page).getByText(/No filed comments could be verified/).waitFor();
  await dialog(page).getByText(/lookup limit or missing evidence/).waitFor();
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
  await original.reply(note);
  await button(dialog(page), /^Comment 2/).press("Enter");
  await (await expect(indexRequest())).reply(index);
  await (await expect(detailRequest)).reply(note);
  const delivery = await expect(routingRequest);
  await page.keyboard.press("Escape");
  await focused(trigger(page));
  await trigger(page).press("Enter");
  const reopened = await expect(indexRequest());
  await delivery.reply({ error: "Forbidden" }, 403);
  await denied(page);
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
