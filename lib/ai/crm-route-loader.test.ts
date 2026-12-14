import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { CrmRoutePlan } from "./crm-routing";
import { AiProviderRejectedError } from "./route-errors";

const calls: { name: string; args: Record<string, unknown> }[] = [];
let admitted = true;
mock.module(new URL("../db.ts", import.meta.url).href, { defaultExport: {} });
mock.module(new URL("../studio/db.ts", import.meta.url).href, { namedExports: {
  createStudioDb: () => ({ async call(name: string, args: Record<string, unknown>) {
    calls.push({ name, args });
    return admitted ? "synthetic-hold" : null;
  } }),
} });
mock.module(new URL("./connections-store.ts", import.meta.url).href, { namedExports: { loadAiConnections: async () => ({ connections: [] }) } });
mock.module(new URL("./routing-store.ts", import.meta.url).href, { namedExports: {
  getLocationAiBudget: async () => null, readLocationAiRouting: async () => null, toAiRouteBudget: () => null,
} });
mock.module(new URL("./pricing-engine.ts", import.meta.url).href, { namedExports: {
  calculateAiCost: async ({ inputTokens, outputTokens }: { inputTokens: number; outputTokens: number }) => (inputTokens + outputTokens) / 1_000_000,
} });

const plan: CrmRoutePlan = {
  operation: "knowledge_synthesis", family: "summaries", requested: { kind: "openai_key", model: "fixture" },
  steps: [{ kind: "openai_key", model: "fixture", label: "OpenAI API", personal: false, paid: true }],
  skipped: [], stopReason: null, switchReason: null,
};
const estimate = { inputChars: 100, outputTokens: 10, maxPaidMicros: 50_000,
  dispatch: { jobId: "job", workerId: "worker", leaseToken: "lease" } };
const zero = { model: "fixture", inputTokens: 0, outputTokens: 0, reported: true };

test("paid synthesis reserves before calling the provider and preserves absent and zero usage", async () => {
  const { runLocationCrmRoute } = await import("./crm-route-loader");
  for (const reported of [false, true]) {
    calls.length = 0;
    await runLocationCrmRoute(plan, "fixture", estimate, async () => {
      assert.equal(calls[0].name, "studio_reserve_crm_ai_spend");
      assert.deepEqual(calls[0].args.p_route, {
        actual: plan.requested, requested: plan.requested, operation: "knowledge_synthesis", switchReason: null,
        dispatchKey: "job", workerId: "worker", leaseToken: "lease",
      });
      return { ...zero, reported };
    }, value => value);
    assert.equal(calls[1].name, "studio_settle_crm_ai_spend");
    assert.equal(calls[1].args.p_cost_micros, reported ? 0 : null);
    assert.equal(calls[1].args.p_input_tokens, reported ? 0 : null);
  }

  calls.length = 0;
  admitted = false;
  await assert.rejects(runLocationCrmRoute(plan, "fixture", estimate, async () => assert.fail("Unadmitted paid transport called"), () => zero));
  assert.equal(calls.length, 1);
  admitted = true;

  for (const error of [new Error("lost reply"), new AiProviderRejectedError("credential rejected", 401)]) {
    calls.length = 0;
    await assert.rejects(runLocationCrmRoute(plan, "fixture", estimate, async () => { throw error; }, () => zero));
    assert.deepEqual(calls.map(call => call.name), ["studio_reserve_crm_ai_spend",
      ...(error instanceof AiProviderRejectedError ? ["studio_release_crm_ai_spend"] : [])]);
  }
});

test("a zero or sub-reservation Knowledge cost limit makes no paid calls", async () => {
  const { runLocationCrmRoute } = await import("./crm-route-loader");
  for (const maxPaidMicros of [0, 9999]) {
    calls.length = 0;
    await assert.rejects(runLocationCrmRoute(plan, "fixture", { ...estimate, maxPaidMicros },
      async () => assert.fail("Paid transport called"), () => zero), /per-run spending limit/);
    assert.deepEqual(calls, []);
  }
});

test("old synthesis usage without a reported marker keeps the hold", async () => {
  const { runLocationCrmRoute } = await import("./crm-route-loader");
  calls.length = 0;
  await runLocationCrmRoute(plan, "fixture", estimate,
    async () => ({ model: "fixture", inputTokens: 0, outputTokens: 0 }), value => value);
  assert.equal(calls[1].args.p_cost_micros, null);
  assert.equal(calls[1].args.p_input_tokens, null);
});

test("existing CRM text settles with the reservation estimate when usage has no calculated cost", async () => {
  const { runLocationCrmRoute } = await import("./crm-route-loader");
  calls.length = 0;
  await runLocationCrmRoute({ ...plan, operation: "crm_text" }, "fixture",
    { inputChars: estimate.inputChars, outputTokens: estimate.outputTokens },
    async () => ({ ...zero, reported: false }), value => value);
  assert.equal(calls[1].args.p_cost_micros, calls[0].args.p_estimated_micros);
  assert.equal(calls[1].args.p_input_tokens, 0);
});
