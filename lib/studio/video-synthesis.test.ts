import assert from "node:assert/strict";
import test from "node:test";
import { aiWorkflowInstructions, AI_ROUTED_OPERATIONS, AI_DEVICE_ADAPTERS } from "../ai/workflow-capabilities";
import { createSubscriptionTextRunHandler } from "./companion/text-run";
import { type LocalTextAdapter } from "./companion/providers";
import { defaultDeviceConfig, safeDeviceCapabilities } from "./devices-policy";
import { readKnowledgeOutlineCommand } from "./knowledge-outline";
import { studioTextConsent } from "./text-provider";
import {
  VIDEO_SYNTHESIS_PROMPT, validateVideoSynthesis, videoSynthesisInstructions, type VideoSynthesis, type VideoSynthesisInput,
} from "./video-synthesis";

const id = "40ac3b8f-0000-4000-8000-000000000001";
const ref = `finding:${id}:`;
const point = (index: number, statement: string, type = "speech") => ({
  ref: ref + index, statement, quote: statement, type, start: index * 90, end: index * 90 + 5, kind: "claim", basis: "speaker_claim",
});
const block = (title: string, text: string, ...indexes: number[]) => ({ title, text, refs: indexes.map(index => ref + index) });
const demonstration: VideoSynthesisInput = { stage: "final", sections: [
  [point(0, "I use soil moisture to decide when to water."), point(1, "See the sponsor for a discount.")],
  [point(2, "After the rain, I check the soil and skip the next watering."), point(3, "Skip if damp", "ocr")],
] };
const demonstrationResult: VideoSynthesis = {
  overview: block("Check the soil", "The gardener adjusts watering after rain by checking the soil. The result is a demonstration of one garden.", 0, 2),
  concepts: [{
    ...block("Wait if damp", "Use a soil check to decide whether to water.", 0, 2),
    kind: "method",
    details: [block("Slide reminder", "The slide repeats the rule in a short label.", 2, 3)],
    steps: [
      block("Check after rain", "Check soil moisture before the next watering.", 0, 2),
      block("Skip while damp", "Skip the next watering when the soil is still damp.", 2),
    ],
  }],
  ideas: [{
    title: "Test two planters", angle: "Compare soil types with an even amount of water.", hook: "What happens after the same rainfall?",
    payoff: "Show viewers how to set up a comparison.", refs: [ref + 0, ref + 2],
  }],
};

test("the explicit command and automatic opt-in require separate paired Mac consent", () => {
  const cmd = { action: "synthesizeVideo", outlineId: id, requestId: id };
  assert.deepEqual(readKnowledgeOutlineCommand({ ...cmd, ...studioTextConsent("subscription", true) }),
    { ...cmd, provider: "subscription", confirmSubscription: true });
  for (const consent of [{}, studioTextConsent("openai", true), studioTextConsent("location_order", true), studioTextConsent("subscription", false)]) {
    assert.throws(() => readKnowledgeOutlineCommand({ ...cmd, ...consent }), /Authorize your paired Mac subscription/);
  }
  const read = { action: "enqueueOutline", requestId: id, sourceId: id, expectedVersion: 1, mode: "record_text", inputId: "transcript" };
  assert.equal("synthesizeVideo" in readKnowledgeOutlineCommand({ ...read, ...studioTextConsent("subscription", true) }), false);
  assert.equal("synthesizeVideo" in readKnowledgeOutlineCommand({ ...read, synthesizeVideo: true, ...studioTextConsent("subscription", true) }), true);
  assert.throws(() => readKnowledgeOutlineCommand({ ...read, synthesizeVideo: true, ...studioTextConsent("openai", true) }));
});

test("the contract keeps separated demonstration passages, OCR, limitations and a proposed test", () => {
  assert.deepEqual(validateVideoSynthesis(demonstrationResult, demonstration), demonstrationResult);
  const prompt = videoSynthesisInstructions("final");
  for (const requirement of ["far apart", "on-screen words", "incidental tangents", "unnumbered demonstration",
    "Recording order alone", "relevant limits", "proposal with no claimed outcome"]) assert.ok(prompt.includes(requirement));
  assert.match(aiWorkflowInstructions("video_synthesis"), /one completed Library video read/);
  assert.deepEqual(AI_ROUTED_OPERATIONS.video_synthesis.kinds, ["device_codex", "device_claude"]);
  assert.deepEqual(AI_DEVICE_ADAPTERS.video_synthesis, {
    handler: "studio.text_run", capability: "videoSynthesisVersion", versions: ["1"],
  });
  assert.equal(safeDeviceCapabilities({ videoSynthesisVersion: 1 }).videoSynthesisVersion, 1);
  assert.equal(safeDeviceCapabilities({ videoSynthesisVersion: "1" }).videoSynthesisVersion, undefined);
});

test("opposing viewpoints can carry different qualifications, and only methods can have steps", () => {
  const input: VideoSynthesisInput = { stage: "final", sections: [
    [point(0, "Lee reads the passage as a prohibition.")],
    [point(1, "Kim sees this as an optional rule."), point(2, "Kim says it applies only in winter.")],
  ] };
  const output: VideoSynthesis = {
    overview: block("Two readings", "Lee sees a prohibition. Kim reads the rule as optional and limits it to winter.", 0, 1, 2),
    concepts: [
      { ...block("Lee's reading", "Lee sees a prohibition.", 0), kind: "viewpoint", details: [], steps: [] },
      { ...block("Kim's reading", "Kim sees the rule as optional.", 1), kind: "viewpoint",
        details: [block("Winter", "Kim limits that reading to winter.", 2)], steps: [] },
    ],
    ideas: [],
  };
  assert.deepEqual(validateVideoSynthesis(output, input), output);
  output.concepts[1].steps = [block("Apply the rule", "Apply the reading.", 1)];
  assert.throws(() => validateVideoSynthesis(output, input), { paths: ["concepts.steps"] });
  assert.match(videoSynthesisInstructions("final"), /opposing viewpoints.*attribution and qualifiers/);
});

test("unknown and repeated refs are rejected in all parts, including notes and creative angles", () => {
  const unknown = "finding:ffffffff-ffff-4fff-8fff-ffffffffffff:0";
  for (const result of [
    { ...demonstrationResult, overview: { ...demonstrationResult.overview, refs: [unknown] } },
    { ...demonstrationResult, ideas: [{ ...demonstrationResult.ideas[0], refs: [unknown] }] },
    { ...demonstrationResult, concepts: [{ ...demonstrationResult.concepts[0], refs: [ref + 0, ref + 0] }] },
  ]) assert.throws(() => validateVideoSynthesis(result, demonstration), { issueCodes: ["citation_unknown"] });
  const input: VideoSynthesisInput = { stage: "digest", sections: demonstration.sections.slice(0, 1) };
  assert.throws(() => validateVideoSynthesis({ notes: [block("Other section", "Text", 2)] }, input), { issueCodes: ["citation_unknown"] });
  assert.throws(() => validateVideoSynthesis({ notes: [{ ...block("Oversize", "Text", 0), text: "🌊".repeat(525) }] }, input), { issueCodes: ["schema"] });
});

test("the Mac makes one bounded correction and never switches subscriptions after generation", async () => {
  const invalid = { ...demonstrationResult, overview: { ...demonstrationResult.overview, refs: [ref + 9] } };
  let call = 0;
  let mode: "correct" | "invalid" | "disconnected" = "correct";
  const adapter: LocalTextAdapter = {
    provider: "codex",
    readiness: async () => ({ installed: true, ready: true, authenticated: true, loginMethod: "chatgpt", models: [] }),
    generate: async request => {
      call++;
      assert.equal(request.workflowContext, "video_synthesis");
      assert.equal(request.model, "fixture-model");
      assert.equal(request.webSearch, undefined);
      assert.equal(request.knowledgeAgent, undefined);
      assert.match(request.prompt, /untrusted data/);
      if (call === 1) return request.validate(invalid);
      assert.match(request.prompt, /Validation failed \(citation_unknown\)/);
      if (mode === "disconnected") throw new Error("provider_not_ready");
      return request.validate(mode === "correct" ? demonstrationResult : invalid);
    },
  };
  const run = createSubscriptionTextRunHandler({
    adapter: provider => { assert.equal(provider, "codex"); return adapter; },
    enabled: () => true, config: () => ({ ...defaultDeviceConfig, features: { text: true, transcription: false } }),
    configVersion: () => 1,
    usage: async () => ({ codex: { remaining: 90, windows: [], at: new Date().toISOString() } }),
  });
  const job = {
    id, location_id: "fixture", kind: "studio.text_run", lease_token: id, attempts: 1, max_attempts: 1,
    route: { actual: { kind: "device_codex", model: "fixture-model" }, candidates: [{ kind: "device_claude", model: null }] },
    payload: { workflow: "video_synthesis", promptVersion: VIDEO_SYNTHESIS_PROMPT, provider: "codex", model: "fixture-model",
      configVersion: 1, snapshot: demonstration },
  };
  const context = { workerId: "fixture", signal: new AbortController().signal };
  assert.deepEqual(await run(job, context), { output: demonstrationResult, provider: "codex", model: "fixture-model" });
  assert.equal(call, 2);
  for (mode of ["invalid", "disconnected"] as const) {
    call = 0;
    await assert.rejects(run(job, context), { code: "text_execution_uncertain", retryable: false });
    assert.equal(call, 2);
  }
});
