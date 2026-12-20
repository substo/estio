import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { describeRoutingPreview, routingPreviewFor, routingPreviewRequest } from "./routing-owner-preview-api";
import { describeRoutingDelivery } from "./routing-owner-status-api";
import { preserveNotes } from "./test-fixtures/library-routing.test.data";

const { eventId } = preserveNotes;
const request = { action: "preview-review-note-routing", eventId, classificationRevision: 2 };
const schema = routingPreviewFor(eventId, 2);
const value = { eventId, classificationRevision: 2, advice: "idea", delivery: { state: "unknown", reason: "held" } };
const attempt = { state: "possible-send", classificationRevision: 1, relation: "superseded", sequence: 1 };

test("only the requested event, exact revision and compatible advisory codes cross the boundary", () => {
  assert.deepEqual(routingPreviewRequest.parse(request), request);
  assert.equal(schema.parse(null), null);
  for (const patch of [{ classificationRevision: -1 }, { classificationRevision: 1.1 }, { classificationRevision: 2147483648 },
    { eventId: "private" }, { actor: "owner" }, { projectId: "estio-pilot" }, { snapshot: {} }, { talkId: "private" }]) {
    assert.equal(routingPreviewRequest.safeParse({ ...request, ...patch }).success, false);
  }
  assert.match(describeRoutingPreview(schema.parse(value)!), /idea/);
  assert.match(describeRoutingDelivery(schema.parse(value)!), /unknown/);
  for (const patch of [{ eventId: eventId.slice(0, -1) + "2" }, { classificationRevision: 1 }, { classificationRevision: 3 },
    { talkId: "private" }, { choices: [] }, { explanation: "hidden" }, { href: "/private" }, { approved: true },
    { advice: "suggest" }, { advice: "wait" }, { advice: "plan" }, { advice: "delivery" }, { advice: "unfiled" },
    { delivery: attempt }, { delivery: { state: "none" } }, { delivery: { ...value.delivery, reason: "inconsistent" } }]) {
    assert.equal(schema.safeParse({ ...value, ...patch }).success, false);
  }
  const earlier = { ...value, advice: "delivery", delivery: attempt };
  assert.match(describeRoutingDelivery(schema.parse(earlier)!), /earlier classification 1/);
  for (const patch of [{ classificationRevision: 2 }, { classificationRevision: 3 }, { relation: "current" },
    { sequence: 0 }, { attemptId: eventId }, { threadId: "private" }, { receipt: {} }]) {
    assert.equal(schema.safeParse({ ...earlier, delivery: { ...attempt, ...patch } }).success, false);
  }
});

test("browser contract excludes server readers and transports", async () => {
  const bundle = await build({ entryPoints: ["lib/build/routing-owner-preview-api.ts"], platform: "browser",
    bundle: true, format: "esm", write: false, metafile: true });
  assert.doesNotMatch(Object.keys(bundle.metafile.inputs).join("\n"),
    /prisma|@clerk|server-only|routing-(inbox|owner-status|owner-preview|preview|inspection)\.ts|talk-destination|store\.ts/);
  for (const output of Object.values(bundle.metafile.outputs)) assert.deepEqual(output.imports, []);
});
