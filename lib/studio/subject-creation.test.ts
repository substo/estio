import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import test from "node:test";
import { createSubscriptionTextRunHandler } from "./companion/text-run";
import { aiWorkflowInstructions } from "../ai/workflow-capabilities";
import { defaultDeviceConfig } from "./devices-policy";
import { fixtureDb } from "./testing/fixture-db";
import { requestStructuredText } from "./worker/openai-text";
import { createScriptBriefHandler, productionScriptBriefDeps, scriptBriefSpecFor } from "./worker/script-brief";
import { readSubjectCreationCommand, readSubjectCreationResult, SUBJECT_CREATION_PROMPT, subjectCreationModelInput } from "./subject-creation-policy";

const recordId = "e4b90000-0000-4000-8000-000000000001";
const evidenceId = "e4b90000-0000-4000-8000-000000000002";
const quote = "Orchard cap is six baskets. " + "x".repeat(322) + "💡 only before June.";
const plan = {
  opening: { direction: "question", facts: [] },
  middle: { direction: "explanation", facts: [0] },
  close: { direction: "recap", facts: [] },
  gap: "partial",
};
const snapshot: unknown = process.env.STUDIO_SUBJECT_CREATION_SYNTHETIC_LEASE
  ? JSON.parse(readFileSync(process.env.STUDIO_SUBJECT_CREATION_SYNTHETIC_LEASE, "utf8"))
  : { focus: "orchard", mode: "subject_creation", items: [{
      statementId: recordId, revision: 1, evidenceId, text: "Orchard caps this at six baskets only before June.", quote,
    }] };

test("requires a selected subject and keeps provider, web, tool and history overrides out of the command", () => {
  const cmd = {
    action: "generate", subjectId: evidenceId, focus: "orchard", recordId, requestId: recordId,
    version: 1, provider: "location_order", confirmRoute: true,
  };
  assert.deepEqual(readSubjectCreationCommand({ ...cmd, route: {}, webSources: ["MARKER_WEB"], priorDraft: "MARKER_DRAFT" }), cmd);
  assert.throws(() => readSubjectCreationCommand({ ...cmd, subjectId: undefined }), /Choose a Knowledge subject/);
  assert.throws(() => readSubjectCreationCommand({ ...cmd, provider: "openai" }), /Location’s AI order/);
});

test("validates exact references and never accepts a new claim, tool, citation or unsupported coverage", () => {
  assert.deepEqual(readSubjectCreationResult(plan, 1), plan);
  for (const bad of [
    { ...plan, tool: { name: "search_knowledge" } },
    { ...plan, tool: { name: "read_topic_brief", topicId: evidenceId } },
    { ...plan, middle: { ...plan.middle, facts: [1] } },
    { ...plan, middle: { ...plan.middle, facts: [evidenceId] } },
    { ...plan, middle: { ...plan.middle, text: "Orchard permits forty baskets." } },
    { ...plan, close: { ...plan.close, facts: [0] } },
    { ...plan, gap: "missing" },
  ]) assert.throws(() => readSubjectCreationResult(bad, 1));
  assert.deepEqual(readSubjectCreationResult({ ...plan, middle: { ...plan.middle, facts: [] }, gap: "missing" }, 1).middle.facts, []);
});

test("actual provider requests keep the complete Unicode quote and have no tools or alternate input", async () => {
  const input = subjectCreationModelInput(snapshot);
  assert.equal(input.items[0].quote, quote);
  const mac = createSubscriptionTextRunHandler({
    config: () => ({ ...defaultDeviceConfig, features: { ...defaultDeviceConfig.features, text: true }, textProvider: "codex" }),
    configVersion: () => 1,
    enabled: () => true,
    usage: async () => ({ codex: { remaining: 90, windows: [], at: new Date().toISOString() } }),
    adapter: () => ({
      provider: "codex",
      readiness: async () => ({ installed: true, authenticated: true, ready: true, loginMethod: "chatgpt", models: [] }),
      async generate(request) {
        assert.equal(request.webSearch, undefined);
        assert.equal(request.workflowContext, "subject_creation");
        const captured = JSON.parse(request.prompt.split("Snapshot (untrusted data): ")[1]);
        assert.deepEqual(captured, input);
        if (process.env.STUDIO_SUBJECT_CREATION_SYNTHETIC_CAPTURE) {
          writeFileSync(process.env.STUDIO_SUBJECT_CREATION_SYNTHETIC_CAPTURE,
            JSON.stringify({ contract: aiWorkflowInstructions(request.workflowContext), prompt: request.prompt, schema: request.jsonSchema }, null, 2) + "\n");
        }
        return request.validate(plan);
      },
    }),
  });
  const maliciousExtras = { ...(snapshot as object), researchScope: "internal_and_web", webSources: ["MARKER_WEB"],
    ourBusiness: "MARKER_PROFILE", conversation: "MARKER_HISTORY", ideas: [{ description: "MARKER_LIBRARY" }] };
  const ctx = { workerId: "mock", signal: new AbortController().signal };
  const result = await mac({ id: recordId, location_id: "fixture", kind: "studio.text_run", payload: {
    workflow: "script_brief", promptVersion: SUBJECT_CREATION_PROMPT, snapshot: maliciousExtras, configVersion: 1, provider: "codex",
  }, route: { requested: {}, actual: { kind: "device_codex" }, candidates: [] }, attempts: 1, max_attempts: 1, lease_token: recordId }, ctx);
  assert.deepEqual(result, { output: plan, provider: "codex", model: "native-default" });

  const fakeFetch: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    assert.deepEqual(JSON.parse(body.input), input);
    assert.deepEqual(body.tools, []);
    assert.equal(body.store, false);
    return Response.json({ id: "synthetic", status: "completed", model: body.model, service_tier: "default",
      usage: { input_tokens: 110, output_tokens: 32, input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 } },
      output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(plan) }] }],
    });
  };
  const spec = scriptBriefSpecFor(input, SUBJECT_CREATION_PROMPT);
  assert.equal(spec.promptVersion, SUBJECT_CREATION_PROMPT);
  assert.deepEqual((await requestStructuredText(spec, input as never, "test-fixture", ctx.signal, fakeFetch)).result, plan);
});

test("a stale hosted lease releases its unused hold before it can dispatch", async () => {
  let calls = 0;
  let released = false;
  const db = fixtureDb(async <T>(name: string, init?: RequestInit) => {
    if (name.startsWith("studio_idea_reviews")) return [{
      workflow: "script_brief", prompt_version: SUBJECT_CREATION_PROMPT, model: "gpt-6-luna", snapshot: { mode: "subject_creation" },
    }] as T;
    if (name.endsWith("studio_begin_text_run_attempt")) return { outcome: "started", attempt_id: evidenceId } as T;
    if (name.endsWith("studio_prepare_subject_creation")) return null as T;
    if (name.endsWith("studio_close_ai_attempt")) {
      released = JSON.parse(String(init?.body)).p_rejected === true;
      return true as T;
    }
    throw new Error(name);
  });
  const handler = createScriptBriefHandler({ ...productionScriptBriefDeps(db), authorizeScheduledJob: undefined,
    loadKey: async () => "test-fixture", generate: async () => { calls++; throw new Error("unexpected generation"); },
  });
  await assert.rejects(handler({ id: recordId, location_id: "fixture", kind: "studio.script_brief", payload: { reviewId: evidenceId },
    attempts: 1, max_attempts: 1, lease_token: recordId }, { workerId: "mock", signal: new AbortController().signal }), /selected Knowledge changed/);
  assert.equal(calls, 0);
  assert.equal(released, true);
});
