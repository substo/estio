import assert from "node:assert/strict";
import test from "node:test";
import { type MemorySuggestion, memorySuggestions, parseMemoryChange, readMemorySuggestions } from "./creator-memory";
import { brainstormFields, brainstormMessage } from "./video-brainstorm";
import { AGENT_PROMPT_V5, readAgentResult, type AgentSnapshot } from "./agent-policy";
import { scriptBriefSpecFor } from "./worker/script-brief";

test("saving needs an explicit category, a current version and a whole note", () => {
  const valid = { action: "save", id: null, version: 0, kind: "limit", text: "No home visits." };
  assert.deepEqual(parseMemoryChange(valid), valid);
  for (const change of [{ id: undefined }, { kind: "constructor" }, { version: null }, { id: "x" }, { action: "forget" },
    { text: "   " }, { text: "a\0b" }, { text: "a".repeat(241) }]) assert.throws(() => parseMemoryChange({ ...valid, ...change }));
});

test("the assistant proposes exact words from current comments, never a paraphrase or a source example", () => {
  const message = "We cannot install skills. We aim to teach practical design.";
  const proposed: MemorySuggestion[] = [{ kind: "limit", text: "We cannot install skills." }, { kind: "goal", text: "We aim to teach practical design." }];
  assert.deepEqual(readMemorySuggestions([...proposed, { kind: "capability", text: "We install skills." }], message), proposed);
  assert.deepEqual(readMemorySuggestions([{ kind: "unknown", text: message }], message), []);
  const snapshot: AgentSnapshot = {
    mode: "studio_agent", focus: "", message, knowledgeConsumerVersion: 1, memorySuggestionsVersion: 1,
    operation: { turnId: "test", round: 1, maxRounds: 4, mustReply: false }, conversation: [], decisions: [], plan: [],
    draft: { stages: {}, legacyDirection: null, brief: "" }, sources: [], profile: null, observations: [], ideas: [],
  };
  const reply = { step: "reply", tool: null, reply: "Try a workshop.", choices: [], proposals: [], decisions: [], research: null, plan: [] };
  const result = readAgentResult({ ...reply, memorySuggestions: proposed }, snapshot, AGENT_PROMPT_V5);
  assert.deepEqual(result, { ...reply, memorySuggestions: proposed });
  assert.deepEqual(readAgentResult(reply, snapshot, AGENT_PROMPT_V5), reply);
  const old = { ...snapshot, memorySuggestionsVersion: undefined };
  assert.throws(() => readAgentResult({ ...reply, memorySuggestions: proposed }, old, AGENT_PROMPT_V5));
  assert.doesNotMatch(scriptBriefSpecFor(old).instructions, /OPTIONAL NOTES/);
  assert.match(scriptBriefSpecFor(snapshot).instructions, /Preserve qualifiers and negation/);
  assert.match(JSON.stringify(scriptBriefSpecFor(snapshot).schema), /memorySuggestions/);
  assert.deepEqual(memorySuggestions(message, [], undefined, proposed), proposed);
});

test("feedback, named interests and draft choices cannot silently become product capabilities", () => {
  const previous = "Brainstorm three new video ideas for my brand. Use my brief and the saved brand profile. Ask me about missing product details before assuming them.";
  assert.deepEqual(memorySuggestions(previous, []), []);
  const brief = brainstormFields("Our museum", "Use real visitors", ["Try a new app"], ["New building"]);
  assert.deepEqual(memorySuggestions(brainstormMessage, [], brief), [
    { kind: "purpose", text: "Our museum" }, { kind: "preference", text: "Use real visitors" },
  ]);
  assert.deepEqual(memorySuggestions("Avoid technical terms", [
    { key: "avoid", basis: "avoid technical terms", value: "Our customers are beginners" },
  ]), [{ kind: "avoid", text: "Avoid technical terms" }]);
  assert.deepEqual(memorySuggestions("Avoid technical terms", [
    { key: "avoid", basis: "avoid technical terms", value: "Generated option" },
  ], brief), []);
  assert.deepEqual(memorySuggestions("a".repeat(300), []), []);
});
