import assert from "node:assert/strict";
import test from "node:test";
import { resolveCrmWorkflowCapabilities } from "./crm-workflow-capabilities";
import { isLikelyPropertyImageAnalysisModel, modelSupportsTask } from "./model-capabilities";
import { quickAssistModelOptions } from "../viewings/sessions/quick-assist-models";
import { buildLiveAssistantPrompt } from "../viewings/sessions/assistant-prompt";
import { AI_ROUTED_OPERATIONS, AI_WORKFLOW_CONTRACT_VERSION } from "./workflow-capabilities";

test("eligible hosted text subscription cannot unlock API audio, vision or image adapters", () => {
  const sources = { hosted_subscription: { eligible: true } };
  assert.equal(resolveCrmWorkflowCapabilities({ app: "estio", workflow: "live_assistant", sources }).ready, true);
  for (const workflow of ["live_transcription", "live_translation", "replay_speech", "property_image_analysis", "property_image_generation"] as const) {
    const result = resolveCrmWorkflowCapabilities({ app: "estio", workflow, sources });
    assert.equal(result.ready, false, workflow);
    assert.equal(result.quota, "unknown");
    assert.equal(result.liveAcceptance, "unknown");
  }
  const options = quickAssistModelOptions({ google: false, openai: false, codex: { defaultModel: "chatgpt_subscription:current", models: [{ value: "chatgpt_subscription:current" }] } });
  assert.ok(options.assistant.length > 0);
  assert.deepEqual(options.transcribe, []);
  assert.equal(isLikelyPropertyImageAnalysisModel({ value: "chatgpt_subscription:gpt-5.4" }), false);
  assert.equal(modelSupportsTask({ value: "chatgpt_subscription:gpt-5.4" }, "property.image.analysis"), false);
});

test("edition and live model-listing admission are independent of generic connectivity", () => {
  const sources = { google_api: { eligible: true }, openai_api: { eligible: true } };
  assert.equal(resolveCrmWorkflowCapabilities({ app: "substo", workflow: "website_text", sources }).ready, true);
  const blocked = resolveCrmWorkflowCapabilities({ app: "substo", workflow: "live_assistant", sources });
  assert.equal(blocked.reason, "edition_unavailable");
  assert.equal(blocked.ready, false);
  assert.equal(resolveCrmWorkflowCapabilities({ app: "estio", workflow: "live_translation", sources }).ready, false);
  const listed = resolveCrmWorkflowCapabilities({ app: "estio", workflow: "live_translation", sources: { openai_api: { eligible: true, modelListed: true, checkedAt: "fixture" } } });
  assert.equal(listed.ready, true);
  assert.equal(listed.liveAcceptance, "unknown");
  assert.equal(listed.routes.find(route => route.eligible)?.checkedAt, "fixture");
});

test("the direct Gemini Live Assist prompt contains bundled capability guidance and session context", () => {
  const prompt = buildLiveAssistantPrompt({ language: "en", contact: "Fixture contact", property: "Fixture property", reference: "A-1", recentConversation: "Agent: Hello", request: "Help with a reply" });
  assert.ok(prompt.includes(AI_WORKFLOW_CONTRACT_VERSION));
  assert.match(prompt, /crm_live_assistant/);
  assert.match(prompt, /Paid API steps require a saved Location route, explicit fallback permission and enough daily, monthly and provider budget/);
  assert.match(prompt, /Substo connectivity does not unlock Estio property\/viewing workflows/);
  assert.match(prompt, /Fixture contact/);
  assert.match(prompt, /Help with a reply/);
  assert.match(prompt, /Unknown quota/);
});

test("CRM task families preserve text and media connection capabilities", () => {
  assert.equal(AI_ROUTED_OPERATIONS.crm_translation.family, "translation");
  assert.equal(AI_ROUTED_OPERATIONS.crm_extraction.family, "extraction");
  assert.equal(AI_ROUTED_OPERATIONS.crm_summary.family, "summaries");
  assert.equal(AI_ROUTED_OPERATIONS.onboarding_research.family, "research");
  assert.ok(AI_ROUTED_OPERATIONS.crm_text.kinds.includes("device_codex"));
  for (const operation of ["audio_transcription", "image_vision"] as const) {
    assert.deepEqual(AI_ROUTED_OPERATIONS[operation].kinds, ["openai_key", "gemini_key"]);
  }
});
