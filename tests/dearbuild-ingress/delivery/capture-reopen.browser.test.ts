import assert from "node:assert/strict";
import test from "node:test";
import type { Page } from "playwright";
import { origin, reviewFixture } from "../../../lib/build/review-authority.test.fixture";
import { captureReopen, library, workspace } from "./capture-reopen.fixture";
import { button, disposed, focused, saveAndReopen, startup } from "./capture-reopen.browser.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const header = '[data-dearbuild-placement="studio.library.add-source"]';
const history = ["recent-review-notes", "read-review-note"];
const locate = [...startup, "read-review-note", "check", "read-review-note", "check"];

async function marked(tab: Page) {
  await tab.getByRole("dialog", { name: "Saved Library placement" }).getByText("Saved Library control marked.").waitFor();
  await tab.waitForFunction(header => {
    const target = document.querySelector(header);
    const rect = target?.getBoundingClientRect();
    const pin = target?.querySelector("[data-review-marker]")?.getBoundingClientRect();
    return rect && pin && pin.width > 0 && pin.height > 0 &&
      Math.abs(pin.x + pin.width / 2 - rect.x - rect.width / 2) < 1 &&
      Math.abs(pin.y + pin.height / 2 - rect.y - rect.height / 2) < 1;
  }, header);
  assert.equal(await tab.locator("[data-review-marker]").count(), 1);
  assert.equal(await tab.locator("textarea").count(), 0);
}

test("capture Add source, End, reopen the original in Saved comments and locate its pin", { skip: !bin }, async t => {
  const network = t.mock.method(globalThis, "fetch", async () => assert.fail("External lookup"));
  const fixture = await captureReopen(t, await reviewFixture(t, bin!));
  const { db, expected, actions, failures, privateData, draft } = fixture;
  const product = () => Promise.all([db.buildNode.findMany({ orderBy: { id: "asc" } }),
    db.buildEdge.findMany({ orderBy: { id: "asc" } }), db.buildControl.findMany()]);
  const before = await product();
  assert.equal(await db.buildReviewNote.count(), 0);
  const { capture, owner, saved, first, row, locateButton, launch, original, press, transfers, privateLibrary, exit } =
    await saveAndReopen(t, fixture);
  await press("Review filing");
  const reason = owner.getByRole("textbox", { name: "Why (optional)" });
  await reason.fill(draft);
  const tab = await launch("Locate in Library");
  assert.notEqual(tab, capture);
  await marked(tab);
  await privateLibrary(tab);
  assert.equal(await transfers(), 1);
  assert.ok(await focused(owner.getByRole("group", { name: /Sent the saved selection/ })));
  await tab.locator(header).evaluate(el => {
    const label = Array.from(el.childNodes).find(node => node.nodeType === Node.TEXT_NODE && node.textContent?.includes("Add source"));
    if (!label) throw new Error("Missing button label");
    label.textContent = "Import a video or file";
  });
  await tab.setViewportSize({ width: 390, height: 844 });
  await marked(tab);
  assert.equal(await tab.locator(header).getAttribute("data-dearbuild-placement"), expected.selection.placement.key);
  await reason.focus();
  await exit(tab);
  await owner.getByText(/attempt ended after sending/).waitFor();
  assert.equal(await reason.inputValue(), draft);
  assert.ok(await focused(reason));
  assert.deepEqual(actions.slice(first), [...history, "review", ...locate, "end"]);
  assert.equal(await db.buildReviewTicket.count(), 0);
  await press("Back to recent comments");
  assert.ok(await focused(row));
  await owner.keyboard.press("Escape");
  await owner.waitForFunction(() => document.activeElement?.textContent === "Saved comments");

  // A stale successful history response must not deliver to a superseded tab.
  await original();
  const pending = fixture.holdNextDetail();
  const stale = await launch("Locate in Library");
  await pending.started;
  await press("Back to recent comments");
  await disposed(stale);
  await row.press("Enter");
  const current = await launch("Locate in Library");
  await marked(current);
  pending.release();
  await privateLibrary(stale);
  assert.equal(await stale.locator("[data-review-marker]").count(), 0);
  assert.equal(await transfers(), 2);

  // The detached result belongs to this original for the entire owner document.
  for (const defect of ["missing", "ambiguous"]) {
    let receiver = current;
    if (defect === "ambiguous") {
      await owner.reload();
      await original();
      receiver = await launch("Locate in Library");
      await marked(receiver);
    }
    await privateLibrary(receiver);
    const restore = await receiver.locator(header).evaluateHandle((el, defect) => {
      if (defect === "missing") {
        const placeholder = document.createComment("Missing control");
        el.replaceWith(placeholder);
        return () => placeholder.replaceWith(el);
      }
      const duplicate = el.cloneNode(false) as HTMLButtonElement;
      el.after(duplicate);
      return () => duplicate.remove();
    }, defect);
    await receiver.getByText(/Reattachment required/).waitFor();
    await owner.getByText(/needs reattachment/).waitFor();
    await restore.evaluate(undo => undo());
    await restore.dispose();
    await receiver.setViewportSize({ width: 960, height: 844 });
    assert.equal(await receiver.locator(header).count(), 1);
    assert.equal(await receiver.locator("[data-review-marker]").count(), 0);
    await exit(receiver);
    await owner.keyboard.press("Escape");
    await owner.waitForFunction(() => document.activeElement?.textContent === "Saved comments");
    const start = actions.length;
    await original();
    await owner.getByText(/needs reattachment/).waitFor();
    assert.ok(await locateButton.isDisabled());
    assert.equal(await button(owner, "Prepare a new attempt").count(), 0);
    assert.deepEqual(actions.slice(start), history);
  }

  // Ordinary Saved comments can still read this original without a Locate capability.
  const ordinary = actions.length;
  fixture.ordinary(true);
  await owner.reload();
  await original();
  assert.equal(await locateButton.count(), 0);
  assert.equal(await owner.getByRole("region", { name: "Locate saved comment" }).count(), 0);
  await owner.goto(origin + library);
  await button(owner, "Add source").waitFor();
  assert.equal(await owner.locator("[data-review-marker], #status").count(), 0);
  assert.deepEqual(actions.slice(ordinary), history);
  fixture.ordinary(false);
  await owner.goto(origin + workspace);
  await original();
  const last = await launch("Locate in Library");
  await marked(last);
  await privateLibrary(last);
  fixture.revoke();
  await owner.evaluate(() => { window.revalidate(true); window.revalidate(false); });
  await owner.getByRole("heading", { name: "DearBuild access denied" }).waitFor();
  await disposed(last);
  assert.ok(!privateData.test(await owner.content()));
  assert.equal(await transfers(), 1);
  assert.equal(actions.at(-1), "read-review-note");

  assert.equal(fixture.renders.size, 6);
  assert.equal(actions.filter(a => a === "note").length, 1);
  assert.deepEqual(await db.buildReviewNote.findMany(), [saved]);
  assert.deepEqual(await product(), before);
  assert.deepEqual(await Promise.all([db.buildJob.count(), db.buildTalk.count(), db.buildMemoryEvent.count(),
    db.buildReviewNoteAssociation.count(), db.buildReviewGuidanceConsent.count(), db.buildRoutingInbox.count(),
    db.buildRoutingAttempt.count(), db.buildRoutingReceipt.count(), db.buildReviewGuidanceReview.count(),
    db.buildGuidancePermit.count()]), Array(10).fill(0));
  assert.deepEqual(failures, []);
  assert.equal(network.mock.callCount(), 0);
});
