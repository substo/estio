import assert from "node:assert/strict";
import test from "node:test";
import type { StudioDb } from "../db";
import { KNOWLEDGE_SYNTHESIS_PROMPT } from "../knowledge-synthesis-policy";
import { createKnowledgeSynthesisHandler } from "./knowledge-synthesis";

const snapshot = { mode: "knowledge_synthesis", topic: { id: "t", name: "Topic" }, takeaways: [], children: [] };
const job = (payload: Record<string, unknown>) => ({
  id: "job", location_id: "loc", payload: { topicId: "topic", briefVersion: "3", briefUpdatedAt: "2026-12-13T10:00:00Z",
    promptVersion: KNOWLEDGE_SYNTHESIS_PROMPT, snapshot, ...payload }, route: {},
}) as never;
const context = { signal: new AbortController().signal } as never;

function fakeDb(current: boolean) {
  const calls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const db = { call: async (fn: string, args: Record<string, unknown>) => { calls.push({ fn, args }); return current; } } as unknown as StudioDb;
  return { db, calls };
}

test("a stale brief or input stamp skips the job before any model call", async () => {
  const { db, calls } = fakeDb(false);
  const result = await createKnowledgeSynthesisHandler(db)(job({ overviewChildren: { statements: { a: 2 }, topics: {} } }), context);
  assert.deepEqual(result, { skippedStale: true });
  assert.equal(calls[0].fn, "studio_knowledge_synthesis_current");
  assert.deepEqual(calls[0].args, {
    p_location: "loc", p_topic: "topic", p_version: "3", p_updated_at: "2026-12-13T10:00:00Z",
    p_children: { statements: { a: 2 }, topics: {} },
  });
});

test("an older job without an input stamp is still checked against the brief version", async () => {
  const { db, calls } = fakeDb(false);
  await createKnowledgeSynthesisHandler(db)(job({}), context);
  assert.equal(calls[0].args.p_children, null);
});

test("a current job with no evidence saves an empty overview without choosing a route", async () => {
  const { db } = fakeDb(true);
  const result = await createKnowledgeSynthesisHandler(db)(job({}), context);
  assert.deepEqual(result, { output: { headline: "", summary: "", brief: "", cited_insight_ids: [] }, model: null });
});

test("an unsupported snapshot is rejected permanently", async () => {
  const { db } = fakeDb(true);
  await assert.rejects(createKnowledgeSynthesisHandler(db)(job({ promptVersion: "old" }), context), /Unsupported Knowledge synthesis snapshot/);
});
