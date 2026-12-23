import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { featureCommentLimit, featureCommentPageFor, featureCommentsFor, featureCommentsRequest, featureIdeasRequest } from "./feature-comments-api";
import type { OwnerMemoryRequest } from "./product-memory-api";

const target = { id: "feature-add", revision: 5, app: "estio" } as const;
const request = { action: "feature-comments", target } satisfies OwnerMemoryRequest;
const item = { eventId: "abcdef01-2345-4678-9abc-000000000002", recordedAt: "2026-12-19T13:00:00.123Z",
  classificationRevision: 7, featureRevision: 5, disposition: "request", relation: "review" };
const prior = { ...item, eventId: item.eventId.slice(0, -1) + "1", featureRevision: 3, relation: "historical" };
const result = { target, items: [item, prior], partial: false, status: "filed" };
const schema = featureCommentsFor(target);

test("an ideas page requires its own request and contains only ideas", () => {
  const input = { action: "feature-ideas", target, after: null } satisfies OwnerMemoryRequest;
  assert.deepEqual(featureIdeasRequest.parse(input), input);
  assert.ok(!featureIdeasRequest.safeParse({ ...input, after: undefined }).success);
  const page = { target, after: null, next: null, incomplete: false, status: "filed", items: [{ ...item, disposition: "idea" }] };
  const expected = featureCommentPageFor(target, null, undefined, true);
  assert.ok(!expected.safeParse(page).success);
  assert.ok(!featureCommentPageFor(target, null).safeParse({ ...page, ideasOnly: true }).success);
  assert.ok(expected.safeParse({ ...page, ideasOnly: true }).success);
  for (const disposition of ["request", "undecided"])
    assert.ok(!expected.safeParse({ ...page, ideasOnly: true, items: [...page.items, { ...prior, disposition }] }).success);
});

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

test("paging accepts only bounded continuations and binds each response to the requested window", () => {
  const after = "A".repeat(118), next = "B".repeat(117) + "g";
  const page = { target, after, next: null, incomplete: false, items: [item, prior], status: "filed" };
  for (const boundary of [null, after]) {
    const command = { ...request, after: boundary } satisfies OwnerMemoryRequest;
    assert.deepEqual(featureCommentsRequest.parse(command), command);
    featureCommentPageFor(target, boundary).parse({ ...page, after: boundary });
  }
  for (const value of ["", 0, false, {}, item, item.eventId, after.slice(1), after + "A", after.slice(1) + "B",
    " ".repeat(118), "x".repeat(65536)])
    assert.ok(!featureCommentsRequest.safeParse({ ...request, after: value }).success);
  const parse = featureCommentPageFor(target, after);
  const withheld = { ...page, status: "unknown", items: [], incomplete: true };
  parse.parse(withheld);
  parse.parse({ ...withheld, next });
  assert.ok(!schema.safeParse(page).success);
  assert.ok(!parse.safeParse(result).success);
  for (const patch of [{ after: null }, { after: next }, { after: undefined }, { next: after }, { next },
    { next: "bad" }, { incomplete: undefined }, { target: { ...target, revision: 6 } }, { items: [prior, item] },
    { items: [item, item] }, { partial: false }, { total: 2 }, { items: [{ ...item, comment: "secret" }] }])
    assert.ok(!parse.safeParse({ ...page, ...patch }).success);
  const full = Array.from({ length: featureCommentLimit }, (_, i) =>
    ({ ...item, eventId: item.eventId.slice(0, -3) + String(999 - i) }));
  parse.parse({ ...page, items: full, next });
  assert.ok(!parse.safeParse({ ...page, items: full, incomplete: true }).success);
  assert.ok(!parse.safeParse({ ...page, items: [...full, item], next }).success);

  const selected = featureCommentPageFor(target, after, schema.parse(result).items[1]);
  selected.parse(page);
  for (const patch of [{ eventId: item.eventId }, { recordedAt: "2026-12-19T13:00:00.122Z" },
    { disposition: "idea" }, { featureRevision: 4 }, { featureRevision: 5, relation: "review" },
    { classificationRevision: 8 }]) {
    const changed = { ...page, items: [{ ...prior, ...patch }] };
    parse.parse(changed);
    assert.ok(!selected.safeParse(changed).success);
  }
});

test("browser contracts exclude the reader and its server dependencies", async () => {
  const bundle = await build({ entryPoints: ["lib/build/feature-comments-api.ts", "lib/build/product-memory-api.ts"],
    bundle: true, platform: "browser", format: "esm", outdir: "unused", write: false, metafile: true });
  assert.equal(bundle.outputFiles.length, 2);
  assert.doesNotMatch(Object.keys(bundle.metafile.inputs).join("\n"),
    /prisma|@clerk|server-only|feature-comments\.ts|routing-owner-status\.ts|review-note-(history|association|features)\.ts|store\.ts/);
  for (const output of Object.values(bundle.metafile.outputs)) assert.deepEqual(output.imports, []);
});
