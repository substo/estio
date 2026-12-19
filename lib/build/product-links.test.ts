import assert from "node:assert/strict";
import test from "node:test";
import { productMap } from "./features";
import { parseProductHash, productDisplayKey, productHash, productLinkQuery, productLinkResult } from "./product-links";

test("typed destinations round-trip without reserving any valid raw ID prefix", () => {
  for (const id of ["job:x", "subject:x", "external-t3:a:b", "process:old", "A.b_c-0", "a".repeat(120)]) {
    assert.deepEqual(parseProductHash("#" + encodeURIComponent(id)), { kind: "legacy", id });
    for (const kind of ["job", "subject"] as const) {
      const hash = productHash({ kind, id });
      assert.equal(hash, `#!${kind}/${id}`);
      assert.deepEqual(parseProductHash(new URL("/dearbuild" + hash, "https://example.invalid").hash), { kind, id });
    }
  }
  const key = "page:" + "x".repeat(120);
  assert.deepEqual(parseProductHash("#" + key), { kind: "legacy", id: key });
  assert.throws(() => productHash({ kind: "job", id: key }));
});

test("reject malformed links, mixed lookups and caller-supplied authority", () => {
  const app = "estio";
  for (const hash of ["", "#", "##id", "id", "#%ZZ", "#a%253Ab", "#a%00", "#a?x", "#a/b", "#!item/abc",
    "#!job/", "#!job//id", "#!subject/id%2Fother", "#!job/" + "a".repeat(121), "#" + "x".repeat(121),
    "#process:" + "a".repeat(512), "#" + "%41".repeat(513)]) {
    assert.equal(parseProductHash(hash), null);
    assert.equal(productLinkQuery.safeParse({ app, hash }).success, false);
  }
  for (const patch of [{ app: "both" }, { app: null }, { app: "unknown" }, { alias: "A" }, { projectId: "other" },
    { actor: "admin" }, { generated: false }, { id: "another" }, { hash: {} }, { route: "/studio" }])
    assert.equal(productLinkQuery.safeParse({ app, hash: "#id", ...patch }).success, false);
  for (const alias of ["  ", "x".repeat(161), [], null])
    assert.equal(productLinkQuery.safeParse({ app, alias }).success, false);
});

test("the unfiltered Product map can veto stale links even when byId lost the collision", () => {
  const input = { edges: [], jobs: [], nodes: [
    { id: "cron", spec: { name: "One", kind: "resource", purpose: "Run", sourceRefs: ["app/api/cron/run-it/route.ts"] } },
    { id: "queue", spec: { name: "Two", kind: "resource", purpose: "Run", sourceRefs: ["lib/queue/run_it.ts"] } },
    { id: "process:run-it:queue", spec: { name: "Three", kind: "feature", purpose: "Unrelated" } },
  ] };
  const map = productMap(input);
  assert.equal(map.byId.has("process:run-it"), false);
  assert.equal(productDisplayKey(map, "process:run-it"), "conflict");
  assert.equal(productDisplayKey(map, "process:run-it:queue"), "conflict");
  assert.equal(productDisplayKey(map, "process:run-it:cron"), "present");
  assert.equal(productDisplayKey(map, "process:other"), "absent");
});

test("the browser contract allows only bounded display fields, even on a successful response", () => {
  const job = { kind: "job", id: "job:old", title: "Work", state: "revoked" };
  assert.deepEqual(productLinkResult.parse(job), job);
  for (const bad of [{ ...job, title: "x".repeat(4001) }, { ...job, state: "unrecognized" },
    { ...job, checkpoint: {} }, { ...job, scope: [] }, { kind: "job", id: job.id },
    { kind: "subject", id: "subject", primaryArea: "Studio", aliases: [] },
    { kind: "display", id: "feature", primaryArea: "Studio" }, { kind: "review", candidateIds: [] },
    { kind: "unknown", message: "private" }, { kind: "choose-app", id: "fallback" }])
    assert.equal(productLinkResult.safeParse(bad).success, false);
});
