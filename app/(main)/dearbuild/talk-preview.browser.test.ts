import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Locator, Page } from "playwright";
import { ownerBriefingPreview, type OwnerBriefingPreview, type OwnerBriefingPreviewRequest } from "@/lib/build/briefing-preview-api";
import { briefingLimits } from "@/lib/build/briefing-query";
import { call, denied, open, pollingStopped, reply } from "./offline-browser";

const memory = "/api/build/product-memory";
const question = "  Improve how we add videos. 📝  ";
const feature = { id: "feature-library", revision: 3, spec: {
  kind: "feature", name: "Import video", purpose: "Preserve notes", app: "both", product: "studio", primaryArea: "Studio",
} } as const;
const process = { ...feature, id: "op-a3666ce5-cd5d-4c64-bc59-5e1bd90745ca",
  spec: { ...feature.spec, name: "Refresh library", kind: "process" } } as const;
type Node = typeof feature | typeof process;
type Edition = OwnerBriefingPreviewRequest["app"];
const rawText = "<b>Preserve notes</b>\nKeep this wording.";
const policy = { limits: briefingLimits, release: { status: "unknown" } } as const;
const snapshot = (nodes: object[] = [feature, process]) => ({
  nodes, edges: [], jobs: [], talks: [], pastTalks: [], control: {
    revision: 1, paused: true, worker: {}, profiles: ["reviewer", "other"].map(id =>
      ({ id, model: id, enabled: true, taskTypes: ["review"], tools: ["git-read"] })),
  },
});
const selection = (node: Node, app: Edition) => ({ id: node.id, revision: node.revision, app });
const request = (app: Edition, questionText = question, node?: Node): OwnerBriefingPreviewRequest => ({
  action: "preview", app, question: questionText, ...(node && { selection: selection(node, app) }),
});
function evidence(app: Edition, node: Node = feature, match: "explicit" | "advisory" = "explicit") {
  const reference = { subjectId: node.id, app };
  const accepted = [{
    kind: "decision", text: rawText, reason: "Keep human notes when a link repeats.",
    citation: { ...reference, recordId: "decision-record", revision: 4 },
    feedbackCitation: { ...reference, recordId: "feedback-record", revision: 1 },
  }] as const;
  return ownerBriefingPreview.parse({
    ...policy, match, status: match === "explicit" ? "found" : "advisory", reason: null, incomplete: true,
    subject: { ...selection(node, app), name: node.spec.name, kind: node.spec.kind, scope: "both" },
    scopes: [{ app, accepted, omitted: 0 }, { app: "both", accepted: [], omitted: 0 }],
    openWork: { status: "unknown", reason: null, items: [] },
  });
}
const unresolved = { ...policy, match: "none", status: "unknown", reason: "no-match", incomplete: true,
  openWork: { status: "unknown" } } as const satisfies OwnerBriefingPreview;
const button = (parent: Page | Locator, name: string) => parent.getByRole("button", { name, exact: true });
const sheet = (page: Page) => page.getByRole("dialog");
const panel = (page: Page) => sheet(page).getByRole("region", { name: "Guidance preview" });
const message = (page: Page) => sheet(page).getByRole("textbox", { name: "Message", exact: true });
const row = (page: Page, id: string = feature.id) => page.locator(`[id="item-${id}"]`);
const count = (page: Page) => page.evaluate(() => window.dearBuildFixture.calls.length);
const disclose = (page: Page) => button(sheet(page), "Preview guidance").press("Enter");
const run = (page: Page) => button(panel(page), "Run preview").press("Enter");
const opener = (page: Page) => button(page, "Talk to DearBuild");
const edition = (page: Page) => panel(page).getByRole("combobox", { name: "Preview edition" });
const productEdition = (page: Page) => sheet(page).getByRole("group", { name: "Product subject" }).getByRole("combobox");
const result = (page: Page) => panel(page).getByText(/^Guidance preview · /);
const failure = (page: Page) => panel(page).getByRole("alert").getByText(/Couldn’t load the guidance preview/);

async function start(t: TestContext, width = 1440, nodes?: object[]) {
  const { page } = await open(t, { width });
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  await call(page, 0);
  await reply(page, 0, 200, snapshot(nodes));
  await opener(page).waitFor();
  return page;
}

async function askProduct(page: Page, id: string = feature.id) {
  const item = row(page, id);
  if (!await item.locator("button[aria-expanded=true]").count())
    await item.locator("button[aria-controls^=detail-]").press("Enter");
  await button(item, "Ask or change something").press("Enter");
}

async function closeTalk(page: Page) {
  await page.keyboard.press("Escape");
  await sheet(page).waitFor({ state: "detached" });
  await page.clock.runFor(50);
}

async function freeDraft(page: Page) {
  await opener(page).press("Enter");
  await message(page).fill(question);
  await disclose(page);
  await edition(page).selectOption("estio");
}

for (const width of [390, 1440]) test(`keyboard previews an advisory result and keeps Send separate at ${width}px`, async t => {
  const page = await start(t, width);
  await opener(page).press("Enter");
  await page.clock.runFor(50);
  assert.ok(await message(page).evaluate(el => el === document.activeElement));
  await message(page).fill(question);
  await disclose(page);
  const choose = edition(page);
  assert.equal(await choose.inputValue(), "");
  assert.ok(await choose.evaluate(el => el === document.activeElement));
  assert.equal(await count(page), 1);
  assert.equal(await button(sheet(page), "Send").isEnabled(), true);
  assert.equal(await button(panel(page), "Run preview").isDisabled(), true);
  if (width === 390) await choose.press("ArrowDown");
  else await choose.selectOption("estio");
  assert.equal(await choose.inputValue(), "estio");
  await page.keyboard.press("Tab");
  assert.ok(await button(panel(page), "Run preview").evaluate(el => el === document.activeElement));
  await page.keyboard.press("Enter");
  await call(page, 1, memory, request("estio"));
  await panel(page).getByRole("status").getByText("Checking guidance…").waitFor();
  assert.equal(await button(sheet(page), "Send").isEnabled(), true);
  await reply(page, 1, 200, evidence("estio", feature, "advisory"));
  await panel(page).getByText("Suggested subject · Import video").waitFor();
  await panel(page).getByText(rawText, { exact: true }).waitFor();
  assert.equal(await panel(page).locator("b").count(), 0);
  const refs = panel(page).locator("details").filter({ hasText: "Reason and citations" });
  assert.equal(await refs.getByText("Keep human notes when a link repeats.").isVisible(), false);
  await refs.locator("summary").press("Enter");
  await refs.getByText("Keep human notes when a link repeats.").waitFor();
  await refs.getByText("Accepted revision · Estio · revision 4").waitFor();
  await refs.getByText("Original feedback · Estio · revision 1").waitFor();
  await refs.getByText("Subject feature-library · Record decision-record").waitFor();
  await refs.getByText("Subject feature-library · Record feedback-record").waitFor();
  await panel(page).getByText("Open work is unknown.").waitFor();
  await panel(page).getByText("This preview is incomplete.").waitFor();
  assert.equal(await message(page).inputValue(), question);
  assert.equal(await sheet(page).getByRole("group", { name: "Product subject" }).count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  assert.ok(await sheet(page).evaluate(el => el.scrollWidth === el.clientWidth));
  await button(panel(page), "Close preview").press("Enter");
  assert.ok(await button(sheet(page), "Preview guidance").evaluate(el => el === document.activeElement));
  await page.keyboard.press("Tab");
  assert.ok(await sheet(page).evaluate(el => el.contains(document.activeElement)));
  await page.keyboard.press("Shift+Tab");
  assert.ok(await button(sheet(page), "Preview guidance").evaluate(el => el === document.activeElement));
  assert.equal(await count(page), 2);
  await message(page).press("Control+Enter");
  await call(page, 2, "/api/build", { action: "talk", text: question.trim() });
  await reply(page, 2, 503, { error: "Try Send again" });
  await sheet(page).getByText("Try Send again").waitFor();
  assert.equal(await message(page).inputValue(), question);
  await closeTalk(page);
  assert.ok(await opener(page).evaluate(el => el === document.activeElement));
});

test("a confirmed shared process uses only its assigned ID, reviewed revision and chosen edition", async t => {
  const page = await start(t);
  await askProduct(page, process.id);
  await message(page).fill(question);
  await disclose(page);
  await panel(page).getByText("Choose an edition for the Product subject.").waitFor();
  assert.equal(await button(panel(page), "Run preview").isDisabled(), true);
  assert.equal(await count(page), 1);
  await productEdition(page).selectOption("substo");
  await run(page);
  await call(page, 1, memory, request("substo", question, process));
  const base = evidence("substo", process);
  assert.ok("subject" in base);
  const refs = base.scopes[0].accepted[0];
  const shared = { ...refs, kind: "goal", text: "Keep the original imports.", citation: { ...refs.citation, app: "both" },
    feedbackCitation: { ...refs.feedbackCitation, app: "both" } };
  const mixed = ownerBriefingPreview.parse({ ...base, status: "review", reason: "shared-overlap",
    scopes: [{ ...base.scopes[0], omitted: 1 }, { app: "both", accepted: [shared], omitted: 2 }],
    openWork: { status: "review", reason: "withheld", items: [
      { jobId: "pending-job", revision: 2, stage: "proposal" }, { jobId: "queued-job", revision: 3, stage: "queued" },
    ] },
  });
  await reply(page, 1, 200, mixed);
  await panel(page).getByText("Reviewed subject · Refresh library").waitFor();
  await panel(page).getByText("Substo edition guidance").waitFor();
  await panel(page).getByText("Shared guidance", { exact: true }).waitFor();
  await panel(page).getByText("1 accepted item omitted.").waitFor();
  await panel(page).getByText("2 accepted items omitted.").waitFor();
  await panel(page).getByText(/Neither takes priority/).waitFor();
  await panel(page).getByText("Some work references were withheld.").waitFor();
  await panel(page).getByText("Pending proposal · Work reference").press("Enter");
  await panel(page).getByText("Job pending-job").waitFor();
  await panel(page).getByText("Ledger revision 2").waitFor();
  await panel(page).getByText("Queued · Work reference").press("Enter");
  await panel(page).getByText("Ledger revision 3").waitFor();
  await panel(page).getByText(/Release status is unknown/).waitFor();
  assert.equal(await button(panel(page), "Review suggestion in Product").count(), 0);
  assert.equal(await count(page), 2);
});

test("512 UTF-16 units are valid and an 8,000-unit draft needs separate preview text", async t => {
  const page = await start(t, 390);
  await freeDraft(page);
  const exact = " " + "📝".repeat(255) + " ";
  await message(page).fill(exact);
  await run(page);
  await call(page, 1, memory, request("estio", exact));
  await reply(page, 1, 200, unresolved);
  await result(page).waitFor();
  await message(page).fill(exact + " ");
  await panel(page).getByText("Preview accepts up to 512 characters. Your full message is unchanged.").waitFor();
  assert.equal(await result(page).count(), 0);
  assert.equal(await button(panel(page), "Run preview").isDisabled(), true);
  assert.equal(await count(page), 2);
  const long = "L".repeat(7998) + "📝";
  await message(page).fill(long);
  const short = panel(page).getByRole("textbox", { name: "Shorter question for preview only" });
  assert.equal(await short.getAttribute("maxlength"), "512");
  assert.equal(await message(page).getAttribute("maxlength"), "8000");
  await short.fill(question);
  await run(page);
  await call(page, 2, memory, request("estio"));
  await short.fill("Another question");
  await run(page);
  await call(page, 3, memory, request("estio", "Another question"));
  await reply(page, 3, 200, unresolved);
  await panel(page).getByText("Question used for this preview").waitFor();
  await panel(page).getByText("Another question", { exact: true }).last().waitFor();
  await reply(page, 2, 200, evidence("estio", feature, "advisory"));
  assert.equal(await panel(page).getByText("Suggested subject", { exact: false }).count(), 0);
  assert.equal(await message(page).inputValue(), long);
  await button(sheet(page), "Send").press("Enter");
  await call(page, 4, "/api/build", { action: "talk", text: long });
});

test("blank, NUL and unpaired surrogates never request a preview", async t => {
  const page = await start(t);
  await freeDraft(page);
  for (const units of [[32, 32], [65, 0, 66], [65, 0xd800], [65, 0xdc00]]) {
    await message(page).evaluate((element: HTMLTextAreaElement, codeUnits) => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(element, String.fromCharCode(...codeUnits));
      element.dispatchEvent(new Event("input", { bubbles: true }));
    }, units);
    await panel(page).getByText(units[0] === 32 ? "Enter a question to preview guidance." :
      "Correct the preview question before continuing.").waitFor();
    assert.equal(await button(panel(page), "Run preview").isDisabled(), true);
    await run(page);
  }
  assert.equal(await count(page), 1);
});

test("preview rejects mismatched subjects, editions, matches and response bodies", async t => {
  const page = await start(t);
  await askProduct(page);
  await message(page).fill(question);
  await productEdition(page).selectOption("estio");
  await disclose(page);
  const base = evidence("estio");
  assert.ok("subject" in base);
  const values = [
    { ...base, subject: { ...base.subject, name: "Former name" } },
    { ...base, subject: { ...base.subject, revision: 2 } },
    { ...base, subject: { ...base.subject, kind: "process" } },
    { ...base, subject: { ...base.subject, scope: "estio" }, scopes: base.scopes.slice(0, 1) },
    evidence("estio", process), evidence("substo"), evidence("estio", feature, "advisory"),
    { ...base, limits: { ...briefingLimits, evidenceBytes: 8193 } },
    { ...base, extra: "unexpected" }, unresolved,
  ];
  for (const [i, value] of values.entries()) {
    await run(page);
    await call(page, i + 1, memory, request("estio", question, feature));
    await reply(page, i + 1, 200, value);
    await failure(page).waitFor();
    assert.equal(await result(page).count(), 0);
    assert.equal(await message(page).inputValue(), question);
  }
  const index = values.length + 1;
  await run(page);
  await call(page, index, memory, request("estio", question, feature));
  await reply(page, index, 200, { ...unresolved, status: "unavailable", reason: "history-limit" });
  await panel(page).getByText("No partial ranking or guidance is available.").waitFor();
});

test("unresolved and limited results explain uncertainty without disclosing candidates", async t => {
  const page = await start(t);
  await freeDraft(page);
  const cases = [
    ["unknown", "no-match", "No subject matched"],
    ["review", "weak", "The match was weak"],
    ["review", "ambiguous", "The question matched more than one subject"],
    ["review", "identity", "The subject identity needs review"],
    ["unavailable", "identity-limit", "identity limit"],
    ["unavailable", "history-limit", "history reached its lookup limit"],
    ["unavailable", "link-limit", "link limit"],
    ["unavailable", "search-limit", "search limit"],
  ] as const;
  for (const [i, [status, reason, label]] of cases.entries()) {
    await run(page);
    await call(page, i + 1, memory, request("estio"));
    await reply(page, i + 1, 200, ownerBriefingPreview.parse({ ...unresolved, status, reason }));
    await panel(page).getByText(label, { exact: false }).waitFor();
    assert.equal(await panel(page).getByText("Approved guidance").count(), 0);
    assert.equal(await panel(page).getByText("Product reference").count(), 0);
    await panel(page).getByText("Open work is unknown.").waitFor();
  }
});

test("draft edits, edition changes and closing the panel invalidate pending preview results", async t => {
  const page = await start(t);
  await freeDraft(page);
  await run(page);
  await call(page, 1, memory, request("estio"));
  await message(page).fill("New text.");
  await run(page);
  await call(page, 2, memory, request("estio", "New text."));
  await edition(page).selectOption("substo");
  await run(page);
  await call(page, 3, memory, request("substo", "New text."));
  await button(panel(page), "Close preview").press("Enter");
  await disclose(page);
  await edition(page).selectOption("estio");
  for (const [index, app] of [[3, "substo"], [2, "estio"], [1, "estio"]] as const)
    await reply(page, index, 200, evidence(app, feature, "advisory"));
  assert.equal(await result(page).count(), 0);
  assert.equal(await message(page).inputValue(), "New text.");
  assert.equal(await count(page), 4);
});

test("removing a reviewed subject discards its pending result without retrying as free text", async t => {
  const page = await start(t);
  await askProduct(page);
  await message(page).fill(question);
  await productEdition(page).selectOption("estio");
  await disclose(page);
  await run(page);
  await call(page, 1, memory, request("estio", question, feature));
  await productEdition(page).selectOption("substo");
  await run(page);
  await call(page, 2, memory, request("substo", question, feature));
  await button(sheet(page), "Remove subject").press("Enter");
  await edition(page).waitFor();
  await reply(page, 2, 200, evidence("substo"));
  await reply(page, 1, 200, evidence("estio"));
  assert.equal(await result(page).count(), 0);
  assert.equal(await edition(page).inputValue(), "");
  assert.equal(await message(page).inputValue(), question);
  assert.equal(await count(page), 3);
});

test("a projected process without a valid assigned ID cannot request evidence", async t => {
  const invalid = { ...process, id: "process:invalid" };
  const page = await start(t, 1440, [invalid]);
  await askProduct(page, invalid.id);
  await message(page).fill(question);
  await productEdition(page).selectOption("estio");
  await disclose(page);
  await panel(page).getByRole("alert").getByText(/select it again/).waitFor();
  assert.equal(await button(panel(page), "Run preview").isDisabled(), true);
  assert.equal(await count(page), 1);
});

test("a rename invalidates displayed advisory guidance and a pending explicit selection", async t => {
  const page = await start(t);
  await freeDraft(page);
  await run(page);
  await call(page, 1, memory, request("estio"));
  await reply(page, 1, 200, evidence("estio", feature, "advisory"));
  await result(page).waitFor();
  const next = { ...feature, revision: 4, spec: { ...feature.spec, name: "Import saved video" } };
  await page.clock.runFor(15_000);
  await call(page, 2);
  await reply(page, 2, 200, snapshot([next]));
  await panel(page).getByRole("alert").getByText("Product changed. Check the guidance again.").waitFor();
  assert.equal(await result(page).count(), 0);
  await closeTalk(page);
  await askProduct(page);
  await message(page).fill(question);
  await productEdition(page).selectOption("estio");
  await disclose(page);
  await run(page);
  await call(page, 3, memory, { ...request("estio"), selection: { id: feature.id, revision: 4, app: "estio" } });
  await page.clock.runFor(15_000);
  await call(page, 4);
  await reply(page, 4, 200, snapshot([{ ...next, revision: 5 }]));
  await panel(page).getByRole("alert").getByText(/select it again/).waitFor();
  const old = evidence("estio");
  assert.ok("subject" in old);
  await reply(page, 3, 200, { ...old, subject: { ...old.subject, revision: 4, name: next.spec.name } });
  assert.equal(await result(page).count(), 0);
  assert.equal(await message(page).inputValue(), question);
  assert.equal(await count(page), 5);
});

test("server conflicts refresh Product and retain the draft until the owner reselects", async t => {
  const page = await start(t);
  await askProduct(page);
  await message(page).fill(question);
  const model = sheet(page).getByLabel("Model for this conversation");
  await model.selectOption("reviewer");
  await productEdition(page).selectOption("estio");
  await disclose(page);
  await run(page);
  await call(page, 1, memory, request("estio", question, feature));
  await reply(page, 1, 409, { error: "Product memory conflict" });
  await call(page, 2);
  await reply(page, 2, 200, snapshot());
  await panel(page).getByRole("alert").getByText(/select it again/).waitFor();
  assert.equal(await button(sheet(page), "Send").isEnabled(), true);
  await productEdition(page).selectOption("substo");
  assert.equal(await button(panel(page), "Run preview").isDisabled(), true);
  await button(panel(page), "Review subject in Product").press("Enter");
  await call(page, 3);
  const next = { ...feature, revision: 4, spec: { ...feature.spec, name: "Import saved video" } };
  await reply(page, 3, 200, snapshot([next]));
  await call(page, 4, "/api/build/product-link", { hash: "#!subject/feature-library" });
  await reply(page, 4, 200, { kind: "subject", id: feature.id, primaryArea: "Studio" });
  await button(page, "Return to draft").waitFor();
  await askProduct(page);
  assert.equal(await message(page).inputValue(), question);
  assert.equal(await model.inputValue(), "reviewer");
  await productEdition(page).selectOption("estio");
  await disclose(page);
  await run(page);
  await call(page, 5, memory, { ...request("estio"), selection: { id: feature.id, revision: 4, app: "estio" } });
});

test("a suggestion opens Product on request and the returned draft is still unbound", async t => {
  const page = await start(t);
  await freeDraft(page);
  await message(page).evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(2, 9));
  await run(page);
  await call(page, 1, memory, request("estio"));
  await reply(page, 1, 200, evidence("estio", feature, "advisory"));
  await button(panel(page), "Review suggestion in Product").press("Enter");
  await call(page, 2);
  await reply(page, 2, 200, snapshot());
  await call(page, 3, "/api/build/product-link", { hash: "#!subject/feature-library" });
  await reply(page, 3, 200, { kind: "subject", id: feature.id, primaryArea: "Studio" });
  await button(page, "Return to draft").press("Enter");
  await page.clock.runFor(50);
  assert.equal(await message(page).inputValue(), question);
  assert.deepEqual(await message(page).evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd]), [2, 9]);
  assert.equal(await sheet(page).getByRole("group", { name: "Product subject" }).count(), 0);
  await closeTalk(page);
  assert.ok(await opener(page).evaluate(el => el === document.activeElement));
  assert.equal(await count(page), 4);
});

test("400 requires corrected input and failures discard all preview evidence", async t => {
  const page = await start(t);
  await freeDraft(page);
  const value = evidence("estio", feature, "advisory");
  await run(page);
  await call(page, 1, memory, request("estio"));
  await reply(page, 1, 200, value);
  await result(page).waitFor();
  await run(page);
  await call(page, 2, memory, request("estio"));
  await reply(page, 2, 400, { error: "Invalid product memory request" });
  await panel(page).getByRole("alert").getByText(/Check the question and edition/).waitFor();
  assert.equal(await result(page).count(), 0);
  await run(page);
  assert.equal(await count(page), 3);
  const updated = "Edited preview question.";
  await message(page).fill(updated);
  for (const [i, finish] of [
    (index: number) => reply(page, index, 503, { error: "Product memory unavailable" }),
    (index: number) => reply(page, index, 201, value),
    (index: number) => reply(page, index, 200, "{", true),
    (index: number) => page.evaluate(index => window.dearBuildFixture.disconnect(index), index),
  ].entries()) {
    await run(page);
    await call(page, i + 3, memory, request("estio", updated));
    await finish(i + 3);
    await failure(page).waitFor();
    assert.equal(await result(page).count(), 0);
    assert.equal(await message(page).inputValue(), updated);
  }
});

test("an obsolete Product disable response closes Talk preview and clears Product memory", async t => {
  const page = await start(t);
  await row(page).locator("button[aria-controls^=detail-]").press("Enter");
  await button(row(page), "Decisions and feedback").press("Enter");
  await button(row(page), "Estio").press("Enter");
  await call(page, 1, memory, { action: "read", target: { subjectId: feature.id, kind: "feature", nodeRevision: 3, app: "estio" }, afterPosition: 0 });
  await freeDraft(page);
  await run(page);
  await call(page, 2, memory, request("estio"));
  await reply(page, 1, 404, { error: "Product memory disabled" });
  await sheet(page).getByText("Guidance preview is unavailable.").waitFor();
  await reply(page, 2, 200, evidence("estio", feature, "advisory"));
  assert.equal(await panel(page).count(), 0);
  assert.equal(await message(page).inputValue(), question);
  assert.equal(await button(sheet(page), "Send").isEnabled(), true);
  await closeTalk(page);
  assert.equal(await button(row(page), "Decisions and feedback").count(), 0);
  assert.equal(await button(row(page), "Product overview").count(), 0);
  assert.equal(await count(page), 3);
});

test("a late preview disable response closes an open Product history and removes its draft", async t => {
  const page = await start(t);
  await freeDraft(page);
  await run(page);
  await call(page, 1, memory, request("estio"));
  await closeTalk(page);
  await row(page).locator("button[aria-controls^=detail-]").press("Enter");
  await button(row(page), "Decisions and feedback").press("Enter");
  await button(row(page), "Estio").press("Enter");
  const target = { subjectId: feature.id, kind: "feature", nodeRevision: 3, app: "estio" };
  await call(page, 2, memory, { action: "read", target, afterPosition: 0 });
  await reply(page, 2, 200, { target, items: [], related: [], nextPosition: null });
  const words = page.getByRole("textbox", { name: "Your exact words" });
  await words.fill("Private Product draft");
  await reply(page, 1, 404, { error: "Product memory disabled" });
  await page.getByText("Decisions and feedback are unavailable.").waitFor();
  assert.equal(await words.count(), 0);
  await opener(page).press("Enter");
  await message(page).fill(question);
  assert.equal(await button(sheet(page), "Preview guidance").count(), 0);
  assert.equal(await button(sheet(page), "Send").isEnabled(), true);
  assert.equal(await count(page), 3);
});

for (const status of [401, 403]) test(`a late ${status} from preview clears a newer Talk draft and Product`, async t => {
  const page = await start(t);
  await freeDraft(page);
  await run(page);
  await call(page, 1, memory, request("estio"));
  await closeTalk(page);
  await opener(page).press("Enter");
  await message(page).fill("Private newer draft");
  await reply(page, 1, status, { error: "Raw denial" });
  await denied(page);
  await pollingStopped(page, 2);
});
