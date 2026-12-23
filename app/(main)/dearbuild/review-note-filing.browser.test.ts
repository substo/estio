import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { RecentReviewNotes } from "@/lib/build/review-history-api";
import type { LibraryAssociationReview } from "@/lib/build/review-note-association-api";
import { importVideo, note, search } from "./compare-owner-journey.test.fixture";
import { call, denied, open, pollingStopped, reply } from "./offline-browser";

const { eventId } = note;
const otherEvent = "abcdef01-2345-4678-9abc-000000000009";
const url = "/api/build/review-note-association";
const memory = "/api/build/product-memory";
const otherRecordedAt = "2026-12-20T12:00:00.123Z";
const recordedAt = "2026-12-20T13:00:00.123Z";
const target = { id: importVideo.id, revision: 1 };
const read = { action: "review", compare: true, eventId };
const history = { action: "history", eventId };
const routing = { action: "read-review-note-routing", eventId };
const preview = (classificationRevision: number) => ({ action: "preview-review-note-routing", eventId, classificationRevision });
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

async function start(t: TestContext, width = 1440, twoNotes = false) {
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
    const items: RecentReviewNotes["items"] = [{ eventId, recordedAt, kind: "element", placementKey: note.selection.placement.key }];
    if (twoNotes) items.push({ eventId: otherEvent, recordedAt: otherRecordedAt, kind: "element",
      placementKey: note.selection.placement.key });
    await reply(page, index, 200, { items, partial: false });
    await dialog.getByRole("button", { name: /Add source in the Library header/ }).first().press("Enter");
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

const unknownDelivery = { state: "unknown", reason: "held" } as const;
const currentRequest = { revision: 1, disposition: "request",
  target: { ...target, comparison: "matched" } } as const;
const possibleSend = { state: "possible-send", classificationRevision: 1, relation: "current", sequence: 1 } as const;

for (const width of [390, 1440]) test(`checks delivery by keyboard with filing disabled at ${width}px`, async t => {
  const { page, button, press, dialog, count } = await start(t, width);
  const delivery = dialog.getByRole("region", { name: "Delivery check" });
  await press("Review filing");
  await call(page, 3, url, read);
  await reply(page, 3, 404, { error: "Review note filing disabled" });
  const disabled = dialog.getByText(/Filing and correction history are disabled/);
  await disabled.waitFor();
  await page.waitForFunction(() => document.activeElement?.textContent?.includes("Filing and correction history are disabled"));
  await page.keyboard.press("Tab");
  assert.equal(await button("Check delivery").evaluate(el => el === document.activeElement), true);
  assert.equal(await count(), 4);
  await page.keyboard.press("Enter");
  await call(page, 4, memory, routing);
  const request = await page.evaluate(() => {
    const { body, headers } = window.dearBuildFixture.calls[4];
    return { body, headers };
  });
  assert.deepEqual(request, { body: JSON.stringify(routing), headers: { "content-type": "application/json" } });
  await delivery.getByText("Checking delivery…").waitFor();
  await reply(page, 4, 200, { eventId, current: null, delivery: unknownDelivery });
  await delivery.getByText("Unfiled · No changes yet").waitFor();
  await delivery.getByText("Routing is on hold. No attempt is recorded. Delivery is unknown.").waitFor();
  assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth), true);
  assert.equal(await delivery.evaluate(el => el.scrollWidth <= el.clientWidth), true);
  assert.equal(await button("Hide delivery check").getAttribute("aria-expanded"), "true");
  await page.keyboard.press("Tab");
  assert.equal(await button("Preview routing").evaluate(el => el === document.activeElement), true);
  await page.keyboard.press("Enter");
  await call(page, 5, memory, preview(0));
  assert.deepEqual(await page.evaluate(() => {
    const { headers, cache, mode, redirect } = window.dearBuildFixture.calls[5];
    return { headers, cache, mode, redirect };
  }), { headers: { "content-type": "application/json" }, cache: "no-store", mode: "same-origin", redirect: "error" });
  assert.equal(await button("Preview routing").isDisabled(), true);
  await page.keyboard.press("Enter");
  await delivery.getByText("Checking routing advice…").waitFor();
  await reply(page, 5, 200, { eventId, classificationRevision: 0, advice: "unfiled", delivery: unknownDelivery });
  await delivery.getByText("Which feature does this comment concern?").waitFor();
  assert.equal(await button("Preview routing").evaluate(el => el === document.activeElement), true);
  assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth), true);
  assert.equal(await delivery.evaluate(el => el.scrollWidth <= el.clientWidth), true);
  await page.keyboard.press("Tab");
  assert.equal(await button("Refresh delivery").evaluate(el => el === document.activeElement), true);
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Space");
  await delivery.waitFor({ state: "detached" });
  assert.equal(await button("Check delivery").evaluate(el => el === document.activeElement), true);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await page.clock.runFor(50);
  assert.equal(await button("Saved comments").evaluate(el => el === document.activeElement), true);
  assert.equal(await count(), 6);
});

for(const width of [390,1440]) test(`inspect a receipt after a corrected filing without new work at ${width}px`,async t=>{
  const {page,press,dialog,count,button}=await start(t,width);
  const delivery={...possibleSend,state:"confirmed",sequence:2,relation:"superseded"};
  const result={eventId,current:{...currentRequest,revision:2},delivery};
  const row={classificationRevision:1,attemptedAt:recordedAt,receivedAt:recordedAt};
  const attempts=[{...row,sequence:2,state:"confirmed"},{...row,sequence:1,state:"verified-rejection"}];
  await press("Check delivery");
  await call(page,3,memory,routing);
  await reply(page,3,200,result);
  await press("Show delivery history");
  await call(page,4,memory,{...routing,includeAttempts:true});
  await reply(page,4,200,{...result,attempts});
  const list=dialog.getByRole("list",{name:"Delivery attempts, newest first"});
  await list.waitFor({timeout:4000});
  assert.equal(await dialog.getByRole("heading",{name:"Delivery history"}).evaluate(el=>el===document.activeElement),true);
  const items=list.getByRole("listitem");
  assert.equal(await items.count(),2);
  assert.match(await items.first().innerText(),/Attempt 2 · Filing change 1 · Earlier filing[\s\S]*Confirmed/);
  assert.match(await items.last().innerText(),/Attempt 1 · Filing change 1 · Earlier filing[\s\S]*Rejected/);
  assert.equal(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth),true);
  await press("Preview routing");
  await call(page,5,memory,preview(2));
  await reply(page,5,200,{eventId,classificationRevision:2,advice:"delivery",delivery});
  await button("Show delivery history").waitFor({timeout:4000});
  assert.equal(await list.count(),0);
  await press("Show delivery history");
  await call(page,6,memory,{...routing,includeAttempts:true});
  await reply(page,6,200,{...result,attempts:[attempts[0]]});
  await page.clock.runFor(50);
  assert.equal(await list.count(),0);
  assert.equal(await count(),7);
});

test("delivery scopes names, drops older checks at the same revision and rejects invalid evidence", async t => {
  const { page, press, dialog, count } = await start(t, 390);
  const delivery = dialog.getByRole("region", { name: "Delivery check" });
  await press("Compare features");
  await call(page, 3, memory, { action: "suggest-review-note-features", eventId });
  await reply(page, 3, 200, choices);
  await dialog.getByText(importVideo.purpose).waitFor();
  await press("Check delivery");
  await call(page, 4, memory, routing);
  await press("Refresh delivery");
  await call(page, 5, memory, routing);
  const result = { eventId, current: currentRequest, delivery: { ...possibleSend, state: "confirmed" } };
  await reply(page, 5, 200, result);
  await delivery.getByText("Import video · Product revision 1").waitFor();
  await delivery.getByText(/Delivery was confirmed/).waitFor();
  await reply(page, 4, 200, { ...result, delivery: possibleSend });
  await page.clock.runFor(50);
  assert.equal(await delivery.getByText(/may have been sent/).count(), 0);

  const check = async (index: number, status: number, value: unknown, text: string | RegExp) => {
    await press("Refresh delivery");
    await call(page, index, memory, routing);
    await reply(page, index, status, value);
    await delivery.getByText(text).waitFor();
  };
  await check(6, 200, { ...result, current: { ...currentRequest, revision: 2,
    target: { ...currentRequest.target, revision: 2 } }, delivery: { state: "unknown", reason: "inconsistent" } },
  "The routing records disagree. Delivery is unknown.");
  assert.equal(await delivery.getByText(`${target.id} · Product revision 2`).count(), 1);
  assert.equal(await delivery.getByText(/Import video/).count(), 0);
  await check(7, 200, { ...result, current: { ...currentRequest, revision: 2,
    target: { ...currentRequest.target, comparison: "stale" } }, delivery: { ...possibleSend, relation: "superseded" } },
  /applies only to earlier classification 1.*may have been sent/);
  assert.equal(await delivery.getByText(/feature comparison changed/).count(), 1);
  assert.equal(await delivery.getByText(/Import video/).count(), 0);
  const unavailable = /Couldn’t check delivery/;
  for (const [i, [status, value]] of ([
    [200, result], // Below the highest reviewed classification.
    [200, { ...result, eventId: otherEvent }],
    [200, { ...result, current: { ...currentRequest, revision: 2 }, delivery: { ...possibleSend, threadId: "Private link" } }],
    [200, { ...result, current: { ...currentRequest, revision: 2, target: null }, delivery: possibleSend }],
    [201, { eventId, current: { ...currentRequest, revision: 2 }, delivery: unknownDelivery }],
    [503, { error: "Private error" }],
  ] as const).entries()) {
    await check(i + 8, status, value, unavailable);
    assert.equal(await delivery.getByText(/Current assignment|Delivery evidence|Private/).count(), 0);
  }
  await check(14, 409, { error: "Product memory conflict" }, /A change was in progress/);
  await dialog.getByText(/Product changed/).waitFor();
  assert.equal(await dialog.getByText(importVideo.purpose).count(), 0);
  await check(15, 400, { error: "Invalid product memory request" }, /Reopen this comment/);
  assert.equal(await delivery.getByRole("button", { name: "Refresh delivery" }).count(), 0);
  assert.equal(await count(), 16);
});

test("filing conflicts and late receipts require a fresh delivery check without losing recovery", async t => {
  const { page, press, dialog, panel, why, button, review, count } = await start(t);
  const delivery = dialog.getByRole("region", { name: "Delivery check" });
  const reason = "  Keep these exact words.\n ";
  const removal = (revision: number) => ({ ...snapshot(revision).options[2], eventId, disposition: "undecided", reason });
  await press("Check delivery");
  await call(page, 3, memory, routing);
  await review(4, snapshot(1));
  await reply(page, 3, 200, { eventId, current: currentRequest, delivery: possibleSend });
  await panel.getByRole("radio", { name: "Remove assignment" }).check();
  await panel.getByRole("radio", { name: /^Undecided/ }).check();
  await why.fill(reason);
  await press("Confirm removal");
  await call(page, 5, url, removal(1));
  await reply(page, 5, 409, { error: "Review note association conflict" });
  await panel.getByText(/filing or features changed/).waitFor();
  await press("Back to features");
  await delivery.getByText(/Refresh delivery to check the latest assignment/).waitFor();
  assert.equal(await delivery.getByText(/may have been sent/).count(), 0);
  assert.equal(await count(), 6);

  await review(6, snapshot(1));
  await why.waitFor();
  assert.equal(await why.inputValue(), reason);
  await panel.getByRole("radio", { name: "Remove assignment" }).check();
  await panel.getByRole("radio", { name: /^Undecided/ }).check();
  await press("Confirm removal");
  const command = removal(1);
  await call(page, 7, url, command);
  await press("Back to features");
  assert.equal(await button("Refresh delivery").isDisabled(), true);
  assert.equal(await count(), 8);
  const receipt = { status: "saved", revision: 2, changeId: command.changeId, eventId, recordedAt };
  await reply(page, 7, 200, receipt);
  await page.waitForFunction(() => [...document.querySelectorAll("button")]
    .some(el => el.textContent === "Refresh delivery" && el.getAttribute("aria-disabled") === "false"));
  await press("Refresh delivery");
  await call(page, 8, memory, routing);
  await reply(page, 8, 200, { eventId, current: currentRequest, delivery: possibleSend });
  await delivery.getByText(/Couldn’t check delivery/).waitFor();
  await press("Refresh delivery");
  await call(page, 9, memory, routing);
  await reply(page, 9, 200, { eventId, current: { revision: 2, disposition: "undecided", target: null },
    delivery: { ...possibleSend, relation: "superseded", state: "confirmed" } });
  await delivery.getByText("Unfiled · Assignment removed").waitFor();
  await delivery.getByText(/applies only to earlier classification 1.*Delivery was confirmed/).waitFor();
  await press("Preview routing");
  await call(page, 10, memory, preview(2));
  await reply(page, 10, 200, { eventId, classificationRevision: 2, advice: "delivery",
    delivery: { ...possibleSend, relation: "superseded", state: "confirmed" } });
  await delivery.getByText(/Check the delivery evidence first/).waitFor();
  assert.equal(await delivery.getByRole("link").count(), 0);
  for (const text of [note.comment, note.goal]) assert.equal(await dialog.getByText(text.trim()).textContent(), text);

  await review(11, snapshot(2));
  assert.equal(await dialog.getByText("Routing advice", { exact: true }).count(), 0);
  await press("Retry same change");
  await call(page, 12, url, command);
  assert.equal(await page.evaluate(() => window.dearBuildFixture.calls[7].body === window.dearBuildFixture.calls[12].body), true);
  await reply(page, 12, 200, receipt);
  await call(page, 13, url, read);
  await reply(page, 13, 200, snapshot(2));
  await panel.getByText(/Assignment removed/).waitFor();
  await press("Back to features");
  await delivery.getByText(/Refresh delivery to check the latest assignment/).waitFor();
  assert.equal(await delivery.getByText(/Delivery was confirmed/).count(), 0);
  assert.equal(await count(), 14);
});

test("routing advice uses the response’s own delivery evidence and requires a fresh check after a correction", async t => {
  const { page, press, dialog, button, review, why, count } = await start(t, 390);
  const delivery = dialog.getByRole("region", { name: "Delivery check" });
  const idea = { ...currentRequest, disposition: "idea" };
  const result = (classificationRevision: number, advice: string) =>
    ({ eventId, classificationRevision, advice, delivery: unknownDelivery });
  await review(3, snapshot(1));
  await why.fill("Unsent reason");
  await press("Back to features");
  await press("Check delivery");
  await call(page, 4, memory, routing);
  await reply(page, 4, 200, { eventId, current: idea, delivery: unknownDelivery });
  await delivery.getByText("Change 1 · Idea").waitFor();
  await press("Preview routing");
  await call(page, 5, memory, preview(1));
  await reply(page, 5, 200, result(1, "idea"));
  await delivery.getByText("You filed this as an idea. It requests no work.").waitFor();
  await press("Preview routing");
  await call(page, 6, memory, preview(1));
  await delivery.getByText("Checking routing advice…").waitFor();
  assert.equal(await delivery.getByText(/You filed this as an idea/).count(), 0);
  await reply(page, 6, 409, { error: "Product memory conflict" });
  await delivery.getByRole("alert").filter({ hasText: /Refresh delivery/ }).waitFor();
  assert.equal(await button("Preview routing").isDisabled(), true);
  await button("Preview routing").press("Enter");
  assert.equal(await count(), 7);
  await press("Refresh delivery");
  await call(page, 7, memory, routing);
  await reply(page, 7, 200, { eventId, current: { ...currentRequest, revision: 2 }, delivery: unknownDelivery });
  await delivery.getByText("Change 2 · Request").waitFor();
  await press("Preview routing");
  await call(page, 8, memory, preview(2));
  await reply(page, 8, 200, result(2, "incomplete"));
  await delivery.getByText(/cannot verify all open work/).waitFor();

  await press("Preview routing");
  await call(page, 9, memory, preview(2));
  await reply(page, 9, 200, { ...result(2, "delivery"), delivery: { ...possibleSend, relation: "superseded", state: "confirmed" } });
  await delivery.getByText(/Check the delivery evidence first/).waitFor();
  await delivery.getByText(/earlier classification 1.*Delivery was confirmed/).waitFor();
  assert.deepEqual(await delivery.locator("dt").allTextContents(),
    ["Current assignment at last check", "Routing advice", "Delivery evidence"]);
  assert.equal(await delivery.getByText(/Routing is on hold/).count(), 0);
  assert.equal(await delivery.getByRole("link").count(), 0);
  assert.deepEqual(await delivery.getByRole("button").allTextContents(), ["Show delivery history", "Refresh delivery"]);
  await review(10, snapshot(2));
  assert.equal(await why.inputValue(), "Unsent reason");
  await press("Refresh filing");
  await call(page, 11, url, read);
  await press("Back to features");
  await delivery.getByText(/Refresh delivery to check the latest assignment/).waitFor();
  assert.equal(await button("Refresh delivery").isDisabled(), true);
  assert.equal(await button("Preview routing").isDisabled(), true);
  assert.equal(await delivery.getByText(/Routing advice|Delivery was confirmed/).count(), 0);
  await reply(page, 11, 200, snapshot(2));
  await page.waitForFunction(() => [...document.querySelectorAll("button")]
    .some(el => el.textContent === "Refresh delivery" && el.getAttribute("aria-disabled") === "false"));
  assert.equal(await count(), 12);
});

test("routing preview requires a matching strict reply and drops obsolete advice after close", async t => {
  const { page, press, dialog, button, count } = await start(t);
  const delivery = dialog.getByRole("region", { name: "Delivery check" });
  const data = { eventId, classificationRevision: 1, advice: "incomplete", delivery: unknownDelivery };
  async function check(index: number, opener = "Refresh delivery") {
    await press(opener);
    await call(page, index, memory, routing);
    await reply(page, index, 200, { eventId, current: currentRequest, delivery: unknownDelivery });
    await delivery.getByText("Change 1 · Request").waitFor();
    await press("Preview routing");
    await call(page, index + 1, memory, preview(1));
  }
  await check(3, "Check delivery");
  await press("Hide delivery check");
  await reply(page, 4, 200, data);
  await delivery.waitFor({ state: "detached" });
  assert.equal(await button("Preview routing").count(), 0);
  let index = 5;
  for (const [status, response] of [
    [200, { ...data, classificationRevision: 2 }],
    [200, { ...data, eventId: otherEvent }],
    [200, { ...data, advice: "suggest" }],
    [200, { ...data, destination: "Private internal link" }],
    [400, { error: "Private invalid input" }],
    [503, { error: "Private unavailable" }],
  ] as const) {
    await check(index, index === 5 ? "Check delivery" : "Refresh delivery");
    await reply(page, index + 1, status, response);
    await delivery.getByRole("alert").filter({ hasText: /Refresh delivery before trying again/ }).waitFor();
    assert.equal(await button("Preview routing").isDisabled(), true);
    assert.equal(await delivery.getByText(/cannot verify|Private|Delivery evidence/).count(), 0);
    index += 2;
  }
  await check(index);
  await reply(page, index + 1, 200, null);
  await dialog.getByText("This saved comment is unavailable.").waitFor();
  assert.equal(await dialog.getByText(note.comment.trim()).count(), 0);
  assert.equal(await button("Back to recent comments").evaluate(el => el === document.activeElement), true);
  assert.equal(await count(), index + 2);
});

for (const status of [403, 404]) test(`late routing preview status ${status} clears the private view`, async t => {
  const { page, press, dialog, button } = await start(t);
  await press("Check delivery");
  await call(page, 3, memory, routing);
  await reply(page, 3, 200, { eventId, current: currentRequest, delivery: unknownDelivery });
  await dialog.getByText("Change 1 · Request").waitFor();
  await press("Preview routing");
  await call(page, 4, memory, preview(1));
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await reply(page, 4, status, "Private late response", true);
  if (status === 403) {
    await denied(page);
    await pollingStopped(page, 5);
  } else {
    await page.getByText("Saved comments are unavailable.").waitFor();
    assert.equal(await button("Saved comments").isDisabled(), true);
  }
  assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length]), [0, 0]);
});

test("close and selection changes drop old delivery data, and null clears the selected note", async t => {
  const { page, press, dialog, count } = await start(t, 390, true);
  await press("Check delivery");
  await call(page, 3, memory, routing);
  await press("Hide delivery check");
  await press("Check delivery");
  await call(page, 4, memory, routing);
  await reply(page, 3, 200, { eventId, current: currentRequest, delivery: possibleSend });
  await dialog.getByText("Checking delivery…").waitFor();
  await press("Back to recent comments");
  await dialog.getByRole("button", { name: /Add source in the Library header/ }).last().press("Enter");
  await call(page, 5, memory, { action: "read-review-note", eventId: otherEvent });
  await reply(page, 5, 200, { ...note, eventId: otherEvent, recordedAt: otherRecordedAt, comment: "The second original",
    origin: "https://estio.co", edition: "estio", environment: "production",
    release: { revision: "a".repeat(40), buildId: "historical-build" } });
  await dialog.getByText("The second original").waitFor();
  await press("Check delivery");
  await call(page, 6, memory, { ...routing, eventId: otherEvent });
  await reply(page, 4, 200, { eventId, current: currentRequest, delivery: possibleSend });
  await reply(page, 6, 200, null);
  await dialog.getByText("This saved comment is unavailable.").waitFor();
  assert.doesNotMatch(await dialog.innerText(), /may have been sent|The second original|Delivery evidence/);
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Back to recent comments");
  assert.equal(await count(), 7);
});

for (const status of [401, 403, 404]) test(`late delivery status ${status} closes the private view`, async t => {
  const { page, press, button, dialog } = await start(t);
  await press("Check delivery");
  await call(page, 3, memory, routing);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  if (status === 404) {
    await reply(page, 3, status, { error: "Product memory disabled" });
    await page.getByText("Saved comments are unavailable.").waitFor();
    assert.equal(await button("Saved comments").isDisabled(), true);
  } else {
    await reply(page, 3, status, "Raw denial", true);
    await denied(page);
    await pollingStopped(page, 4);
  }
  assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length]), [0, 0]);
});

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
