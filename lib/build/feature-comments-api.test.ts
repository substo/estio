import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { featureCommentLimit, featureCommentsFor, featureCommentsRequest } from "./feature-comments-api";
import type { OwnerMemoryRequest } from "./product-memory-api";

const target = { id: "feature-add", revision: 5, app: "estio" } as const;
const request = { action: "feature-comments", target } satisfies OwnerMemoryRequest;
const item = { eventId: "abcdef01-2345-4678-9abc-000000000002", recordedAt: "2026-12-19T13:00:00.123Z",
  classificationRevision: 7, featureRevision: 5, disposition: "request", relation: "review" };
const prior = { ...item, eventId: item.eventId.slice(0, -1) + "1", featureRevision: 3, relation: "historical" };
const result = { target, items: [item, prior], partial: false, status: "filed" };
const schema = featureCommentsFor(target);

test("only the exact Estio feature selection can request and receive a list", () => {
  assert.deepEqual(featureCommentsRequest.parse(request), request);
  assert.deepEqual(schema.parse(result), result);
  for (const patch of [{ app: "substo" }, { app: "both" }, { app: undefined }, { id: "file-123" },
    { id: "op-" + item.eventId }, { id: "area:library" }, { alias: "feature" }, { revision: 0 },
    { revision: 1.5 }, { revision: 2147483648 }, { projectId: "pilot" }]) {
    const changed = { ...target, ...patch };
    assert.ok(!featureCommentsRequest.safeParse({ ...request, target: changed }).success);
    assert.ok(!schema.safeParse({ ...result, target: changed }).success);
  }
  for (const patch of [{ id: "feature-search" }, { revision: 4 }])
    assert.ok(!schema.safeParse({ ...result, target: { ...target, ...patch } }).success);
  for (const patch of [{ eventId: item.eventId }, { author: "owner" }, { before: 12 }, { command: {} }, { action: "read" }])
    assert.ok(!featureCommentsRequest.safeParse({ ...request, ...patch }).success);
});

test("strict ordered references cannot imply current comparison, delivery or completeness", () => {
  for (const partial of [true, false]) {
    schema.parse({ ...result, items: [], status: "unknown", partial });
    schema.parse({ ...result, partial });
  }
  const full = Array.from({ length: featureCommentLimit + 1 }, (_, i) =>
    ({ ...item, eventId: item.eventId.slice(0, -3) + String(999 - i) }));
  schema.parse({ ...result, items: full.slice(1), partial: true });
  for (const patch of [{ items: full }, { items: [] }, { status: "unknown" }, { status: "verified" }, { partial: undefined },
    { items: [prior, item] }, { items: [item, item] }, { items: [item, { ...prior, recordedAt: "2027-01-01T00:00:00.000Z" }] },
    { actor: "owner" }, { next: "cursor" }, { delivery: {} }, { target: null }])
    assert.ok(!schema.safeParse({ ...result, ...patch }).success);
  for (const patch of [{ eventId: item.eventId.toUpperCase() }, { recordedAt: "yesterday" }, { featureRevision: 6 },
    { relation: "historical" }, { relation: "current" }, { featureRevision: 4 }, { disposition: "approved" },
    { classificationRevision: 0 }, { classificationRevision: 1.5 }, { comment: "secret" }, { goal: "secret" },
    { reason: "secret" }, { evidenceDigest: "secret" }, { workerId: "mac" }, { talkId: "talk" }, { receipt: {} }])
    assert.ok(!schema.safeParse({ ...result, items: [{ ...item, ...patch }] }).success);
});

test("browser contracts exclude the reader and its server dependencies", async () => {
  const bundle = await build({ entryPoints: ["lib/build/feature-comments-api.ts", "lib/build/product-memory-api.ts"],
    bundle: true, platform: "browser", format: "esm", outdir: "unused", write: false, metafile: true });
  assert.equal(bundle.outputFiles.length, 2);
  assert.doesNotMatch(Object.keys(bundle.metafile.inputs).join("\n"),
    /prisma|@clerk|server-only|feature-comments\.ts|routing-owner-status\.ts|review-note-(history|association|features)\.ts|store\.ts/);
  for (const output of Object.values(bundle.metafile.outputs)) assert.deepEqual(output.imports, []);
});
