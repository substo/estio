import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { associationCommandFor, associationReceiptFor, associationReviewFor } from "@/lib/build/review-note-association-api";
import { importVideo, memory, note, openCompareOwner } from "./compare-owner-journey.test.fixture";
import { openOwnerVisit } from "./offline-owner.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const filing = "POST /api/build/review-note-association";
const { eventId } = note;
const target = { id: importVideo.id, revision: 1, app: "estio" };
const index = { action: "feature-ideas", target, after: null };

test("Owner reads only current ideas from Product",
  { skip: !bin, timeout: 60000 }, async t => {
    const owner = await openCompareOwner(t, bin!);
    await owner.page.close();
    for (const [key, value] of Object.entries({
      DEARBUILD_OWNER_IDENTITY_ENABLED: "", DEARBUILD_OWNER_MEMORY_ENABLED: "", DEARBUILD_OWNER_LOOKUP_ONLY: "1",
      DEARBUILD_OWNER_HISTORY_ENABLED: "1", DEARBUILD_OWNER_FILING_ENABLED: "1",
      DEARBUILD_ASSOCIATION_REVIEW_KEY: randomBytes(32).toString("hex"),
    })) {
      const prior = process.env[key];
      if (value) process.env[key] = value;
      else delete process.env[key];
      t.after(() => { if (prior === undefined) delete process.env[key]; else process.env[key] = prior; });
    }
    async function classify(disposition: "idea" | "request", revision: number) {
      const review = associationReviewFor(eventId).parse(await owner.post(filing, { action: "review", eventId }));
      assert.ok(review);
      const option = review.options.find(o => o.target?.id === target.id);
      assert.ok(option);
      const command = associationCommandFor(review).parse({ ...option, eventId, disposition });
      assert.equal(associationReceiptFor(command).parse(await owner.post(filing, command))?.revision, revision);
    }
    await classify("idea", 1);
    for (const width of [1440, 390]) await t.test(`${width}px`, async () => {
      const before = await owner.state();
      const { page, next, noMoreCalls } = await openOwnerVisit(t, width, owner);
      await next("GET /api/build");
      const button = (name: string) => page.getByRole("button", { name, exact: true });
      await button("Product").press("Enter");
      const edition = page.getByRole("combobox", { name: "Edition", exact: true });
      await edition.selectOption("estio");
      await page.getByRole("button", { name: /^Import video/ }).press("Enter");
      assert.deepEqual((await next(memory)).input, { action: "overview", target });
      await page.getByRole("heading", { name: "Ideas", exact: true }).waitFor();
      const trigger = button("Saved ideas");
      assert.equal(await trigger.count(), 1);
      assert.equal(await button("Filed comments").count(), 1);
      await noMoreCalls();
      await trigger.press("Enter");
      assert.deepEqual((await next(memory)).input, index);
      const dialog = page.getByRole("dialog", { name: "Saved ideas" });
      const row = dialog.locator("li button").first();
      await row.press("Enter");
      assert.deepEqual((await next(memory)).input, index);
      assert.deepEqual((await next(memory)).input, { action: "read-review-note", eventId });
      assert.deepEqual((await next(memory)).input, index);
      await dialog.getByText(note.comment, { exact: true }).waitFor();
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      await noMoreCalls(); // Advance the paused browser clock through dialog focus restoration.
      assert.ok(await trigger.evaluate(e => e === document.activeElement));
      assert.deepEqual(await owner.state(), before);
      if (width === 1440) return;

      await trigger.press("Enter");
      assert.deepEqual((await next(memory)).input, index);
      await row.waitFor();
      await classify("request", 2);
      const corrected = await owner.state();
      await row.press("Enter");
      assert.deepEqual((await next(memory)).input, index);
      await dialog.getByText(/No saved ideas/).waitFor();
      assert.equal(await dialog.getByText(note.comment, { exact: true }).count(), 0);
      await noMoreCalls();
      assert.deepEqual(await owner.state(), corrected);
      await page.keyboard.press("Escape");
      await edition.selectOption("substo");
      await next(memory);
      assert.equal(await trigger.count(), 0);
      await edition.selectOption("estio");
      await next(memory);
      await owner.revokeOwner();
      await trigger.press("Enter");
      await next(memory, { status: 403 });
      await page.getByRole("alert").getByText("DearBuild access denied").waitFor();
      await page.waitForFunction(() => document.activeElement?.textContent === "Reload DearBuild");
      assert.equal(await page.getByRole("dialog").count(), 0);
      assert.equal(await trigger.count(), 0);
      assert.equal(await page.getByText(note.comment, { exact: true }).count(), 0);
      await noMoreCalls();
    });
  });
