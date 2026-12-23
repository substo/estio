import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { BuildForbidden } from "@/lib/build/project-access";
import { routingClarification } from "@/lib/build/routing-clarification-api";
import { importVideo, preserveNotes } from "@/lib/build/test-fixtures/library-routing.test.data";
import type {} from "./routing-clarification.test.fixture";
import { call, denied, open, reply } from "./offline-browser";
import { draft, filing, keep, routingOwner, warn } from "./routing-choice-journey.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const memory = "POST /api/build/product-memory";
const { eventId, comment, goal } = preserveNotes;
const preview = (classificationRevision: number) => ({ action: "preview-review-note-routing", eventId, classificationRevision });
type Owner = Awaited<ReturnType<typeof routingOwner>>;

async function visit(t: TestContext, owner: Owner, width: number) {
  const { createRoutingClarification } = await import("@/lib/build/routing-outcome-choice");
  const { page } = await open(t, { width, search: "?routing-fixture" });
  const dialog = page.getByRole("dialog", { name: "Saved comments" });
  const delivery = dialog.getByRole("region", { name: "Delivery check" });
  const question = delivery.getByRole("region", { name: "Which result do you want?" });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const press = (name: string) => button(name).press("Enter");
  const input = dialog.getByRole("textbox", { name: "Intended result (optional)" });
  let http = 0, adapter = 0, instance = 0;

  async function next(route: typeof memory | typeof filing, expected: object) {
    const i = http++;
    await call(page, i, route.slice(5), expected);
    const request = await page.evaluate(i => {
      const { method, url, headers, body } = window.dearBuildFixture.calls[i];
      return { method, url, headers, body };
    }, i);
    const response = await owner.dispatch(route, request, 200);
    await reply(page, i, 200, response.text, true);
    return response.output;
  }

  async function check(revision: number, target: { id: string; revision: number }, label = "Refresh delivery") {
    await press(label);
    const data = await next(memory, { action: "read-review-note-routing", eventId });
    const evidence = revision === 4 ? { state: "possible-send", sequence: 1, classificationRevision: 3, relation: "superseded" }
      : { state: "unknown", reason: "held" };
    assert.deepEqual(data, { eventId, current: { revision, disposition: "request",
      target: { id: target.id, revision: target.revision, comparison: "matched" } }, delivery: evidence });
    await delivery.getByText(`Change ${revision} · Request`).waitFor();
    return evidence;
  }

  async function receive() {
    const index = adapter++;
    await page.waitForFunction(i => window.routingFixture.calls.length > i, index);
    const actual = await page.evaluate(i => window.routingFixture.calls[i], index);
    const respond = (value: unknown, status?: number) =>
      page.evaluate(({ index, value, status }) => window.routingFixture.reply(index, value, status), { index, value, status });
    return { actual, respond };
  }

  async function compare(revision: 1 | 3) {
    const id = instance++;
    const reader = createRoutingClarification(owner.issue(revision));
    await press("Preview routing");
    const { actual, respond } = await receive();
    assert.deepEqual(actual, { instance: id, request: preview(revision) });
    const before = owner.probes.length;
    const result = await reader.compare(actual.request, owner.entry);
    assert.ok(result && typeof result !== "string" && result.advice === "outcome");
    assert.deepEqual(routingClarification.parse(result), result);
    assert.deepEqual(result.choices.map(c => c.purpose).sort(), [keep, warn].sort());
    assert.equal(owner.probes.length, before + 2);
    await respond(result);
    await question.waitFor();
    assert.deepEqual((await question.getByRole("button").allTextContents()).sort(), [keep, warn].sort());
    assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth), true);
    assert.equal(await delivery.getByText("Selected purpose").count(), 0);
    const markup = await delivery.innerHTML();
    for (const text of [comment, goal, draft, "Private", "Send now", "private-", "keep-notes", "warn-duplicate",
      ...result.choices.map(c => c.choice)]) assert.ok(!markup.includes(text));
    await quiet();

    return async (purpose: string) => {
      const selected = result.choices.find(c => c.purpose === purpose)!;
      await question.getByRole("button", { name: purpose, exact: true }).press("Space");
      const { actual, respond } = await receive();
      assert.deepEqual(actual, { instance: id, request: preview(revision), answer: { choice: selected.choice } });
      await question.waitFor({ state: "detached" });
      try {
        const advice = await reader.choose(actual.request, owner.entry, actual.answer);
        await respond(advice);
        return advice;
      } catch (error) {
        if (!(error instanceof BuildForbidden)) throw error;
        await respond(undefined, 403);
        return "denied";
      }
    };
  }

  async function quiet() {
    assert.deepEqual(await page.evaluate(() => [window.dearBuildFixture.calls.length, window.routingFixture.calls.length,
      localStorage.length, sessionStorage.length]), [http, adapter, 0, 0]);
    owner.verifyProbes();
  }

  async function reviewDraft() {
    await press("Review filing");
    await next(filing, { action: "review", compare: true, eventId });
    await input.waitFor();
    return input;
  }

  await press("Saved comments");
  await next(memory, { action: "recent-review-notes" });
  await dialog.getByRole("button", { name: /^Library page/ }).press("Enter");
  await next(memory, { action: "read-review-note", eventId });
  for (const text of [comment, goal]) await dialog.getByText(text, { exact: true }).waitFor();
  return { page, delivery, question, button, press, next, compare, check, quiet, reviewDraft };
}

test("Saved comments checks one owner's choice against current filing, access and prior delivery", {
  skip: !bin, timeout: 90000,
}, async t => {
  const owner = await routingOwner(t, bin!);
  const { snapshot, setAccess, probes, search } = owner;
  const initial = snapshot();
  const desktop = await visit(t, owner, 1440);
  await (await desktop.reviewDraft()).fill(draft);
  await desktop.press("Back to features");
  await desktop.check(1, importVideo, "Check delivery");
  const choose = await desktop.compare(1);
  assert.equal(snapshot(), initial);
  // The chosen purpose differs from what the original comment appears to ask for.
  assert.deepEqual(await choose(warn), { advice: "suggest", purpose: warn });
  await desktop.delivery.getByText(/One open discussion matches/).waitFor();
  await desktop.delivery.getByText(warn, { exact: true }).waitFor();
  assert.equal(await desktop.delivery.getByText(keep).count(), 0);
  await desktop.delivery.getByText(/No attempt is recorded/).waitFor();
  assert.equal(probes.length, 4);
  await desktop.quiet();
  assert.equal(snapshot(), initial);
  assert.equal(await (await desktop.reviewDraft()).inputValue(), draft);
  await desktop.press("Back to features");
  await desktop.check(1, importVideo);
  const deniedChoice = await desktop.compare(1);
  assert.equal(snapshot(), initial);

  await setAccess(false);
  const revoked = snapshot();
  assert.equal(await deniedChoice(keep), "denied");
  await denied(desktop.page);
  const body = await desktop.page.locator("body").innerHTML();
  for (const text of [comment, goal, draft, keep, warn]) assert.ok(!body.includes(text));
  await desktop.quiet();
  assert.equal(probes.length, 6);
  assert.equal(snapshot(), revoked);

  await setAccess(true);
  const restored = snapshot();
  const phone = await visit(t, owner, 390);
  await phone.check(1, importVideo, "Check delivery");
  const outdated = await phone.compare(1);
  assert.equal(snapshot(), restored);
  await owner.correct(1, search.id);
  const corrected = snapshot();
  assert.notEqual(corrected, restored);
  assert.equal(await outdated(keep), "changed");
  await phone.delivery.getByRole("alert").filter({ hasText: /Review the filing and refresh delivery/ }).waitFor();
  assert.equal(await phone.button("Preview routing").isDisabled(), true);
  assert.equal(await phone.delivery.getByText("Selected purpose").count(), 0);
  assert.equal(probes.length, 8);
  await phone.check(2, search);
  assert.equal(snapshot(), corrected);

  await owner.correct(2, importVideo.id);
  const refiled = snapshot();
  await phone.check(3, importVideo);
  const pending = await phone.compare(3);
  assert.equal(snapshot(), refiled);
  await owner.uncertain();
  const outstanding = snapshot();
  assert.notEqual(outstanding, refiled);
  assert.deepEqual(await pending(warn), { advice: "delivery" });
  assert.deepEqual(await phone.next(memory, preview(3)), { eventId, classificationRevision: 3, advice: "delivery",
    delivery: { state: "possible-send", sequence: 1, classificationRevision: 3, relation: "current" } });
  await phone.delivery.getByText(/applies to classification 3.*may have been sent/).waitFor();
  await phone.delivery.getByText(/A correction cannot cancel an earlier attempt/).waitFor();
  assert.equal(await phone.delivery.getByText("Selected purpose").count(), 0);
  assert.equal(snapshot(), outstanding);

  await owner.correct(3, search.id);
  const final = snapshot();
  const historical = await phone.check(4, search);
  await phone.press("Preview routing");
  assert.deepEqual(await phone.next(memory, preview(4)), { eventId, classificationRevision: 4, advice: "delivery", delivery: historical });
  await phone.delivery.getByText(/applies only to earlier classification 3.*may have been sent/).waitFor();
  await phone.delivery.getByText(/A correction cannot cancel an earlier attempt/).waitFor();
  assert.equal(await phone.question.count(), 0);
  assert.equal(probes.length, 10);
  await phone.quiet();
  assert.equal(snapshot(), final);
});
