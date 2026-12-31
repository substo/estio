import test from "node:test";
import assert from "node:assert/strict";
import { runCrmRoute, type CrmRoutePlan } from "@/lib/ai/crm-routing";
import { AiRouteUnavailableError } from "@/lib/ai/route-errors";

// Run the campaign worker and CRM dispatcher. Stub only storage, admission inputs and provider adapters.
test("campaign scoring does not replay a failed request or escape subscription-only mode", async () => {
    const model = "chatgpt_subscription:current";
    const campaign = {
        id: "campaign", status: "processing", collectionStatus: "done", scoringModel: model, fallbackPolicy: "same_provider",
    };
    const candidate = { id: "candidate", contact: {}, aiReviewStatus: "pending" };
    const calls: string[] = [];
    const originals = new Map<string, NodeModule | undefined>();
    function stub(name: string, exports: object) {
        const path = require.resolve(name);
        originals.set(path, require.cache[path]);
        require.cache[path] = { exports, loaded: true } as NodeModule;
    }
    stub("@/lib/db", {
        propertyMatchCampaign: {
            findFirst: async () => campaign, findUnique: async () => campaign, update: async () => campaign,
        },
        propertyMatchCandidate: {
            findFirst: async () => candidate,
            findMany: async ({ where }: { where: { contact?: unknown } }) => where.contact ? [] : [candidate],
            updateMany: async ({ data }: { data: { aiReviewStatus: string } }) => {
                candidate.aiReviewStatus = data.aiReviewStatus;
                return { count: 1 };
            },
        },
        message: { findMany: async () => [] },
    });
    stub("@/lib/locations/market-context", { getLocationMarketContext: async () => ({}) });
    stub("@/lib/ai/crm-route-loader", {
        loadCrmRoutePlan: async ({ hintModel, explicitModel }: { hintModel: string; explicitModel: boolean }) => {
            assert.equal(hintModel, model);
            assert.equal(explicitModel, true);
            return {
                operation: "crm_text", requested: { kind: "chatgpt_subscription", model: "current" }, skipped: [],
                steps: [
                    { kind: "chatgpt_subscription", model: "current", label: "Subscription", paid: false },
                    { kind: "openai_key", model: "paid", label: "Paid backup", paid: true },
                ],
            };
        },
        runLocationCrmRoute: (plan: CrmRoutePlan, _: unknown, _estimate: unknown, execute: Parameters<typeof runCrmRoute>[1]) => runCrmRoute(plan, execute),
    });
    stub("@/lib/ai/openai-models", {
        OPENAI_MODEL_VALUE_PREFIX: "openai:", stripOpenAiModelPrefix: (id: string) => id,
        resolveOpenAiApiKey: async () => { calls.push("paid"); throw new Error("Reached paid adapter"); },
    });
    let outcome = "";
    stub("@/lib/ai/chatgpt-subscription", {
        withChatGptSubscriptionModelPrefix: (id: string) => "chatgpt_subscription:" + id,
        callChatGptSubscriptionWithMetadata: async (id: string, _: unknown, _input: unknown, options: { executionContext: unknown }) => {
            assert.deepEqual(options.executionContext, { executionMode: "background", locationId: "office", userId: null });
            calls.push(id);
            if (outcome === "missing") throw new AiRouteUnavailableError("No current connection");
            if (outcome === "interrupted") throw new Error("Lost response after generation");
            return { text: "invalid json", model: "current", usage: {} };
        },
    });
    try {
        const { processPropertyMatchCampaignBatch } = require("./service");
        for (const [failure, policy, expected] of [
            ["missing", "same_provider", [model]],
            ["interrupted", "allow_paid", [model]],
            ["invalid response", "allow_paid", [model]],
            ["missing", "allow_paid", [model, "paid"]],
        ] as const) {
            outcome = failure;
            campaign.fallbackPolicy = policy;
            candidate.aiReviewStatus = "pending";
            calls.length = 0;
            const result = await processPropertyMatchCampaignBatch({ locationId: "office", campaignId: campaign.id, limit: 1 });
            assert.deepEqual(calls, expected, failure);
            assert.equal(result.failed, 1);
            assert.equal(candidate.aiReviewStatus, "failed");
        }
    } finally {
        for (const [path, original] of originals) {
            if (original) require.cache[path] = original;
            else delete require.cache[path];
        }
    }
});
