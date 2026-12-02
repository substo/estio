import assert from "node:assert/strict";
import { test } from "node:test";
import { createKnowledgeDiscoveryHandler } from "./companion/knowledge-discovery";
import { readFile } from "node:fs/promises";
import { AI_WORKFLOW_CONTRACT_VERSION } from "../ai/workflow-capabilities";
import { createLocalTextAdapter } from "./companion/providers";
import {
  discoverySourceKey, KNOWLEDGE_DISCOVERY_KIND, KNOWLEDGE_DISCOVERY_PROMPT, pastedDiscoverySources, readDiscoveryResult,
} from "./knowledge-discovery-policy";

const candidate = {
  platform: "docs", url: "https://example.com/releases", handle: null, title: "Release notes",
  whyRelevant: "Tracks changes to the platform.", sampleEvidence: { url: "https://example.com/releases/latest", quote: "A new release is available." },
  activityHint: "Updated weekly", authority: "official", sourceType: "web_section",
};

test("Discovery validates the complete result and normalizes and deduplicates public source URLs", () => {
  const sources = (url: string, extra = {}) => ({ sources: [{ ...candidate, url, ...extra }] });
  for (const url of ["file:///tmp/test", "http://localhost", "http://192.168.1.2", "https://[::1]", "https://nas.internal/notes", "https://user@example.com"]) {
    assert.throws(() => readDiscoveryResult(sources(url)), url);
    assert.throws(() => readDiscoveryResult(sources(candidate.url, { sampleEvidence: { url, quote: "Evidence" } })), url);
  }
  assert.throws(() => readDiscoveryResult(sources(candidate.url, { extra: true })));
  assert.throws(() => readDiscoveryResult(sources("https://x.com/club", { platform: "x", sourceType: "web_page" })));
  assert.throws(() => readDiscoveryResult(sources("https://www.youtube.com/@publisher", { platform: "youtube", sourceType: "youtube_channel" })));
  const variant = { ...candidate, url: "http://www.example.com/releases/?utm_source=feed#changes" };
  assert.equal(discoverySourceKey(readDiscoveryResult({ sources: [variant] }).sources[0].url), "example.com/releases");
  assert.throws(() => readDiscoveryResult({ sources: [candidate, variant] }), /duplicate/);
  assert.throws(() => readDiscoveryResult({ sources: [{ ...candidate, handle: "@publisher" }, { ...candidate, url: "https://example.com/blog", handle: "PUBLISHER" }] }), /duplicate/);
  assert.throws(() => readDiscoveryResult({ sources: Array.from({ length: 6 }, (_, index) => ({ ...candidate, url: candidate.url + index })) }), /too many/);
  assert.throws(() => readDiscoveryResult({ sources: Array.from({ length: 26 }, (_, index) => ({ ...candidate, url: candidate.url + index })) }));
});

test("Pasted sources enter review without invented evidence or automatic approval", () => {
  const rows = pastedDiscoverySources("Try (https://example.com/releases), https://x.com/publisher or http://localhost/private.");
  assert.deepEqual(rows.map(row => [row.platform, row.sourceType, row.sampleEvidence.quote]), [
    ["website", "web_page", null], ["x", null, null],
  ]);
});

test("Discovery sends bounded subject context through the Mac web-search adapter", async () => {
  const adapter = createLocalTextAdapter("codex", async request => {
    if (request.args.includes("--version")) return { stdout: "1.2.3", stderr: "" };
    if (request.args.includes("--help")) return { stdout: "--ignore-user-config --ignore-rules --ephemeral --output-schema --json", stderr: "" };
    if (request.args[0] === "login") return { stdout: "Logged in using ChatGPT", stderr: "" };
    assert.ok(request.args.includes('web_search="live"'));
    assert.ok(request.args.includes("features.shell_tool=false"));
    assert.equal(request.args[request.args.indexOf("--model") + 1], "fixture-model");
    assert.ok(request.input?.includes(AI_WORKFLOW_CONTRACT_VERSION));
    assert.match(request.input ?? "", /knowledge_discovery.*[^]*"name":"GoHighLevel".*"goal":"Teach release changes".*"knownKeys":\["example.com\/dismissed"\]/);
    const schema = JSON.parse(await readFile(request.args[request.args.indexOf("--output-schema") + 1], "utf8"));
    assert.deepEqual(schema.required, ["sources"]);
    return { stdout: [
      JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: JSON.stringify({ sources: [candidate] }) } }),
      JSON.stringify({ type: "turn.completed" }),
    ].join("\n"), stderr: "" };
  });
  const handler = createKnowledgeDiscoveryHandler({ adapter: () => adapter, usage: async () => ({}), deviceId: "fixture-mac", enabled: () => true });
  const result = await handler({
    id: "fixture-job", location_id: "fixture", kind: KNOWLEDGE_DISCOVERY_KIND, lease_token: "fixture", attempts: 1, max_attempts: 1,
    route: { candidates: [{ kind: "device_codex", model: "fixture-model", deviceId: "fixture-mac" }] },
    payload: { promptVersion: KNOWLEDGE_DISCOVERY_PROMPT, snapshot: {
      name: "GoHighLevel", goal: "Teach release changes", lenses: ["change"], watches: [], knownKeys: ["example.com/dismissed"],
    } },
  }, { signal: new AbortController().signal, workerId: "fixture" });
  assert.deepEqual(result, { discoverySources: [candidate], provider: "codex", model: "fixture-model" });
});
