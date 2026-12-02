import assert from "node:assert/strict";
import { test } from "node:test";
import { AI_ROUTED_OPERATIONS } from "../../ai/workflow-capabilities";
import { FEATURE_CARD_PROMPT, featureCard } from "../knowledge-feature-card-policy";
import { codeFeatureArea } from "../knowledge-code-policy";
import { createKnowledgeFeatureCardHandler } from "./knowledge-feature-card";
import { createLocalTextAdapter } from "./providers";

const blob = "a".repeat(40), recordId = "11111111-1111-4111-8111-111111111111";
const card = { headline: { text: "A grounded area", citations: [{ type: "code", path: "app/page.tsx", line: 1, blob }] },
  summary: { text: "It helps the user.", citations: [{ type: "code", path: "app/page.tsx", line: 1, blob }] },
  howItWorks: [{ text: "Open the page.", citations: [{ type: "code", path: "app/page.tsx", line: 1, blob }] }],
  implementation: { files: [{ path: "app/page.tsx", line: 1, description: "Owns the page.", citations: [{ type: "code", path: "app/page.tsx", line: 1, blob }] }], dataModels: [], jobs: [] },
  decisions: [{ text: "Keep it local.", citations: [{ type: "conversation", recordId, timestamp: "2026-12-02T10:00:00.000Z", role: "user" }] }],
  ownerQuotes: [{ quote: "Keep it local.", citations: [{ type: "conversation", recordId, timestamp: "2026-12-02T10:00:00.000Z", role: "user" }] }], history: [], openItems: [] } as const;

test("feature areas group Knowledge routes and shared prefixes deterministically", () => {
  assert.deepEqual(codeFeatureArea({ route: "/api/studio/knowledge/context", files: [{ path: "app/api/studio/knowledge/context/route.ts" }] }), { key: "studio/knowledge", name: "Knowledge Base" });
  assert.deepEqual(codeFeatureArea({ route: "/studio/content", files: [] }), { key: "studio/content", name: "Studio · Content" });
  assert.deepEqual(codeFeatureArea({ route: "/api/other", files: [{ path: "lib/studio/knowledge-card.ts" }] }), { key: "studio/knowledge", name: "Knowledge Base" });
});

test("feature-card schema requires citations and owner quotes from user messages", () => {
  assert.ok(featureCard.parse(card));
  assert.equal(featureCard.safeParse({ ...card, summary: { text: "No proof", citations: [] } }).success, false);
  assert.equal(featureCard.safeParse({ ...card, ownerQuotes: [{ quote: "Assistant text", citations: [{ type: "conversation", recordId, timestamp: "2026-12-02T10:00:00.000Z", role: "assistant" }] }] }).success, false);
});

test("paired-Mac card handler runs Codex in the allowlisted checkout with a read-only sandbox and no network", async () => {
  let request: { args: string[]; cwd: string; input?: string } | undefined;
  const adapter = createLocalTextAdapter("codex", async value => {
    if (value.args.includes("--version")) return { stdout: "1.2.3", stderr: "" };
    if (value.args.includes("--help")) return { stdout: "--ignore-user-config --ignore-rules --ephemeral --output-schema --json", stderr: "" };
    if (value.args[0] === "login") return { stdout: "Logged in using ChatGPT", stderr: "" };
    request = value;
    return { stdout: `${JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: JSON.stringify(card) } })}\n${JSON.stringify({ type: "turn.completed" })}`, stderr: "" };
  });
  const handler = createKnowledgeFeatureCardHandler({ adapter: () => adapter, usage: async () => ({}), deviceId: "fixture-mac", enabled: () => true, repositories: () => ["/tmp"] });
  const result = await handler({ id: recordId, location_id: "fixture", kind: "studio.knowledge_feature_card", lease_token: recordId, attempts: 1, max_attempts: 1,
    route: { candidates: [{ kind: "device_codex", model: "fixture-model", deviceId: "fixture-mac" }] }, payload: { promptVersion: FEATURE_CARD_PROMPT, repoPath: "/tmp", areaId: recordId, areaKey: "studio/knowledge", areaName: "Knowledge Base", commit: blob,
      context: { codeMap: [{ key: "page:/", route: "/" }], allowedFiles: [{ path: "app/page.tsx", blob }], linkedExchanges: [{ messages: card.ownerQuotes[0].citations.map(citation => ({ ...citation, text: "Keep it local." })) }] } } },
    { signal: new AbortController().signal, workerId: "fixture" });
  assert.equal(result.provider, "codex"); assert.equal(result.model, "fixture-model"); assert.match(request?.cwd ?? "", /\/private\/tmp$|\/tmp$/);
  assert.deepEqual(request?.args.slice(0, 7), ["exec", "--ignore-user-config", "--ignore-rules", "--ephemeral", "--skip-git-repo-check", "--sandbox", "read-only"]);
  assert.ok(request?.args.includes('web_search="disabled"')); assert.ok(!request?.args.includes("features.shell_tool=false"));
});

test("feature cards are Research-family and subscription-only", () => {
  assert.equal(AI_ROUTED_OPERATIONS.knowledge_feature_card.family, "research");
  assert.deepEqual(AI_ROUTED_OPERATIONS.knowledge_feature_card.kinds, ["device_codex", "device_claude"]);
});
