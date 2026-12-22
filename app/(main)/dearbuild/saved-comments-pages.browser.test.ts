import assert from "node:assert/strict";
import { test } from "node:test";
import { recentReviewNotes, reviewNotePageFor, unfiledNotesFor, type RecentReviewNotes } from "@/lib/build/review-history-api";
import { buildTestAdmin, buildTestDatabase } from "@/lib/build/test-postgres";
import { memory, note, release } from "./compare-owner-journey.test.fixture";
import { openOwnerVisit, ownerSession } from "./offline-owner.test.fixture";
import { ownerRecords } from "./owner-lookup-journey.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const recordedAt = new Date("2026-12-19T13:15:00.000Z");
const id = (n: number) => "abcdef01-2345-4678-9abc-" + String(n).padStart(12, "0");
type Items = RecentReviewNotes["items"];

test("an owner can find an unfiled original past the most recent 40 without changing any record",
  { skip: !bin }, async t => {
  const owner = await ownerSession(t, async () => {
    const fixture = await buildTestDatabase(t, bin!);
    return { ...fixture, ...await buildTestAdmin(t, fixture) };
  });
  const { db, sql, admin, session } = owner.fixture;
  for (const [key, value] of Object.entries({
    DEARBUILD_OWNER_HISTORY_ENABLED: "1", DEARBUILD_REVIEW_ENVIRONMENT: "production", DEARBUILD_OWNER_LOOKUP_ONLY: "1",
    DEARBUILD_OWNER_FILING_ENABLED: "1", DEARBUILD_ASSOCIATION_REVIEW_KEY: "e".repeat(64),
  })) {
    const prior = process.env[key];
    process.env[key] = value;
    t.after(() => { if (prior === undefined) delete process.env[key]; else process.env[key] = prior; });
  }
  const { reviewNoteColumns } = await import("@/lib/build/review-note-storage");
  const projectId = admin.project.projectId;
  await db.buildProjectMember.create({ data: { projectId, userId: admin.internalUserId, role: "OWNER" } });
  function stored(eventId: string, time = recordedAt) {
    const body = eventId === note.eventId ? note : {
      eventId, comment: "Another private original",
      selection: { kind: "page", routeTemplate: "/studio/library", viewportClass: "wide" },
    };
    const data = reviewNoteColumns(Buffer.from(JSON.stringify(body)), {
      projectId, reviewerId: admin.internalUserId, editionKey: "estio", origin: "https://estio.co",
      environment: "production", sessionVerifier: "d".repeat(64), release,
    });
    assert.ok(data);
    return { ...data, recordedAt: time };
  }
  const ids = Array.from({ length: 45 }, (_, i) => id(47 - i));
  assert.equal(ids.at(-1), note.eventId);
  await db.buildReviewNote.createMany({ data: ids.map(eventId => stored(eventId)) });

  for (const width of [390, 1440]) await t.test("Lookup at " + width + "px", async t => {
    session.sessionStatus = "active";
    const { page, next, noMoreCalls } = await openOwnerVisit(t, width, owner);
    const dialog = page.getByRole("dialog", { name: "Saved comments" });
    const button = (name: string) => dialog.getByRole("button", { name, exact: true });
    const refresh = button("Refresh comments");
    const rows = dialog.getByRole("listitem");
    const currentIds = (items: Items) => items.map(item => item.eventId);
    async function adjacent(items: Items, direction: "older" | "newer") {
      const { eventId, recordedAt } = items.at(direction === "older" ? -1 : 0)!;
      const request = { action: "page-review-notes", boundary: { eventId, recordedAt }, direction } as const;
      await button(direction === "older" ? "Older comments" : "Newer comments").press("Enter");
      const { input, output } = await next(memory);
      assert.deepEqual(input, request);
      const result = reviewNotePageFor(request).parse(output);
      assert.ok(result);
      await rows.first().waitFor();
      assert.equal(await rows.count(), result.page.items.length);
      assert.equal(await refresh.evaluate(element => element === document.activeElement), true);
      return result.page.items;
    }

    const initial = ownerRecords(sql);
    assert.partialDeepStrictEqual((await next("GET /api/build")).output, { mode: "lookup-only", savedComments: true });
    await page.getByRole("button", { name: "Saved comments", exact: true }).press("Enter");
    const first = recentReviewNotes.parse((await next(memory)).output);
    assert.equal(first.partial, true);
    assert.deepEqual(currentIds(first.items), ids.slice(0, 20));
    assert.deepEqual(ownerRecords(sql), initial);

    // A concurrent save must not move this visitor's boundary. A reopened
    // connection must not need any cursor data from the previous connection.
    const arrival = id(width);
    await db.buildReviewNote.create({ data: stored(arrival, new Date(+recordedAt + width)) });
    const before = ownerRecords(sql);
    await db.$disconnect();
    const second = await adjacent(first.items, "older");
    const third = await adjacent(second, "older");
    assert.deepEqual(currentIds([...first.items, ...second, ...third]), ids);
    assert.equal(await button("Older comments").count(), 0);
    const original = dialog.getByRole("button", { name: /Add source in the Library header/ });
    await original.press("Enter");
    assert.deepEqual((await next(memory)).input, { action: "read-review-note", eventId: note.eventId });
    for (const [name, text] of [["Original comment", note.comment], ["Original goal", note.goal]]) {
      assert.equal(await dialog.getByRole("heading", { name }).locator("..").locator("p").textContent(), text);
    }
    await button("Back to comments").press("Enter");
    await original.waitFor();
    assert.equal(await original.evaluate(element => element === document.activeElement), true);
    const middle = await adjacent(third, "newer");
    assert.deepEqual(middle, second);
    assert.deepEqual(await adjacent(middle, "newer"), first.items);
    await button("Newer comments").waitFor();
    await refresh.press("Enter");
    ids.unshift(arrival);
    assert.deepEqual(currentIds(recentReviewNotes.parse((await next(memory)).output).items), ids.slice(0, 20));
    await rows.first().waitFor();
    assert.equal(await button("Newer comments").count(), 0);
    const filter=button("Unfiled only");
    await filter.press("Enter");
    const query={action:"unfiled-review-notes",from:null} as const;
    const firstUnfiled=await next(memory);
    assert.deepEqual(firstUnfiled.input,query);
    const filtered=unfiledNotesFor(query).parse(firstUnfiled.output)!;
    assert.deepEqual(currentIds(filtered.items),ids.slice(0,20));
    assert.ok(filtered.items.every(item=>item.filingRevision===0));
    assert.equal(await filter.getAttribute("aria-pressed"),"true");
    assert.equal(recentReviewNotes.safeParse(filtered).success,false);
    assert.equal(unfiledNotesFor(query).safeParse(first).success,false);
    const edge=filtered.items.at(-1)!;
    const from={direction:"older",boundary:{eventId:edge.eventId,recordedAt:edge.recordedAt}} as const;
    await button("Older comments").press("Enter");
    const earlier=await next(memory);
    assert.deepEqual(earlier.input,{...query,from});
    const result=unfiledNotesFor({...query,from}).parse(earlier.output)!;
    assert.deepEqual(currentIds(result.items),ids.slice(20,40));
    assert.equal(unfiledNotesFor(query).safeParse(result).success,false);
    await button("Newer comments").press("Enter");
    const newer=await next(memory);
    const start=result.items[0];
    const previous={...query,from:{direction:"newer",boundary:{eventId:start.eventId,recordedAt:start.recordedAt}}} as const;
    assert.deepEqual(newer.input,previous);
    assert.deepEqual(unfiledNotesFor(previous).parse(newer.output)?.items,filtered.items);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    session.sessionStatus = "expired";
    await button("Older comments").press("Enter");
    await next(memory, { status: 403 });
    await page.getByRole("button", { name: "Reload DearBuild" }).waitFor();
    assert.equal(await dialog.count(), 0);
    await noMoreCalls();
    assert.deepEqual(ownerRecords(sql), before);
  });
});
