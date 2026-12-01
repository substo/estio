import assert from "node:assert/strict";
import test from "node:test";
import { agentToolsFor, AGENT_PROMPT, AGENT_PROMPT_V5, agentSchemaV5, readAgentResult, type AgentSnapshot, type AgentToolCall } from "./agent-policy";
import { runAgentToolOn, type AgentToolData } from "./agent-tool-core";
import { readWebResearchSources, readResearchScope, SCRIPT_CONSUMER_PROMPT } from "./knowledge-consumer-policy";
import { safeDeviceCapabilities } from "./devices-policy";
import { scriptBriefSpecFor } from "./worker/script-brief";
import { buildBrief, type BriefInput } from "./video-assembly/brief";

const id = "10101010-1010-4010-8010-101010101010";
const snapshot = { mode: "studio_agent", operation: { mustReply: false }, observations: [] } as unknown as AgentSnapshot;
const call = (overrides: Partial<AgentToolCall>): AgentToolCall => ({ name: "search_knowledge", query: "export chapters", sourceId: null, offset: null,
  stage: null, skill: null, subjectId: null, lens: null, topicId: null, ...overrides });
const toolStep = (tool: AgentToolCall) => ({ step: "tool", tool, reply: null, choices: [], proposals: [], decisions: [], plan: [], research: null });

test("v5 requires typed Knowledge tool arguments and leaves v4 pinned", () => {
  const valid = call({ subjectId: id, lens: "feature" });
  assert.equal(readAgentResult(toolStep(valid), snapshot, AGENT_PROMPT_V5).tool?.lens, "feature");
  const read = call({ name: "read_topic_brief", query: null, topicId: id, offset: 900 });
  assert.equal(readAgentResult(toolStep(read), snapshot, AGENT_PROMPT_V5).tool?.topicId, id);
  for (const bad of [call({ lens: "unclassified" }), call({ subjectId: "foreign" }), call({ query: null }), { ...read, topicId: null }]) {
    assert.throws(() => readAgentResult(toolStep(bad), snapshot, AGENT_PROMPT_V5));
  }
  assert.ok(agentSchemaV5.properties.tool.required.includes("topicId"));
  assert.ok(!agentToolsFor(AGENT_PROMPT).includes("read_topic_brief"));
  const { subjectId: _subject, lens: _lens, topicId: _topic, ...legacy } = valid;
  assert.equal(readAgentResult(toolStep(legacy), snapshot, AGENT_PROMPT).tool?.name, "search_knowledge");
  assert.throws(() => readAgentResult(toolStep(legacy), snapshot, AGENT_PROMPT_V5));
});

test("layers precede cited takeaways and topic brief pagination retains whole citations", async () => {
  const citation = `[t:${id}]`;
  const brief = `${"x".repeat(2490)}${citation} More text.`;
  const data: AgentToolData = { sources: [], stageText: () => "", findings: async () => [], library: async () => [], knowledge: async () => [],
    topicBrief: async () => ({ brief, stale: true }),
    layers: async (query, subject, lens) => {
      assert.deepEqual([query, subject, lens], ["export chapters", id, "feature"]);
      return {
        layers: [{ id, subject: id, name: "Exports", headline: "Headline", summary: "Summary", stale: false }],
        takeaways: [{ id, evidence_id: id, source_id: id, subject_id: id, title: "Walkthrough", statement: "Supports chapters",
          quote: "Export with chapters", at: null, lens: "feature", authority: "community", unverified: true, entities: [{ name: "Substo", role: "about" }] }],
      };
    },
  };
  const result = await runAgentToolOn(data, call({ subjectId: id, lens: "feature" }), AGENT_PROMPT_V5);
  assert.deepEqual(result.items.map(item => [item.cite, item.id]), [[false, `topic:${id}`], [true, `k:${id}`]]);
  assert.deepEqual(result.items[1].takeaway, { id, lens: "feature", authority: "community", unverified: true,
    entities: [{ name: "Substo", role: "about" }] });
  const read = call({ name: "read_topic_brief", topicId: id, query: null });
  const first = await runAgentToolOn(data, read, AGENT_PROMPT_V5);
  assert.equal(first.items[0].text.length, 2490);
  assert.match(first.note ?? "", /offset 2490/);
  const next = await runAgentToolOn(data, { ...read, offset: 2490 }, AGENT_PROMPT_V5);
  assert.equal(next.items[0].text, `${citation} More text.`);
});

test("consumer prompt selection keeps pinned jobs and empty video context unchanged", () => {
  const input = { ideas: [], focus: "", ourBusiness: { summary: "Substo provides a timeline." } };
  assert.equal(scriptBriefSpecFor({ ideas: [], focus: "" }).promptVersion, "studio.script-brief.v2");
  assert.equal(scriptBriefSpecFor(input).promptVersion, SCRIPT_CONSUMER_PROMPT);
  assert.equal(scriptBriefSpecFor(input, "studio.script-brief.v2").promptVersion, "studio.script-brief.v2");
  const brief: BriefInput = { projectFile: "test.substo", editorDocs: "/docs", orientation: "landscape", beats: [], voiceFiles: [], timings: [],
    clips: [], hasVoiceover: false, music: false };
  assert.doesNotMatch(buildBrief(brief), /Our business Knowledge/);
  assert.match(buildBrief({ ...brief, businessContext: { profile: { tone: "clear" }, ourBusiness: input.ourBusiness } }),
    /Business profile facts: .*clear.*\nOur business Knowledge .*Substo provides a timeline/);
});

test("internet research scope is explicit and public structured source fields are bounded", () => {
  assert.equal(readResearchScope(undefined), "internal");
  assert.equal(readResearchScope("internal_and_web"), "internal_and_web");
  assert.throws(() => readResearchScope(true));
  assert.equal(safeDeviceCapabilities({ knowledgeWebResearchVersion: 1 }).knowledgeWebResearchVersion, 1);
  assert.equal(safeDeviceCapabilities({ knowledgeWebResearchVersion: "1" }).knowledgeWebResearchVersion, undefined);
  const source = { url: "https://example.test/docs#section", title: "Guide", quote: "An exact quote" };
  assert.deepEqual(readWebResearchSources({ sources: [source] }), [{ ...source, url: "https://example.test/docs" }]);
  assert.throws(() => readWebResearchSources({ sources: [{ ...source, url: "file:///private.txt" }] }));
  assert.throws(() => readWebResearchSources({ sources: [{ ...source, url: "https://user:password@example.test/" }] }));
  assert.throws(() => readWebResearchSources({ sources: [{ ...source, quote: "x".repeat(451) }] }));
});
