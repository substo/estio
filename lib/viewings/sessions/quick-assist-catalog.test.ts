import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";

// Use the real listing, PATCH and answer handlers, with only external dependencies simulated.
test("quick assist rechecks the exact current account catalog before save and answer", async () => {
    const locationId = "office";
    const context = { sessionId: "session", locationId, clerkUserId: "clerk" as string | null, role: "admin" };
    const selected = "chatgpt_subscription:new-model";
    const session = { locationId, sessionKind: "quick_translate", messages: [], assistAnswerModel: selected };
    let catalog = [selected];
    const writes: unknown[] = [];
    const calls: unknown[] = [];
    const scopes: unknown[] = [];
    const originals = new Map<string, NodeModule | undefined>();
    function stub(name: string, exports: object) {
        const path = require.resolve(name);
        originals.set(path, require.cache[path]);
        require.cache[path] = { exports, loaded: true } as NodeModule;
    }
    stub("@/lib/viewings/sessions/auth", { resolveViewingSessionRequestContext: async () => context });
    stub("@/lib/viewings/sessions/translation-engines", { getLocationTranslationEngines: async () => [] });
    stub("@/lib/ai/provider-model-catalog", { getStoredProviderModels: async () => [],
        getStoredProviderModelOptions: async (scope: unknown) => {
            assert.deepEqual(scope, { provider: "openai_api", scopeType: "LOCATION", scopeId: locationId });
            return [{ value: "openai:gpt-4o-mini" }];
        } });
    stub("@/lib/ai/usage-metering", { securelyRecordAiUsage: async () => undefined });
    stub("@/lib/ai/location-google-key", { resolveLocationGoogleAiApiKey: async () => null });
    stub("@/lib/ai/location-openai-key", { resolveLocationOpenAiApiKey: async () => "private-test-key" });
    stub("@/lib/ai/llm", { callLLMWithMetadata: async () => { calls.push("paid"); throw Error("Unexpected paid request"); } });
    stub("@/lib/ai/chatgpt-subscription", {
        getChatGptSubscriptionModelPickerState: async (scope: string, actor?: string) => {
            scopes.push([scope, actor]);
            return { models: catalog.map(value => ({ value })), defaultModel: catalog[0] ?? "" };
        },
        callChatGptSubscriptionWithMetadata: async (model: string, prompt: string, _: unknown, options: { executionContext: unknown }) => {
            calls.push([model, options.executionContext]);
            assert.match(prompt, /Synthetic question/);
            return { text: "Synthetic answer", model: "new-model", usage: {} };
        },
    });
    stub("@/lib/db", {
        user: { findFirst: async ({ where }: { where: unknown }) => {
            assert.deepEqual(where, { clerkId: "clerk", locations: { some: { id: locationId } } });
            return { id: "staff" };
        } },
        viewingSession: { findFirst: async () => session, findUnique: async () => session, update: async (input: unknown) => writes.push(input) },
    });
    try {
        const { GET } = require("@/app/api/viewings/sessions/[id]/translation-engines/route");
        const { POST } = require("@/app/api/viewings/sessions/[id]/assistant/route");
        const { PATCH } = require("@/app/api/viewings/sessions/[id]/assist-model/route");
        const params = { params: Promise.resolve({ id: "session" }) };
        const req = (method: string, model = selected) => new NextRequest("https://example.test/fixture", {
            method, ...(method === "GET" ? {} : { body: JSON.stringify({ model, kind: "answer", prompt: "Synthetic question" }) }),
        });
        const response = await (await GET(req("GET"), params)).json();
        assert.equal(response.modelOptions.assistant[0].value, selected);
        assert.equal(response.modelOptions.transcribe.some((model: {value:string}) => model.value === selected), false);
        assert.doesNotMatch(JSON.stringify(response), /private-test-key/);
        assert.equal((await PATCH(req("PATCH"), params)).status, 200);
        assert.equal((await POST(req("POST"), params)).status, 200);
        assert.deepEqual(calls, [[selected, { executionMode: "interactive", locationId, userId: "staff" }]]);
        assert.deepEqual(scopes, Array(3).fill([locationId, "staff"]));

        catalog = [];
        assert.equal((await PATCH(req("PATCH"), params)).status, 400);
        assert.equal((await POST(req("POST"), params)).status, 409);
        assert.equal((await POST(req("POST", "automatic"), params)).status, 409);
        assert.equal(writes.length, 1);
        assert.equal(calls.length, 1, "a removed model never runs or silently switches to the paid connection");

        context.clerkUserId = null;
        context.role = "agent";
        await GET(req("GET"), params);
        assert.deepEqual(scopes.at(-1), [locationId, undefined]);
        context.role = "client";
        assert.equal((await GET(req("GET"), params)).status, 401);
        assert.equal(scopes.length, 7);
    } finally {
        for (const [path, original] of originals) {
            if (original) require.cache[path] = original;
            else delete require.cache[path];
        }
    }
});
