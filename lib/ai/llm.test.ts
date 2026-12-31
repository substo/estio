import { AI_WORKFLOW_CONTRACT_VERSION } from "./workflow-capabilities";
import test from "node:test";
import assert from "node:assert/strict";

import { buildGenerationConfig, callLLMWithMetadata } from "./llm";

test("buildGenerationConfig preserves zero Gemini thinking budget", () => {
    const config = buildGenerationConfig({
        jsonMode: true,
        temperature: 0,
        maxOutputTokens: 512,
        thinkingBudget: 0,
    }, "gemini-2.5-flash");

    assert.deepEqual(config, {
        responseMimeType: "application/json",
        temperature: 0,
        maxOutputTokens: 512,
        thinkingConfig: {
            thinkingBudget: 0,
        },
    });
});

test("buildGenerationConfig omits invalid Gemini thinking budget", () => {
    const config = buildGenerationConfig({
        jsonMode: false,
        thinkingBudget: -1,
    });

    assert.deepEqual(config, {
        responseMimeType: "text/plain",
    });
});

test("callLLMWithMetadata routes openai-prefixed models through Responses API", async () => {
    const originalFetch = globalThis.fetch;
    const originalApiKey = process.env.OPENAI_API_KEY;
    const requests: Array<{ url: string; init?: RequestInit }> = [];

    process.env.OPENAI_API_KEY = "sk-test";
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        requests.push({ url: String(url), init });
        return new Response(JSON.stringify({
            output_text: "hello from openai",
            usage: {
                input_tokens: 12,
                output_tokens: 7,
                total_tokens: 19,
                input_tokens_details: { cached_tokens: 3 },
            },
        }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;

    try {
        const result = await callLLMWithMetadata(
            "openai:gpt-test",
            "System instructions",
            "User input",
            { temperature: 0.2, maxOutputTokens: 64, jsonMode: true, allowEstioGlobal: true }
        );

        assert.equal(result.text, "hello from openai");
        assert.equal(result.provider, "openai");
        assert.equal(result.model, "gpt-test");
        assert.equal(result.usage.promptTokens, 12);
        assert.equal(result.usage.completionTokens, 7);
        assert.equal(result.usage.totalTokens, 19);
        assert.equal(result.usage.cachedContentTokens, 3);
        assert.equal(requests.length, 1);
        assert.equal(requests[0].url, "https://api.openai.com/v1/responses");
        assert.equal((requests[0].init?.headers as Record<string, string>).Authorization, "Bearer sk-test");

        const body = JSON.parse(String(requests[0].init?.body || "{}"));
        assert.equal(body.model, "gpt-test");
        assert.match(body.instructions, new RegExp(AI_WORKFLOW_CONTRACT_VERSION));
        assert.match(body.instructions, /CRM text .* follows the Location's order and task model/);
        assert.match(body.instructions, /A started or uncertain run is never replayed/);
        assert.ok(body.instructions.endsWith("System instructions"));
        assert.equal(body.input, "User input");
        assert.equal(body.max_output_tokens, 64);
    } finally {
        globalThis.fetch = originalFetch;
        if (originalApiKey === undefined) {
            delete process.env.OPENAI_API_KEY;
        } else {
            process.env.OPENAI_API_KEY = originalApiKey;
        }
    }
});

test("OpenAI JSON mode uses a strict schema when one is supplied", async () => {
    const originalFetch = globalThis.fetch;
    const originalApiKey = process.env.OPENAI_API_KEY;
    process.env.OPENAI_API_KEY = "sk-test";
    let body: any = null;
    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
        body = JSON.parse(String(init?.body || "{}"));
        return new Response(JSON.stringify({
            output_text: "{\"ok\":true}",
            usage: {},
        }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;

    try {
        await callLLMWithMetadata("openai:gpt-test", "System", "Input", {
            jsonMode: true,
            allowEstioGlobal: true,
            jsonSchemaName: "test_response",
            jsonSchema: {
                type: "object",
                properties: { ok: { type: "boolean" } },
                required: ["ok"],
            },
        });
        assert.equal(body.text.format.type, "json_schema");
        assert.equal(body.text.format.name, "test_response");
        assert.equal(body.text.format.strict, true);
        assert.deepEqual(body.text.format.schema.required, ["ok"]);
    } finally {
        globalThis.fetch = originalFetch;
        if (originalApiKey === undefined) delete process.env.OPENAI_API_KEY;
        else process.env.OPENAI_API_KEY = originalApiKey;
    }
});

test("callLLMWithMetadata fails before calling OpenAI when no key is configured", async () => {
    const originalFetch = globalThis.fetch;
    const originalApiKey = process.env.OPENAI_API_KEY;
    let fetchCalls = 0;

    delete process.env.OPENAI_API_KEY;
    globalThis.fetch = (async () => {
        fetchCalls += 1;
        return new Response("{}", { status: 200 });
    }) as typeof fetch;

    try {
        await assert.rejects(
            () => callLLMWithMetadata("openai:gpt-test", "System instructions", "User input"),
            /No authorized OpenAI API connection is configured for this location\./
        );
        assert.equal(fetchCalls, 0);
    } finally {
        globalThis.fetch = originalFetch;
        if (originalApiKey === undefined) {
            delete process.env.OPENAI_API_KEY;
        } else {
            process.env.OPENAI_API_KEY = originalApiKey;
        }
    }
});
