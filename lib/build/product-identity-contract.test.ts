import assert from "node:assert/strict";
import test from "node:test";
import { nodeSpec } from "./contract";

const base = {
  kind: "feature", app: "both", product: "studio", name: "Library", naming: "owner",
  purpose: "Add video", intent: "Keep notes", journey: "Paste a URL", observed: "Awaiting review",
  sourceRevision: "r1", sourceRefs: [], coverage: "confirmed", freshness: "unknown", checks: [],
};
const change = { actorId: "owner", at: "2026-12-19T13:00:00.000Z", revision: 2, aliases: ["Add video"], priorKeys: ["area:video"] };
const productIdentity = { version: 1, primaryArea: "Studio", confirmations: [change] };
const valid = { ...base, productIdentity };

test("legacy features still parse and only confirmed owner subjects can carry identity", () => {
  assert.deepEqual(nodeSpec.parse(base), base);
  assert.deepEqual(nodeSpec.parse(valid), valid);
  assert.equal(nodeSpec.safeParse({ ...base, kind: "process" }).success, false);
  for (const patch of [{ kind: "page" }, { kind: "rule" }, { kind: "resource" }, { kind: "process" },
    { naming: "derived" }, { coverage: "inferred" }, { name: "x".repeat(161) },
    { draft: { purpose: "Draft", journey: "Open", at: change.at, from: "review", features: [] } }])
    assert.equal(nodeSpec.safeParse({ ...valid, ...patch }).success, false);
});

test("reject malformed attribution, unbounded history, duplicate confirmations and other fragment namespaces", () => {
  const validIdentity = (patch: object) => nodeSpec.safeParse({ ...base, productIdentity: { ...productIdentity, ...patch } }).success;
  for (const patch of [{ version: 2 }, { primaryArea: "Unknown" }, { hidden: true }, { confirmations: [] },
    { confirmations: Array.from({ length: 33 }, (_, i) => ({ ...change, revision: i + 1, aliases: [], priorKeys: [] })) }])
    assert.equal(validIdentity(patch), false);
  for (const patch of [{ actorId: "" }, { at: "yesterday" }, { author: "other" }, { aliases: [" "] },
    { aliases: Array.from({ length: 13 }, (_, i) => String(i)) }, { priorKeys: ["job:task"] },
    { priorKeys: ["page:library"] }, { priorKeys: ["file-a"] }, { priorKeys: ["area:bad--key"] }])
    assert.equal(validIdentity({ confirmations: [{ ...change, ...patch }] }), false);
  const next = { ...change, revision: 3, aliases: [], priorKeys: [] };
  for (const patch of [{ revision: 1 }, { revision: 2 }, { aliases: [" ADD    VIDEO "] }, { priorKeys: change.priorKeys }])
    assert.equal(validIdentity({ confirmations: [change, { ...next, ...patch }] }), false);
});
