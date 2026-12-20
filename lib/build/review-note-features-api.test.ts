import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { reviewNoteFeaturesFor, reviewNoteFeaturesRequest, type ReviewNoteFeatures } from "./review-note-features-api";

const eventId = "abcdef01-2345-4678-9abc-000000000001";
const request = { action: "suggest-review-note-features", eventId };
const first = { id: "feature-a", name: "Import video", purpose: "Import a video from a URL", revision: 1,
  app: "estio", link: "owner-described", match: "alias", placement: "consistent" } as const;
const second = { ...first, id: "feature-b", app: "both", link: "verified", match: "none", placement: "conflict" } as const;
const suggestion = { eventId, status: "suggestion", reason: "linked-alias", partial: false,
  candidates: [first] } satisfies ReviewNoteFeatures;
const choose = { ...suggestion, status: "choose", reason: "multiple-features", candidates: [first, second] };
const schema = reviewNoteFeaturesFor(eventId);

test("the browser accepts only event-bound, bounded choices without private fields or a selection", () => {
  assert.deepEqual(reviewNoteFeaturesRequest.parse(request), request);
  for (const patch of [{ action: "read-review-note" }, { eventId: eventId.toUpperCase() }, { eventId: undefined },
    { eventId: eventId + "\n" }, { eventId: "abcdef01-2345-1678-9abc-000000000001" }, { comment: "secret" }]) {
    assert.equal(reviewNoteFeaturesRequest.safeParse({ ...request, ...patch }).success, false);
  }
  for (const value of [null, suggestion, choose, { ...suggestion, status: "review", reason: "incomplete-links", partial: true },
    { ...choose, status: "review", reason: "changed-revision" }]) assert.deepEqual(schema.parse(value), value);
  for (const patch of [{ eventId: "abcdef01-2345-4678-9abc-000000000002" }, { eventId: undefined },
    { selected: first.id }, { comment: "secret" }, { partial: true }, { reason: "linked-name" }, { candidates: [] },
    { status: "review" }, { reason: "invented" }, { candidates: choose.candidates }]) {
    assert.equal(schema.safeParse({ ...suggestion, ...patch }).success, false);
  }
  for (const patch of [{ id: "file-one" }, { revision: 0 }, { revision: 2147483648 }, { app: "substo" }, { name: "" },
    { name: "a".repeat(161) }, { purpose: "a".repeat(4001) }, { purpose: "x\0" }, { name: "\ud800" },
    { aliases: ["secret"] }, { source: "secret" }, { placement: "conflict" }, { link: "inferred" }, { match: "weak-alias" }]) {
    assert.equal(schema.safeParse({ ...suggestion, candidates: [{ ...first, ...patch }] }).success, false);
  }
  const many = Array.from({ length: 13 }, (_, i) => ({ ...first, id: "feature-" + (100 + i) }));
  assert.ok(schema.safeParse({ ...choose, candidates: many.slice(0, 12) }).success);
  for (const candidates of [[first], [first, first], [second, first], many,
    many.slice(0, 3).map(item => ({ ...item, purpose: "例".repeat(4000) }))]) {
    assert.equal(schema.safeParse({ ...choose, candidates }).success, false);
  }
});

test("browser contracts bundle without Prisma, Clerk or server readers", async () => {
  const bundle = await build({ entryPoints: ["lib/build/review-note-features-api.ts", "lib/build/product-memory-api.ts"],
    bundle: true, platform: "browser", format: "esm", outdir: "unused", write: false, metafile: true });
  assert.equal(bundle.outputFiles.length, 2);
  assert.doesNotMatch(Object.keys(bundle.metafile.inputs).join("\n"),
    /prisma|@clerk|server-only|review-note-(features|history)\.ts|product-memory-store\.ts|owner-request\.ts/);
});
