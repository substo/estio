import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { TestContext } from "node:test";
import { featureCommentPageFor } from "@/lib/build/feature-comments-api";
import {
  associationCommandFor, associationReceiptFor, associationReviewFor,
} from "@/lib/build/review-note-association-api";
import { guidance, importVideo, memory, note, openCompareOwner, release, search } from "./compare-owner-journey.test.fixture";
import { openOwnerVisit } from "./offline-owner.test.fixture";

const filing = "POST /api/build/review-note-association";
const target = { id: importVideo.id, revision: 1, app: "estio" } as const;
const overview = { action: "overview", target };
const requests = { action: "feature-comments", target, after: null };
const check = { action: "review", compare: true, eventId: note.eventId };
const related = {
  eventId: "abcdef01-2345-4678-9abc-000000000022", comment: "Keep the earlier human summary.",
  goal: "Keep that summary when the same URL is added again.",
  selection: { kind: "page", routeTemplate: "/studio/library", viewportClass: "wide" },
};

export async function checkFiledContext(t: TestContext, bin: string, paged: boolean) {
  const owner = await openCompareOwner(t, bin);
  const { db, project, admin, post, state } = owner;
  for (const [key, value] of Object.entries({
    DEARBUILD_OWNER_HISTORY_ENABLED: "1", DEARBUILD_OWNER_FILING_ENABLED: "1",
    DEARBUILD_ASSOCIATION_REVIEW_KEY: randomBytes(32).toString("hex"),
    DEARBUILD_OWNER_LOOKUP_ONLY: "1",
  })) {
    const saved = process.env[key];
    process.env[key] = value;
    t.after(() => { if (saved === undefined) delete process.env[key]; else process.env[key] = saved; });
  }
  const { reviewNoteColumns } = await import("@/lib/build/review-note-storage");
  const capture = {
    projectId: project.projectId, reviewerId: admin.internalUserId, editionKey: "estio", origin: "https://estio.co",
    environment: "production", sessionVerifier: "d".repeat(64), release,
  } as const;
  const data = reviewNoteColumns(Buffer.from(JSON.stringify(related)), capture);
  assert.ok(data);
  const earlier = Date.parse(owner.recordedAt) - 1000;
  await db.buildReviewNote.create({ data: { ...data, recordedAt: new Date(earlier - 1000) } });

  async function assign(eventId: string, id: string, disposition = "request") {
    const review = associationReviewFor(eventId).parse(await post(filing, { action: "review", eventId }));
    assert.ok(review);
    const option = review.options.find(o => o.target?.id === id);
    assert.ok(option);
    const command = associationCommandFor(review).parse({ ...option, eventId, disposition });
    assert.ok(associationReceiptFor(command).parse(await post(filing, command)));
  }
  await assign(note.eventId, importVideo.id);
  await assign(related.eventId, importVideo.id);
  if (paged) for (let index = 0; index < 39; index++) {
    const eventId = "abcdef01-2345-4678-9abc-" + String(100 + index).padStart(12, "0");
    const idea = reviewNoteColumns(Buffer.from(JSON.stringify({ ...related, eventId, comment: "An unrelated idea" })), capture);
    assert.ok(idea);
    await db.buildReviewNote.create({ data: { ...idea, recordedAt: new Date(earlier) } });
    await assign(eventId, importVideo.id, "idea");
  }

  for (const width of [390, 1440]) await t.test("Private lookup at " + width + "px", async t => {
    const { page, next, noMoreCalls } = width === 390 ? owner : await openOwnerVisit(t, width, owner);
    const dialog = page.getByRole("dialog", { name: "Saved comments" });
    const panel = dialog.getByRole("region", { name: "Feature guidance and requests" });
    const press = (name: string) => page.getByRole("button", { name, exact: true }).press("Enter");
    const draft = dialog.getByRole("textbox", { name: "Why (optional)" });
    const text = "Keep this correction unsent.";
    const before = await state();
    assert.partialDeepStrictEqual((await next("GET /api/build")).output, { mode: "lookup-only", commentFiling: true });
    await press("Saved comments");
    await next(memory);
    await dialog.getByRole("button", { name: /Add source in the Library header/ }).press("Enter");
    await next(memory);
    await press("Review filing");
    assert.deepEqual((await next(filing)).input, check);
    await draft.fill(text);
    await press("Check guidance and requests");
    assert.deepEqual((await next(memory)).input, overview);
    const listing = await next(memory);
    assert.deepEqual(listing.input, requests);
    assert.ok(!JSON.stringify(listing.output).includes(related.comment));
    assert.deepEqual((await next(filing)).input, check);
    await panel.getByText(guidance, { exact: true }).waitFor();
    assert.equal(await panel.getByText(related.comment).count(), 0);
    let after: string | null = null;
    if (paged) {
      async function turn(name: string, cursor: string | null) {
        await press(name);
        assert.deepEqual((await next(memory)).input, overview);
        const pageRead = await next(memory);
        assert.deepEqual(pageRead.input, { ...requests, after: cursor });
        assert.ok(!JSON.stringify(pageRead.output).includes(related.comment));
        assert.deepEqual((await next(filing)).input, check);
        const heading = panel.getByRole("heading", { name: "Other requests for this feature" });
        await heading.waitFor();
        assert.ok(await heading.evaluate(el => el === document.activeElement));
        return featureCommentPageFor(target, cursor).parse(pageRead.output);
      }
      const first = featureCommentPageFor(target, null).parse(listing.output);
      assert.ok(first.next);
      await panel.getByText("No other requests found on this page.").waitFor();
      const second = await turn("Older filings", first.next);
      assert.ok(second.next);
      assert.equal(await panel.getByRole("button", { name: /Read request/ }).count(), 0);
      const third = await turn("Older filings", second.next);
      assert.equal(third.next, null);
      assert.equal(await panel.getByRole("button", { name: "Older filings" }).count(), 0);
      const back = await turn("Newer filings", first.next);
      assert.ok(back.next);
      after = back.next;
      await turn("Older filings", after);
    }
    assert.equal(await panel.getByRole("button", { name: /Read request/ }).count(), 1);
    await press("Read request 1");
    assert.deepEqual((await next(memory)).input, overview);
    assert.deepEqual((await next(memory)).input, { action: "read-review-note", eventId: related.eventId });
    assert.deepEqual((await next(memory)).input, { ...requests, after });
    assert.deepEqual((await next(filing)).input, check);
    await panel.getByText(related.comment, { exact: true }).waitFor();
    await panel.getByText(related.goal, { exact: false }).waitFor();
    assert.equal(await panel.getByRole("group", { name: "Request 1" }).evaluate(el => el === document.activeElement), true);
    assert.equal(await draft.inputValue(), text);
    assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth), true);
    assert.deepEqual(await state(), before);

    if (width === 390) {
      // The response must not reopen a closed check or replace a draft.
      await press("Check again");
      const delayed = await next(memory, { hold: true });
      await press("Hide guidance and requests");
      await delayed.deliver();
      await noMoreCalls();
      assert.equal(await panel.getByText(guidance).count(), 0);
    } else {
      // Move the related request after the server read its prose.
      await press("Read request 1");
      await next(memory);
      const delayed = await next(memory, { hold: true });
      await assign(related.eventId, search.id);
      await delayed.deliver();
      assert.deepEqual((await next(memory)).input, { ...requests, after });
      await panel.getByRole("alert").waitFor();
      assert.equal(await panel.getByText(related.comment).count(), 0);
      await press("Refresh filing");
      await next(filing);
      await press("Check guidance and requests");
      await next(memory);
      const listing = await next(memory, { hold: true });
      await assign(note.eventId, search.id);
      await listing.deliver();
      assert.deepEqual((await next(filing)).input, check);
      await panel.getByRole("alert").waitFor();
      assert.equal(await panel.getByText(guidance).count(), 0);
    }
    assert.equal(await draft.inputValue(), text);
    if (width === 1440) {
      await press("Refresh filing");
      await next(filing);
      await press("Check guidance and requests");
      await owner.revokeOwner();
      const revoked = await next(memory, { status: 403, hold: true });
      await press("Hide guidance and requests");
      await revoked.deliver();
      await page.getByRole("button", { name: "Reload DearBuild" }).waitFor();
      assert.equal(await dialog.count(), 0);
    }
    await noMoreCalls();
  });
}
