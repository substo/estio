import test from "node:test";
import assert from "node:assert/strict";
import { createImportKnowledgeHandler } from "./import-knowledge";
import { StudioJobError } from "./handlers";
import type { StudioDb } from "../db";

const job = { id: "j1", location_id: "w", lease_token: "t", attempts: 5, payload: {} } as never;
const context = () => ({ signal: new AbortController().signal, workerId: "w1" });

test("claimable import hands off extraction in a single call", async () => {
  let calls = 0;
  const db = { call: async () => { calls++; return { state: "started", outlineId: "o1" }; } } as unknown as StudioDb;
  assert.deepEqual(await createImportKnowledgeHandler(db)(job, context()), { outlineId: "o1" });
  assert.equal(calls, 1);
});

test("if a claimed import becomes blocked, release the slot without polling the database", async () => {
  let calls = 0;
  const db = { call: async () => { calls++; return { state: "waiting_transcript" }; } } as unknown as StudioDb;
  await assert.rejects(createImportKnowledgeHandler(db)(job, context()), (e: unknown) =>
    e instanceof StudioJobError && e.code === "knowledge_wait_transcript" && e.retryable);
  assert.equal(calls, 1);
});
