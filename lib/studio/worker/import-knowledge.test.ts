import test from "node:test";
import assert from "node:assert/strict";
import { createImportKnowledgeHandler } from "./import-knowledge";
import { StudioJobError } from "./handlers";
import type { StudioDb } from "../db";

const job = { id: "j1", location_id: "w", lease_token: "t", attempts: 5, payload: {} } as never;
const fakeDb = (states: string[]) => { let calls = 0; return { calls: () => calls, db: { call: async () => { const state = states[Math.min(calls++, states.length - 1)]; return state === "started" ? { state, outlineId: "o1" } : { state }; } } as unknown as StudioDb }; };
const context = () => ({ signal: new AbortController().signal, workerId: "w1" });

test("extraction starts as soon as the transcript is saved, inside the same attempt", async () => {
  const f = fakeDb(["waiting_transcript", "waiting_transcript", "started"]);
  const result = await createImportKnowledgeHandler(f.db, { waitMs: 1000, pollMs: 1 })(job, context());
  assert.deepEqual(result, { outlineId: "o1" }); assert.equal(f.calls(), 3);
});

test("a transcript that is still being made is retried in seconds, not fifteen minutes later", async () => {
  const f = fakeDb(["waiting_transcript"]);
  await assert.rejects(createImportKnowledgeHandler(f.db, { waitMs: 5, pollMs: 1 })(job, context()), (e: unknown) => e instanceof StudioJobError && e.code === "knowledge_wait_transcript" && e.retryable && e.retryAfterSeconds === 10);
});
