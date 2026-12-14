import assert from "node:assert/strict";
import test, { mock } from "node:test";
import type { StudioDb } from "../db";
import { KNOWLEDGE_SYNTHESIS_PROMPT } from "../knowledge-synthesis-policy";
import { AI_WORKFLOW_CONTRACT_VERSION } from "../../ai/workflow-capabilities";

let callsToProvider = 0;
let prompt = "";
let outputLimit: number | undefined;
const providerStep = { kind: "openai_key", paid: true, model: "fixture" };
mock.module(new URL("../../ai/crm-route-loader.ts", import.meta.url).href, { namedExports: {
  loadCrmRoutePlan: async () => ({ steps: [providerStep] }),
  runLocationCrmRoute: async (_plan: unknown, _loc: string, _estimate: unknown, execute: (step: typeof providerStep) => Promise<unknown>) =>
    ({ value: await execute(providerStep), step: providerStep, route: {} }),
} });
mock.module(new URL("../../ai/llm.ts", import.meta.url).href, { namedExports: {
  executeCrmRouteStep: async (_step: unknown, system: string, _input: string, options: { maxOutputTokens: number }) => {
    callsToProvider++;
    prompt = system;
    outputLimit = options.maxOutputTokens;
    return { usage: { reported: true, totalTokens: 20001, promptTokens: 20000, completionTokens: 1 } };
  },
} });
mock.module(new URL("../../ai/usage-metering.ts", import.meta.url).href, { namedExports: {
  securelyRecordAiUsage: async () => undefined,
} });
const handlerModule = import("./knowledge-synthesis");

const snapshot = { mode: "knowledge_synthesis", topic: { id: "t", name: "Topic" }, takeaways: [], children: [] };
const job = (payload: Record<string, unknown>) => ({
  id: "job", location_id: "loc", payload: { topicId: "topic", briefVersion: "3", briefUpdatedAt: "2026-12-13T10:00:00Z",
    promptVersion: KNOWLEDGE_SYNTHESIS_PROMPT, snapshot, ...payload }, route: { candidates: [providerStep] },
}) as never;
const context = { signal: new AbortController().signal } as never;

function fakeDb(current: boolean) {
  const calls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const db = { call: async (fn: string, args: Record<string, unknown>) => { calls.push({ fn, args }); return current; } } as unknown as StudioDb;
  return { db, calls };
}

test("a stale brief or input stamp skips the job before any model call", async () => {
  const { createKnowledgeSynthesisHandler } = await handlerModule;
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
  const { createKnowledgeSynthesisHandler } = await handlerModule;
  const { db, calls } = fakeDb(false);
  await createKnowledgeSynthesisHandler(db)(job({}), context);
  assert.equal(calls[0].args.p_children, null);
});

test("a current job with no evidence saves an empty overview without choosing a route", async () => {
  const { createKnowledgeSynthesisHandler } = await handlerModule;
  const { db } = fakeDb(true);
  const result = await createKnowledgeSynthesisHandler(db)(job({}), context);
  assert.deepEqual(result, { output: { headline: "", summary: "", brief: "", cited_insight_ids: [] }, model: null });
});

test("an unsupported snapshot is rejected permanently", async () => {
  const { createKnowledgeSynthesisHandler } = await handlerModule;
  const { db } = fakeDb(true);
  await assert.rejects(createKnowledgeSynthesisHandler(db)(job({ promptVersion: "old" }), context), /Unsupported Knowledge synthesis snapshot/);
});


test("hosted synthesis guards dispatch and publication with the current limits", async () => {
  const { createKnowledgeSynthesisHandler } = await handlerModule;
  const withEvidence = job({ snapshot: { ...snapshot, takeaways: [{ id: "statement", statement: "An orchard exports dates." }] } });
  const budget = { tokens: 10000, paidMicros: 20000, chargedMicros: 0, deadline: new Date(Date.now() + 30_000).toISOString() };
  const makeDb = (budgets: Array<typeof budget>) => ({
    call: async (name: string) => name === "studio_knowledge_synthesis_current" ? true : budgets.shift(),
    one: async () => null,
  }) as unknown as StudioDb;
  callsToProvider = 0;
  await assert.rejects(createKnowledgeSynthesisHandler(makeDb([{ ...budget, tokens: 10 }]))(withEvidence, context),
    { code: "knowledge_context_limit" });
  await assert.rejects(createKnowledgeSynthesisHandler(makeDb([budget, { ...budget, paidMicros: 0, chargedMicros: 10000 }]))(withEvidence, context),
    { code: "ai_route_unavailable" });
  assert.equal(callsToProvider, 0);
  await assert.rejects(createKnowledgeSynthesisHandler(makeDb([budget, budget, budget]))(withEvidence, context),
    { code: "knowledge_token_limit" });
  assert.equal(callsToProvider, 1);
  assert.match(prompt, new RegExp(AI_WORKFLOW_CONTRACT_VERSION.replaceAll(".", "\.")));
  assert.match(prompt, /Knowledge time, token and paid cost allowances/);
  assert.ok(outputLimit && outputLimit <= 4500);
});
