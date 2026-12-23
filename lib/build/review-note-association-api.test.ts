import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { build } from "esbuild";
import {
  associationCommandFor, associationDisabled, associationHistoryFor, associationReceiptFor,
  associationRequest, associationReviewFor, associationSuccess,
} from "./review-note-association-api";

const eventId = randomUUID();
const other = randomUUID();
const recordedAt = "2026-12-19T13:00:00.123Z";
const target = { id: "feature-a", revision: 5 };
const candidate = { ...target, name: "Import video", purpose: "Import a video from a URL", app: "estio",
  link: "owner-described", match: "name", placement: "consistent" };
const choices = { eventId, status: "suggestion", reason: "linked-name", partial: false, candidates: [candidate] };
const current = { revision: 22, recordedAt, target: null, disposition: "undecided", reason: null, outcome: "Keep it" };
const file = { action: "file", target, changeId: randomUUID(), expectedRevision: 22, reviewRef: "a".repeat(180) };
const unfile = { ...file, action: "unfile", target: null, changeId: randomUUID(), reviewRef: "b".repeat(180) };
const result = { status: "review", eventId, current, choices, options: [file, unfile] };
const schema = associationReviewFor(eventId);
const snapshot = schema.parse(result);

test("filing comparison needs a saved assignment and matching evidence for a positive result", () => {
  const saved = { ...result, current: { ...current, target } };
  assert.equal(schema.parse({ ...saved, comparison: "matched" })?.comparison, "matched");
  assert.equal(schema.parse({ ...saved, comparison: "stale" })?.comparison, "stale");
  assert.equal(schema.parse({ ...saved, options: [], comparison: "unknown" })?.comparison, "unknown");
  for (const invalid of [
    { ...result, comparison: "stale" }, { ...saved, comparison: "unknown" },
    { ...saved, options: [], comparison: "matched" }, { ...saved, comparison: "verified" },
    { ...saved, current: { ...current, target: { ...target, revision: 4 } }, comparison: "matched" },
  ]) assert.equal(schema.safeParse(invalid).success, false);
});

test("only complete, correctly ordered options for this event, head and candidate revisions are usable", () => {
  assert.deepEqual(snapshot, result);
  assert.equal(schema.parse(null), null);
  assert.ok(!associationReviewFor(eventId, 23).safeParse(result).success);
  assert.ok(associationReviewFor(eventId, 22).safeParse(result).success);
  const partial = { ...choices, partial: true, reason: "incomplete-links", status: "review" };
  for (const display of [choices, partial]) {
    const blocked = schema.parse({ ...result, choices: display, options: [] });
    assert.ok(blocked);
    assert.ok(!associationCommandFor(blocked).safeParse({ ...file, eventId, disposition: "request" }).success);
  }
  for (const patch of [{ eventId: other }, { status: "saved" }, { projectId: "private" }, { choices: null },
    { choices: { ...choices, eventId: other } }, { choices: partial }, { current: null },
    { current: { ...current, reason: "" } }, { current: { ...current, authorId: "private" } },
    { current: { ...current, target: { ...target, pageId: "private" } } },
    { options: [file] }, { options: [unfile, file] }, { options: [file, file] }, { options: [unfile] }]) {
    assert.ok(!schema.safeParse({ ...result, ...patch }).success);
  }
  for (const patch of [{ target: { ...target, revision: 6 } }, { target: { ...target, id: "feature-b" } },
    { changeId: unfile.changeId }, { expectedRevision: 21 }, { reviewRef: unfile.reviewRef },
    { reviewRef: "a".repeat(179) }, { reviewRef: "+".repeat(180) }, { actor: "private" }]) {
    assert.ok(!schema.safeParse({ ...result, options: [{ ...file, ...patch }, unfile] }).success);
  }
});

test("commands require one exact offered option and receipts belong to the pending command", () => {
  assert.ok(snapshot);
  const command = associationCommandFor(snapshot);
  const input = { ...file, eventId, disposition: "request", reason: " \r\n📝 ", outcome: "Keep notes" };
  const pending = command.parse(input);
  assert.deepEqual(associationRequest.parse(pending), input);
  assert.ok(command.safeParse({ ...input, ...unfile }).success);
  for (const patch of [{ eventId: other }, { changeId: other }, { action: "unfile", target: null },
    { target: { ...target, revision: 6 } }, { expectedRevision: 0 }, { reviewRef: unfile.reviewRef }, { target: null },
    { disposition: undefined }, { disposition: "approved" }, { reason: " " }, { outcome: "a".repeat(4001) },
    { actor: "owner" }, { evidenceDigest: "private" }, { edition: "estio" }, { outcome: "\ud800" }]) {
    assert.ok(!command.safeParse({ ...input, ...patch }).success);
  }
  const exact = associationReceiptFor(pending);
  const receipt = { status: "saved", eventId, changeId: file.changeId, revision: 23, recordedAt };
  assert.deepEqual(exact.parse(receipt), receipt);
  assert.equal(exact.parse(null), null);
  for (const patch of [{ eventId: other }, { changeId: other }, { revision: 22 }, { revision: 24 },
    { recordedAt: "2026-12-19T13:00:00Z" }, { recordedAt: "bad" }, { target }, { reviewRef: file.reviewRef }]) {
    assert.ok(!exact.safeParse({ ...receipt, ...patch }).success);
  }
  assert.ok(!associationSuccess.safeParse({ ...receipt, authorId: "private" }).success);
  assert.ok(associationDisabled.safeParse({ error: "Review note filing disabled" }).success);
  assert.ok(!associationDisabled.safeParse({ error: "Review note filing disabled", actor: "private" }).success);
});

test("history starts at the reviewed head, stays contiguous and binds each exclusive cursor", () => {
  assert.ok(snapshot);
  const all = Array.from({ length: 22 }, (_, i) => ({ ...current, revision: 22 - i }));
  const items = all.slice(0, 20);
  const page = { status: "history", eventId, items, beforeRevision: 3 };
  const first = associationHistoryFor(snapshot);
  assert.deepEqual(first.parse(page), page);
  assert.equal(first.parse(null), null);
  for (const patch of [{ eventId: other }, { items: [] }, { items: all }, { beforeRevision: 2 },
    { beforeRevision: null }, { items: items.slice(1) }, { items: items.slice(0, 10) },
    { items: [{ ...current, disposition: "request" }, ...items.slice(1)] },
    { items: [current, ...items.slice(2)] }, { items: [current, ...items.slice(0, 19)] }]) {
    assert.ok(!first.safeParse({ ...page, ...patch }).success);
  }
  const rest = { ...page, items: all.slice(20), beforeRevision: null };
  assert.deepEqual(associationHistoryFor(snapshot, 3).parse(rest), rest);
  assert.ok(!associationHistoryFor(snapshot, 4).safeParse(rest).success);
  assert.ok(!associationHistoryFor(snapshot, 3).safeParse(page).success);
  assert.ok(!first.safeParse(rest).success);
  for (const beforeRevision of [0, -1, 0.1, null, 2147483648]) {
    assert.ok(!associationRequest.safeParse({ action: "history", eventId, beforeRevision }).success);
  }
});

test("the browser contract imports no server entry, database, Clerk or private request reader", async () => {
  const bundle = await build({ entryPoints: ["lib/build/review-note-association-api.ts"],
    bundle: true, platform: "browser", format: "esm", write: false, metafile: true });
  assert.doesNotMatch(Object.keys(bundle.metafile.inputs).join("\n"),
    /prisma|@clerk|server-only|review-note-(association(-storage)?|features|history)\.ts|project-access\.ts|owner-request\.ts/);
  assert.doesNotMatch(bundle.outputFiles[0].text, /DEARBUILD_ASSOCIATION_REVIEW_KEY/);
});

test("the handler delegates the unread request once and withholds unexpected records and exceptions", async t => {
  const name = require.resolve("./review-note-association");
  const saved = require.cache[name];
  const calls: Request[] = [];
  class AssociationDisabled extends Error {}
  const service = async (request: Request) => {
    calls.push(request);
    if (calls.length === 2) throw new Error("Private database failure");
    return { status: "saved", eventId, changeId: file.changeId, revision: 23, recordedAt, authorId: "private" };
  };
  require.cache[name] = { exports: { AssociationDisabled, libraryNoteAssociation: service } } as NodeModule;
  t.after(() => { if (saved) require.cache[name] = saved; else delete require.cache[name]; });
  const { POST } = await import("../../app/api/build/review-note-association/route");
  for (const index of [0, 1]) {
    const req = new Request("https://estio.co/api/build/review-note-association", {
      method: "POST", body: "{}", headers: { host: "estio.co", origin: "https://estio.co",
        "sec-fetch-site": "same-origin", "x-forwarded-host": "estio.co", "x-forwarded-proto": "https" },
    });
    const response = await POST(req);
    assert.equal(calls.length, index + 1);
    assert.equal(calls[index], req);
    assert.equal(req.bodyUsed, false);
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(await response.json(), { error: "Review note association unavailable" });
  }
});
