import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test, type TestContext } from "node:test";
import { build } from "esbuild";
import { chromium, type Browser, type Page } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import type { PendingDecision } from "@/lib/build/pending-decisions-api";
import type { OwnerMemoryPage, OwnerMemoryRequest } from "@/lib/build/product-memory-api";
import type { WorkspaceNode } from "@/lib/build/workspace-view";
import type { MemoryRow } from "./memory-page";
import type {} from "./pending-decisions.test.fixture";

const root = "app/(main)/dearbuild";
const origin = "https://pending-decisions.fixture.invalid";
const api = "/api/build/product-memory";
const lookup = { action: "pending-decisions" };
let browser: Browser, js: string, css: string;
before(async () => {
  const bundle = await build({
    entryPoints: [root + "/pending-decisions.test.fixture.tsx"],
    bundle: true, write: false, jsx: "automatic", platform: "browser", format: "esm", metafile: true,
    define: { "process.env": "{}", "process.env.NODE_ENV": JSON.stringify("production") },
  });
  assert.ok(Object.keys(bundle.metafile.inputs).every(path => !/product-memory-store|prisma/.test(path)));
  js = bundle.outputFiles[0].text;
  const globals = await postcss([tailwindcss]).process(await readFile("app/globals.css", "utf8"), { from: "app/globals.css" });
  css = [globals.css, ...await Promise.all(["tokens", "form"].map(name => readFile(`components/form/${name}.css`, "utf8")))].join("\n");
  browser = await chromium.launch({ channel: "chrome", args: ["--disable-background-networking"] });
});
after(async () => { await browser?.close(); });

async function open(t: TestContext, width = 1440) {
  const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: width === 390, serviceWorkers: "block" });
  const errors: string[] = [];
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, []);
  });
  await context.route("**/*", route => {
    const url = route.request().url();
    if (url === origin + "/fixture.js") return route.fulfill({ contentType: "text/javascript", body: js });
    if (url === origin + "/fixture.css") return route.fulfill({ contentType: "text/css", body: css });
    if (url === origin + "/") return route.fulfill({ contentType: "text/html", body: `
      <!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
      <link rel="stylesheet" href="/fixture.css"><div id="root"></div><script type="module" src="/fixture.js"></script>
    ` });
    errors.push("Unexpected browser request " + url);
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.on("pageerror", error => errors.push(error.message));
  await page.clock.install();
  await page.goto(origin);
  await button(page, "Review decisions").waitFor().catch(error => {
    if (errors.length) assert.fail(errors.join("\n"));
    throw error;
  });
  return page;
}

const at = "2026-12-19T12:00:00.000Z";
const feature = {
  id: "feature-opaque-id", revision: 3,
  spec: { name: "Import video", kind: "feature", purpose: "Import saved sources", product: "studio", app: "both",
    primaryArea: "Studio", sourceRefs: ["private-technical-path.ts"] },
} satisfies WorkspaceNode;
const processNode = {
  id: "op-a3666ce5-cd5d-4c64-bc59-5e1bd90745ca", revision: 2,
  spec: { name: "Check saved sources", kind: "process", purpose: "Check imported sources", product: "studio",
    app: "estio", primaryArea: "Studio" },
} satisfies WorkspaceNode;
const snapshot = (nodes: WorkspaceNode[] = [feature, processNode]) => ({ nodes });
const feed = (position: number, text: string): MemoryRow => ({
  position, text, reason: "Original feedback reason " + position, recordId: "feedback-" + position,
  eventId: "event-feedback-" + position, revision: 1, at, kind: "feedback", action: "record",
  status: "recorded", feedback: null, activeRevision: null, current: false, head: true,
});
const firstOriginal = feed(1, "Keep the earlier human notes.");
const secondOriginal = feed(2, "Ask before importing again.");
const currentDecision: MemoryRow = {
  ...firstOriginal, position: 4, recordId: "guidance-estio", eventId: "event-current", revision: 2,
  kind: "decision", action: "accept", status: "accepted", text: "Reuse the source.", reason: "Keep one copy.",
  feedback: { recordId: firstOriginal.recordId, revision: 1 }, activeRevision: 2, current: true, head: false,
};
const proposed: MemoryRow = {
  ...currentDecision, position: 21, eventId: "event-pending", revision: 3, action: "edit", status: "draft",
  text: "<b>Compare this as text</b>\n" + "W".repeat(3900), reason: "Avoid surprises.",
  feedback: { recordId: secondOriginal.recordId, revision: 1 }, current: false, head: true,
};
const estio: PendingDecision = {
  target: { subjectId: feature.id, kind: "feature", nodeRevision: feature.revision, app: "estio" },
  kind: "decision", recordId: proposed.recordId, eventId: proposed.eventId, revision: proposed.revision, position: proposed.position,
};
const shared = { ...estio, target: { ...estio.target, app: "both" }, recordId: "guidance-shared", eventId: "event-shared" } satisfies PendingDecision;
const substo = { ...estio, target: { ...estio.target, app: "substo" }, recordId: "guidance-substo", eventId: "event-substo",
  kind: "goal", revision: 1, position: 2 } satisfies PendingDecision;
const processItem = {
  ...substo, target: { subjectId: processNode.id, kind: "process", nodeRevision: processNode.revision, app: "estio" },
  recordId: "guidance-process", eventId: "event-process",
} satisfies PendingDecision;
const history: OwnerMemoryPage = { target: estio.target, items: [proposed],
  related: [firstOriginal, secondOriginal, currentDecision], nextPosition: null };
const substoHistory: OwnerMemoryPage = {
  target: substo.target, nextPosition: null, related: [firstOriginal],
  items: [{ ...proposed, recordId: substo.recordId, eventId: substo.eventId, position: 2, revision: 1, action: "draft",
    kind: "goal", activeRevision: null, feedback: { recordId: firstOriginal.recordId, revision: 1 }, text: "Substo goal." }],
};
const complete = (...items: PendingDecision[]) => ({ status: "complete", items });
const read = (item: PendingDecision) => ({ action: "read", target: item.target, afterPosition: item.position - 1 });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const reviewEstio = (page: Page) => button(page, "Review decision for Import video · Estio");
const reviewSubsto = (page: Page) => button(page, "Review goal for Import video · Substo");
const panel = (page: Page) => page.getByRole("region", { name: "Review decisions" });
const refresh = (page: Page) => button(page, "Refresh decisions");
const reason = (page: Page) => page.getByRole("textbox", { name: "Review reason" });
const count = (page: Page) => page.evaluate(() => window.pendingFixture.calls.length);
const noMore = async (page: Page, total: number) => {
  await page.clock.fastForward(46_000);
  assert.equal(await count(page), total);
};
async function call(page: Page, index: number, input: unknown = null) {
  await page.waitForFunction(i => window.pendingFixture.calls.length > i, index);
  const actual = await page.evaluate(i => {
    const { url, input, cache, method } = window.pendingFixture.calls[i];
    return { url, input, cache, method };
  }, index);
  assert.deepEqual(actual, { url: input === null ? "/api/build" : api, input, cache: "no-store",
    method: input === null ? "GET" : "POST" });
}
const reply = (page: Page, i: number, value: unknown, status = 200, plain = false) =>
  page.evaluate(({ i, value, status, plain }) => window.pendingFixture.reply(i, status, value, plain), { i, value, status, plain });
const updateProduct = (page: Page, nodes: WorkspaceNode[]) => page.evaluate(nodes => window.pendingFixture.product(nodes), nodes);
async function startList(page: Page, items: PendingDecision[] = [estio], index = 0) {
  await button(page, "Review decisions").press("Enter");
  await call(page, index, lookup);
  await reply(page, index, complete(...items));
  await call(page, index + 1);
  assert.equal(await panel(page).getByRole("list").count(), 0);
  await reply(page, index + 1, snapshot());
  await panel(page).getByRole("list").waitFor();
}
async function selectEstio(page: Page, index = 2, result = history) {
  await reviewEstio(page).press("Enter");
  await call(page, index, read(estio));
  assert.equal(await reason(page).count(), 0);
  await reply(page, index, result);
  await reason(page).waitFor();
}

test("the collapsed disclosure has no idle lookup and a complete empty list returns focus", async t => {
  const page = await open(t);
  const opener = button(page, "Review decisions");
  await noMore(page, 0);
  assert.equal(await opener.getAttribute("aria-expanded"), "false");
  await opener.press("Enter");
  await call(page, 0, lookup);
  await panel(page).getByText("Checking pending decisions…").waitFor();
  await reply(page, 0, complete());
  await panel(page).getByText("No decisions or goals need review.").waitFor();
  await page.keyboard.press("Tab");
  assert.ok(await refresh(page).evaluate(el => el === document.activeElement));
  await page.keyboard.press("Escape");
  assert.ok(await opener.evaluate(el => el === document.activeElement));
  assert.equal(await panel(page).count(), 0);
  await noMore(page, 1);
});

for (const width of [390, 1440]) {
  test(`Chrome ${width}px opens a fresh inline review with both originals and restores focus`, async t => {
    const page = await open(t, width);
    await startList(page, [estio, processItem, shared, substo]);
    assert.equal(await panel(page).getByText("Import video", { exact: true }).count(), 3);
    await button(page, "Review decision for Import video · Shared history").waitFor();
    await button(page, "Review goal for Check saved sources · Estio").waitFor();
    await reviewSubsto(page).waitFor();
    assert.doesNotMatch(await panel(page).innerText(), /feature-opaque-id|op-a3666|guidance-|technical-path/);
    assert.equal(await button(page, "Replace current decision").count(), 0);
    await selectEstio(page);
    const heading = page.getByRole("heading", { name: "Review decision", exact: true });
    assert.ok(await heading.evaluate(el => el === document.activeElement));
    const comparison = page.getByRole("group", { name: "Review decision", exact: true });
    const active = comparison.getByRole("heading", { name: "Current · Version 2" }).locator("..");
    const proposal = comparison.getByRole("heading", { name: "Proposed · Version 3" }).locator("..");
    for (const [region, decision, source] of [[active, currentDecision, firstOriginal], [proposal, proposed, secondOriginal]] as const) {
      await region.getByText(decision.text, { exact: true }).waitFor();
      await region.getByText(decision.reason, { exact: true }).waitFor();
      await region.getByText(source.text, { exact: true }).waitFor();
      await region.getByText(source.reason, { exact: true }).waitFor();
    }
    assert.equal(await proposal.locator("b").count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    await page.keyboard.press("Tab");
    assert.ok(await reason(page).evaluate(el => el === document.activeElement));
    await page.keyboard.type("Keep both reasons for the review.");
    await page.keyboard.press("Escape");
    assert.ok(await reviewEstio(page).evaluate(el => el === document.activeElement));
    await selectEstio(page, 3);
    assert.equal(await reason(page).inputValue(), "Keep both reasons for the review.");
    await noMore(page, 4);
  });
}

test("truncation shows the bounded verified rows and incomplete or failed reads never show empty", async t => {
  const page = await open(t, 390);
  const items = Array.from({ length: 32 }, (_, i) => ({ ...estio, position: i + 21,
    eventId: "event-" + i, recordId: "reference-" + String(i).padStart(2, "0") }));
  await button(page, "Review decisions").press("Enter");
  await call(page, 0, lookup);
  await reply(page, 0, { status: "truncated", items });
  await call(page, 1);
  await reply(page, 1, snapshot());
  await panel(page).getByText("More proposals exist. This list shows the first 32.").waitFor();
  assert.equal(await panel(page).getByRole("listitem").count(), 32);
  const unavailable = panel(page).getByText("Pending decisions are unavailable. Try refreshing.");
  const invalid = panel(page).getByText("DearBuild couldn’t check the request. Refresh decisions to try again.");
  const responses = [
    { value: { status: "incomplete", reason: "limit" } },
    { value: { status: "incomplete", reason: "evidence" } },
    { value: { status: "incomplete", reason: "limit", items: [] } },
    { value: { status: "truncated", items: items.slice(1) } },
    { value: complete(), status: 201 },
    { value: "<broken", plain: true },
    { value: { error: "Private upstream failure" }, status: 503 },
    { value: { error: "Invalid product memory request" }, status: 400 },
  ];
  for (const [offset, { value, status, plain }] of responses.entries()) {
    const i = offset + 2;
    await refresh(page).press("Enter");
    await call(page, i, lookup);
    await reply(page, i, value, status, plain);
    await (status === 400 ? invalid : unavailable).waitFor();
    assert.equal(await panel(page).getByRole("list").count(), 0);
    assert.equal(await panel(page).getByText("No decisions or goals need review.").count(), 0);
  }
  await refresh(page).press("Enter");
  await call(page, 10, lookup);
  await page.evaluate(() => window.pendingFixture.disconnect(10));
  await unavailable.waitFor();
  await noMore(page, 11);
});

test("names require a fresh exact Product identity and an applicable history", async t => {
  const page = await open(t);
  const attempts = [
    [feature, feature],
    [{ ...feature, revision: 4, spec: { ...feature.spec, name: "New name" } }],
    [{ ...feature, spec: { ...feature.spec, app: "substo" as const } }],
    [{ ...feature, spec: { ...feature.spec, primaryArea: undefined } }],
    [],
  ];
  await updateProduct(page, [feature]);
  for (const [i, nodes] of attempts.entries()) {
    await (i === 0 ? button(page, "Review decisions") : refresh(page)).press("Enter");
    await call(page, 2 * i, lookup);
    await reply(page, 2 * i, complete(estio));
    await call(page, 2 * i + 1);
    assert.equal(await panel(page).getByText(feature.spec.name).count(), 0);
    await reply(page, 2 * i + 1, snapshot(nodes));
    await panel(page).getByText("Couldn’t verify these proposals against current Product. Try refreshing.").waitFor();
    assert.equal(await panel(page).getByRole("list").count(), 0);
  }
  await noMore(page, attempts.length * 2);
});

test("only the exact first draft row with its current guidance and originals reaches the review", async t => {
  const acceptedLater: MemoryRow = {
    ...proposed, position: 22, revision: 4, eventId: "event-accepted-later", action: "supersede",
    status: "accepted", activeRevision: 4, current: true,
  };
  const invalidPages: OwnerMemoryPage[] = [
    { ...history, target: shared.target },
    { ...history, items: [{ ...proposed, position: 22 }] },
    { ...history, items: [{ ...proposed, eventId: "event-other" }] },
    { ...history, items: [{ ...proposed, recordId: "other-record", activeRevision: null }], related: [secondOriginal] },
    { ...history, items: [{ ...proposed, revision: 4 }] },
    { ...history, items: [{ ...proposed, kind: "goal" }] },
    { ...history, items: [{ ...proposed, head: false, activeRevision: 4 }, acceptedLater], related: [secondOriginal] },
    { ...history, related: [firstOriginal, currentDecision] },
  ];
  const page = await open(t);
  await startList(page);
  let i = 2;
  for (const mismatch of invalidPages) {
    await reviewEstio(page).press("Enter");
    await call(page, i, read(estio));
    await reply(page, i++, mismatch);
    await call(page, i);
    assert.equal(await reason(page).count(), 0);
    assert.ok(await refresh(page).evaluate(el => el === document.activeElement));
    await reply(page, i++, snapshot());
    await call(page, i, lookup);
    await reply(page, i++, complete(estio));
    await reviewEstio(page).waitFor();
    assert.equal(await reason(page).count(), 0);
  }
  await selectEstio(page, i);
  await noMore(page, i + 1);
});

test("a list conflict refreshes Product and the pending references once, then requires selection", async t => {
  const page = await open(t);
  await button(page, "Review decisions").press("Enter");
  await call(page, 0, lookup);
  await reply(page, 0, { error: "Product memory conflict" }, 409);
  await call(page, 1);
  await reply(page, 1, snapshot());
  await call(page, 2, lookup);
  await reply(page, 2, complete(estio));
  await reviewEstio(page).waitFor();
  await noMore(page, 3);
  await reviewEstio(page).press("Enter");
  await call(page, 3, read(estio));
  await reply(page, 3, { error: "Product memory conflict" }, 409);
  await call(page, 4);
  await reply(page, 4, snapshot());
  await call(page, 5, lookup);
  await reply(page, 5, complete(estio));
  await reviewEstio(page).waitFor();
  assert.equal(await reason(page).count(), 0);
  await noMore(page, 6);
});

test("a failed history read keeps the list and an invalid request requires a fresh list", async t => {
  const page = await open(t);
  await startList(page);
  await reviewEstio(page).press("Enter");
  await call(page, 2, read(estio));
  await reply(page, 2, { error: "Product memory unavailable" }, 503);
  await panel(page).getByRole("alert").getByText("Couldn’t load the proposal history. Select the proposal to try again.").waitFor();
  assert.equal(await reason(page).count(), 0);
  await reviewEstio(page).press("Enter");
  await call(page, 3, read(estio));
  await reply(page, 3, { error: "Invalid product memory request" }, 400);
  await panel(page).getByText("DearBuild couldn’t check the request. Refresh decisions to try again.").waitFor();
  assert.equal(await reviewEstio(page).count(), 0);
  assert.ok(await refresh(page).evaluate(el => el === document.activeElement));
  await noMore(page, 4);
});

test("switching editions, refreshing and closing invalidate outstanding reads", async t => {
  const page = await open(t);
  await startList(page, [estio, substo]);
  await reviewEstio(page).press("Enter");
  await call(page, 2, read(estio));
  await reviewSubsto(page).press("Enter");
  await call(page, 3, read(substo));
  await reply(page, 3, substoHistory);
  await panel(page).getByText("Substo goal.").waitFor();
  await reply(page, 2, history);
  await reason(page).fill("Substo only");
  assert.equal(await panel(page).getByText(firstOriginal.text, { exact: true }).count(), 1);
  await refresh(page).press("Enter");
  await call(page, 4, lookup);
  await refresh(page).press("Enter");
  await call(page, 5, lookup);
  await reply(page, 5, complete());
  await panel(page).getByText("No decisions or goals need review.").waitFor();
  await reply(page, 4, complete(estio));
  await noMore(page, 6);
  await refresh(page).press("Enter");
  await call(page, 6, lookup);
  await page.keyboard.press("Escape");
  await reply(page, 6, complete(estio));
  await noMore(page, 7);
  assert.equal(await panel(page).count(), 0);
});

test("a Product edition change removes a stale editor and keeps its unsent reason scoped", async t => {
  const page = await open(t);
  await startList(page, [estio, substo]);
  await selectEstio(page);
  await reason(page).fill("Unsent Estio reason");
  await updateProduct(page, [{ ...feature, spec: { ...feature.spec, app: "substo" } }]);
  await panel(page).getByText("Product changed. Refresh decisions to check the current proposals.").waitFor();
  assert.ok(await refresh(page).evaluate(el => el === document.activeElement));
  assert.equal(await reason(page).count(), 0);
  assert.equal(await button(page, "Replace current decision").count(), 0);
  await refresh(page).press("Enter");
  await call(page, 3, lookup);
  await reply(page, 3, complete(substo));
  await call(page, 4);
  await reply(page, 4, snapshot([{ ...feature, spec: { ...feature.spec, app: "substo" } }]));
  await reviewSubsto(page).press("Enter");
  await call(page, 5, read(substo));
  await reply(page, 5, substoHistory);
  await reason(page).waitFor();
  assert.equal(await reason(page).inputValue(), "");
  await noMore(page, 6);
});

async function write(page: Page, index: number, text: string) {
  await page.waitForFunction(i => window.pendingFixture.calls.length > i, index);
  const request = await page.evaluate(i => window.pendingFixture.calls[i].input, index) as Extract<OwnerMemoryRequest, { action: "write" }>;
  assert.match(request.command.eventId, /^[0-9a-f-]{36}$/);
  await call(page, index, { action: "write", target: estio.target, command: {
    action: "supersede", recordId: estio.recordId, eventId: request.command.eventId, reason: text,
    draftEventId: estio.eventId, expectedRevision: estio.revision, activeRevision: 2,
  } });
  return request.command.eventId;
}

function replaced(eventId: string, reason: string): OwnerMemoryPage {
  return { ...history, items: [
    { ...proposed, head: false, activeRevision: 4 },
    { ...proposed, eventId, reason, position: 22, revision: 4, action: "supersede", status: "accepted", current: true, activeRevision: 4 },
  ], related: [secondOriginal] };
}

test("the shared review controller sends an exact replacement and reads the selected page once after the receipt", async t => {
  const page = await open(t);
  await startList(page);
  await selectEstio(page);
  const approve = button(page, "Replace current decision");
  assert.ok(await approve.isDisabled());
  await reason(page).fill("Keep the confirmed rule.");
  await approve.press("Enter");
  const eventId = await write(page, 3, "Keep the confirmed rule.");
  await reply(page, 3, { recordId: estio.recordId, eventId, at, revision: 4, duplicate: false });
  await call(page, 4, read(estio));
  await reply(page, 4, replaced(eventId, "Keep the confirmed rule."));
  await panel(page).getByText("Replacement recorded.").waitFor();
  await button(page, "Return to proposals").press("Enter");
  assert.ok(await reviewEstio(page).evaluate(el => el === document.activeElement));
  await noMore(page, 5);
});

test("a lost review response keeps the submitted reason and blocks another write in the fixture", async t => {
  const page = await open(t);
  await startList(page);
  await selectEstio(page);
  await reason(page).fill("Submitted reason with a lost receipt");
  await button(page, "Replace current decision").press("Enter");
  const eventId = await write(page, 3, "Submitted reason with a lost receipt");
  await page.evaluate(() => window.pendingFixture.disconnect(3));
  const uncertain = panel(page).getByRole("alert").filter({ hasText: "DearBuild couldn’t confirm your review." });
  await uncertain.waitFor();
  await panel(page).getByText("Submitted reason with a lost receipt").waitFor();
  await button(page, "Return to proposals").press("Enter");
  await reviewEstio(page).press("Enter");
  await call(page, 4, read(estio));
  await reply(page, 4, history);
  await uncertain.waitFor();
  assert.equal(await button(page, "Replace current decision").count(), 0);
  await button(page, "Retry same review").press("Enter");
  assert.equal(await write(page, 5, "Submitted reason with a lost receipt"), eventId);
  await reply(page, 5, { recordId: estio.recordId, eventId: "wrong-receipt", at, revision: 4, duplicate: true });
  await uncertain.waitFor();
  await button(page, "Check history").press("Enter");
  await call(page, 6, read(estio));
  await reply(page, 6, replaced(eventId, "Wrong reason"));
  await uncertain.waitFor();
  assert.equal(await button(page, "Retry same review").count(), 0);
  await button(page, "Check history").press("Enter");
  await call(page, 7, read(estio));
  await reply(page, 7, replaced(eventId, "Submitted reason with a lost receipt"));
  await panel(page).getByText("Replacement recorded.").waitFor();
  assert.equal(await uncertain.count(), 0);
  await noMore(page, 8);
});

test("a stale edit conflicts and a new draft needs a fresh review reason", async t => {
  const page = await open(t);
  await startList(page);
  await selectEstio(page);
  await reason(page).fill("Words for the earlier draft");
  await button(page, "Replace current decision").press("Enter");
  await write(page, 3, "Words for the earlier draft");
  await reply(page, 3, { error: "Product memory conflict" }, 409);
  await call(page, 4);
  await reply(page, 4, snapshot());
  const next = { ...estio, position: 22, revision: 4, eventId: "event-next-edit" };
  await call(page, 5, lookup);
  await reply(page, 5, complete(next));
  await reviewEstio(page).waitFor();
  assert.equal(await reason(page).count(), 0);
  await reviewEstio(page).press("Enter");
  await call(page, 6, read(next));
  await reply(page, 6, { ...history, items: [{ ...proposed, position: next.position, revision: next.revision,
    eventId: next.eventId, text: "A different edit to review." }] });
  await panel(page).getByText("A different edit to review.").waitFor();
  assert.equal(await reason(page).inputValue(), "");
  assert.ok(await button(page, "Replace current decision").isDisabled());
  await panel(page).getByText("Unsent review · #21").press("Enter");
  await panel(page).getByText("Words for the earlier draft").waitFor();
  await noMore(page, 7);
});

test("an obsolete history denial still clears a newer edition review", async t => {
  const page = await open(t);
  await startList(page, [estio, substo]);
  await reviewEstio(page).press("Enter");
  await call(page, 2, read(estio));
  await reviewSubsto(page).press("Enter");
  await call(page, 3, read(substo));
  await reply(page, 3, substoHistory);
  await reason(page).fill("Private Substo draft");
  await reply(page, 2, { error: "Private denial" }, 403);
  await page.getByRole("alert").getByText("DearBuild access denied").waitFor();
  assert.doesNotMatch(await page.locator("body").innerText(), /Private|Import video|Substo goal/);
  await noMore(page, 4);
});

for (const status of [401, 403, 404]) {
  test(`HTTP ${status} closes private memory and ignores a late successful refresh`, async t => {
    const page = await open(t);
    await startList(page);
    await selectEstio(page);
    await reason(page).fill("Private unsent review");
    await refresh(page).press("Enter");
    await call(page, 3, lookup);
    await refresh(page).press("Enter");
    await call(page, 4, lookup);
    await reply(page, 4, { error: status === 404 ? "Product memory disabled" : "Private denial" }, status);
    await reply(page, 3, complete(estio));
    const focus = status === 404 ? page.getByText("Decision review is unavailable.") : button(page, "Reload DearBuild");
    await focus.waitFor();
    await page.waitForFunction(label => document.activeElement?.textContent === label, await focus.textContent());
    assert.equal(await panel(page).count(), 0);
    assert.equal(await button(page, "Review decisions").count(), 0);
    assert.doesNotMatch(await page.locator("body").innerText(), /Private|Import video|earlier human notes/);
    if (status !== 404) {
      await page.getByRole("alert").getByText("DearBuild access denied").waitFor();
      assert.equal(await page.evaluate(() => window.pendingFixture.calls.every(call => call.signal?.aborted)), true);
    }
    await noMore(page, 5);
  });
}

test("two decisions on one record have distinct positions and cannot share reasons or retry commands", async t => {
  const page = await open(t, 390);
  const second = { ...estio, recordId: "guidance-estio-2", eventId: "event-second", position: 22, revision: 1 };
  const draft = { ...proposed, recordId: second.recordId, eventId: second.eventId, text: "Separate decision",
    action: "draft" as const, position: 22, revision: 1, activeRevision: null };
  const secondPage = { ...history, items: [draft], related: [secondOriginal] };
  await startList(page, [estio, second]);
  const firstButton = reviewEstio(page).nth(0), secondButton = reviewEstio(page).nth(1);
  const description = async (index: number) => reviewEstio(page).nth(index).evaluate(button =>
    document.getElementById(button.getAttribute("aria-describedby")!)?.textContent);
  assert.equal(await description(0), "Version 3 · #21");
  assert.equal(await description(1), "Version 1 · #22");
  await firstButton.press("Enter");
  await call(page, 2, read(estio));
  await reply(page, 2, { ...history, items: [proposed, draft] });
  await reason(page).fill("First only");
  await secondButton.press("Enter");
  await call(page, 3, read(second));
  await reply(page, 3, secondPage);
  assert.equal(await reason(page).inputValue(), "");
  assert.doesNotMatch(await panel(page).textContent() ?? "", /First only/);
  await firstButton.press("Enter");
  await call(page, 4, read(estio));
  await reply(page, 4, { ...history, items: [proposed, draft] });
  assert.equal(await reason(page).inputValue(), "First only");
  await button(page, "Replace current decision").press("Enter");
  await write(page, 5, "First only");
  await page.evaluate(() => window.pendingFixture.disconnect(5));
  await button(page, "Retry same review").waitFor();
  await secondButton.press("Enter");
  await call(page, 6, read(second));
  await reply(page, 6, secondPage);
  await panel(page).getByText(/Check the submitted change in Product/).waitFor();
  assert.equal(await button(page, "Retry same review").count(), 0);
  assert.equal(await reason(page).count(), 0);
  await noMore(page, 7);
});

test("a saved review requires the same proposal, acceptance and originals even with an unchanged event ID", async t => {
  const page = await open(t);
  await startList(page);
  await selectEstio(page);
  await reason(page).fill("Original reason for copying");
  await page.keyboard.press("Escape");
  const changed = [
    { ...history, items: [{ ...proposed, reason: "Changed proposal" }] },
    { ...history, related: [firstOriginal, secondOriginal, { ...currentDecision, text: "Changed acceptance" }] },
    { ...history, related: [{ ...firstOriginal, reason: "Other reason" }, secondOriginal, currentDecision] },
    { ...history, related: [firstOriginal, { ...secondOriginal, text: "Other note" }, currentDecision] },
  ];
  for (const [i, data] of changed.entries()) {
    await reviewEstio(page).press("Enter");
    await call(page, 3 + i, read(estio));
    await reply(page, 3 + i, data);
    await panel(page).getByText(/saved version or original feedback changed/).waitFor();
    assert.equal(await reason(page).count(), 0);
    await panel(page).getByText("Unsent review · #21").press("Enter");
    await panel(page).getByText("Original reason for copying").waitFor();
    await page.keyboard.press("Escape");
  }
  await selectEstio(page, 7);
  assert.equal(await reason(page).inputValue(), "Original reason for copying");
  await noMore(page, 8);
});

test("shared guidance keeps its own reason across edition changes and a rejected write", async t => {
  const page = await open(t, 390);
  await startList(page, [estio, shared, substo]);
  const openShared = button(page, "Review decision for Import video · Shared history");
  const sharedPage = { ...history, target: shared.target,
    items: [{ ...proposed, recordId: shared.recordId, eventId: shared.eventId }],
    related: [firstOriginal, secondOriginal, { ...currentDecision, recordId: shared.recordId }] };
  async function selectShared(index: number) {
    await openShared.press("Enter");
    await call(page, index, read(shared));
    await reply(page, index, sharedPage);
    await reason(page).waitFor();
  }
  await selectShared(2);
  await reason(page).fill("Shared reason");
  await selectEstio(page, 3);
  assert.equal(await reason(page).inputValue(), "");
  await reason(page).fill("Estio reason");
  await reviewSubsto(page).press("Enter");
  await call(page, 4, read(substo));
  await reply(page, 4, substoHistory);
  assert.equal(await reason(page).inputValue(), "");
  await reason(page).fill("Substo reason");
  await selectShared(5);
  assert.equal(await reason(page).inputValue(), "Shared reason");
  const dismiss = button(page, "Dismiss proposal");
  await dismiss.press("Enter");
  await page.waitForFunction(() => window.pendingFixture.calls.length > 6);
  const input = await page.evaluate(() => window.pendingFixture.calls[6].input);
  assert.partialDeepStrictEqual(input, { action: "write", target: shared.target, command: {
    action: "dismiss", reason: "Shared reason", recordId: shared.recordId, draftEventId: shared.eventId,
    expectedRevision: 3, activeRevision: 2,
  } });
  await reply(page, 6, { error: "Invalid product memory request" }, 400);
  await panel(page).getByText("Check your words and reason before sending again.").waitFor();
  assert.equal(await reason(page).inputValue(), "Shared reason");
  assert.ok(await dismiss.isDisabled());
  await reason(page).fill("Corrected shared reason");
  assert.ok(await dismiss.isEnabled());
  await page.keyboard.press("Escape");
  assert.ok(await openShared.evaluate(el => el === document.activeElement));
  await selectEstio(page, 7);
  assert.equal(await reason(page).inputValue(), "Estio reason");
  await noMore(page, 8);
});
