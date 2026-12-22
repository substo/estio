import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { describeRoutingDelivery, routingStatusFor, routingStatusRequest } from "./routing-owner-status-api";

const eventId = "abcdef01-2345-4678-9abc-000000000001";
const input = { action: "read-review-note-routing", eventId };
const target = { id: "feature-import", revision: 6, comparison: "matched" };
const current = { revision: 3, target, disposition: "request" };
const delivery = { state: "confirmed", sequence: 2, classificationRevision: 3, relation: "current" };
const value = { eventId, current, delivery };
const schema = routingStatusFor(eventId);

test("only the requested event, saved choice and coherent attempt result cross the boundary", () => {
  assert.deepEqual(routingStatusRequest.parse(input), input);
  for (const patch of [{ eventId: eventId.toUpperCase() }, { eventId: undefined }, { action: "inspect" },
    { evidence: {} }, { projectId: "estio-pilot" }, { classificationRevision: 1 }]) {
    assert.equal(routingStatusRequest.safeParse({ ...input, ...patch }).success, false);
  }
  assert.equal(schema.parse(null), null);
  assert.deepEqual(routingStatusFor(eventId, 3).parse(value), value);
  assert.equal(routingStatusFor(eventId, 4).safeParse(value).success, false);
  for (const patch of [{ eventId: eventId.slice(0, -1) + "2" }, { eventId: undefined }, { current: null },
    { delivery: null }, { title: "hidden" }, { talkId: "local" }, { approved: true }, { comment: "private" }]) {
    assert.equal(schema.safeParse({ ...value, ...patch }).success, false);
  }
  for (const patch of [{ revision: 0 }, { revision: 3.1 }, { revision: 2147483648 }, { disposition: "idea" },
    { disposition: "undecided" }, { target: null }, { reason: "hidden" }, { target: { ...target, title: "private" } },
    { target: { ...target, comparison: "approved" } }, { target: { ...target, revision: 0 } }]) {
    assert.equal(schema.safeParse({ ...value, current: { ...current, ...patch } }).success, false);
  }
  for (const patch of [{ state: "none" }, { state: "unknown", reason: "held" }, { state: "rejected" },
    { sequence: 0 }, { sequence: 1.5 }, { sequence: 2147483648 }, { relation: "superseded" },
    { classificationRevision: 2 }, { classificationRevision: 4, relation: "superseded" }, { classificationRevision: 0 },
    { workerId: "private" }, { threadId: "private" }, { attemptId: eventId }, { receipt: {} }, { link: "/private" }]) {
    assert.equal(schema.safeParse({ ...value, delivery: { ...delivery, ...patch } }).success, false);
  }
});

test("a bounded history follows the latest result and includes only rejected predecessors",()=>{
  const request={...input,includeAttempts:true};
  assert.deepEqual(routingStatusRequest.parse(request),request);
  assert.equal(routingStatusRequest.safeParse({...request,includeAttempts:false}).success,false);
  const history=routingStatusFor(eventId,3,true);
  const at="2026-12-22T10:00:00.000Z";
  const first={sequence:2,classificationRevision:3,state:"confirmed",attemptedAt:at,receivedAt:at};
  const prior={...first,sequence:1,classificationRevision:1,state:"verified-rejection"};
  const result={...value,attempts:[first,prior]};
  assert.deepEqual(history.parse(result),result);
  assert.equal(schema.safeParse(result).success,false);
  for (const attempts of [undefined,[],[first],[first,first],[prior,first],[{...first,state:"verified-rejection"},prior],
    [first,{...prior,state:"confirmed"}],[first,{...prior,attemptId:"private"}],[first,{...prior,receivedAt:null}],
    [first,{...prior,classificationRevision:4}],[{...first,attemptedAt:"invalid"},prior]]) {
    assert.equal(history.safeParse({...result,attempts}).success,false);
  }
  const long={...result,delivery:{...delivery,sequence:21},
    attempts:[{...first,sequence:21},...Array.from({length:19},(_,i)=>({...prior,sequence:20-i}))]};
  assert.deepEqual(history.parse(long),long);
  assert.equal(history.safeParse({...long,attempts:[...long.attempts,prior]}).success,false);
  assert.equal(history.safeParse({...result,delivery:{state:"unknown",reason:"held"}}).success,false);
});

test("absence never proves an unsent note and old results refer only to their own revision", () => {
  for (const reason of ["held", "no-evidence", "inconsistent"]) {
    const status = schema.parse({ eventId, current: null, delivery: { state: "unknown", reason } });
    assert.match(describeRoutingDelivery(status!), /Delivery is unknown/);
  }
  for (const state of ["possible-send", "verified-rejection", "confirmed"]) {
    for (const choice of [current, { ...current, target: null }, { ...current, disposition: "idea" }]) {
      const status = schema.parse({ eventId, current: choice,
        delivery: { ...delivery, state, relation: "superseded", classificationRevision: 1 } });
      assert.match(describeRoutingDelivery(status!), /only to earlier classification 1/);
    }
  }
});

test("the browser status and Product memory contracts exclude server and transport dependencies", async () => {
  const bundle = await build({ entryPoints: ["lib/build/routing-owner-status-api.ts", "lib/build/product-memory-api.ts"],
    bundle: true, platform: "browser", format: "esm", outdir: "unused", write: false, metafile: true });
  assert.equal(bundle.outputFiles.length, 2);
  assert.doesNotMatch(Object.keys(bundle.metafile.inputs).join("\n"),
    /prisma|@clerk|server-only|routing-(inbox|owner-status)\.ts|review-note-(history|association|features)\.ts|owner-request\.ts|store\.ts/);
  for (const output of Object.values(bundle.metafile.outputs)) assert.deepEqual(output.imports, []);
});
