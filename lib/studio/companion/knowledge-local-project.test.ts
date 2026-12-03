import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createKnowledgeLocalProjectHandler } from "./knowledge-local-project";
import type { LocalTextAdapter, TextRequest } from "./providers";

test("the project loop preserves numbered owner evidence and rejects unverified paths and invented quotes", async t => {
  const root = await mkdtemp(join(tmpdir(), "knowledge-local-project-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync("/usr/bin/git", args, { cwd: root });
  git("init", "--quiet");
  await writeFile(join(root, "review.ts"), 'export const reviewLabel = "Review updates";\n');
  git("add", "review.ts");
  git("-c", "user.name=Tester", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "Fixture");
  const branch = git("branch", "--show-current").toString().trim();
  const first = git("show", "-s", "--format=%cI").toString().trim();
  const timestamp = new Date(Date.parse(first) - 1000).toISOString();
  const later = new Date(Date.parse(first) + 1000).toISOString();
  let expectHistory = false;
  const ownerWords = "Put actionable updates together.";
  const candidate = {
    action: "add", kind: "behaviour", topic: ["Knowledge Base", "Updates"], statement: "Users can review updates.",
    lens: "feature", targetId: null, message: 0, quote: ownerWords, code: "review.ts:1", reason: "The checkout exposes the review action.",
  };
  const generate = async <T>(request: TextRequest<T>) => {
    assert.match(request.prompt, /"message":0/);
    assert.equal(request.prompt.includes("Linked thread commit context"), expectHistory);
    if (expectHistory) assert.match(request.prompt, /Fixture/);
    const valid = request.validate({ items: [candidate, { ...candidate, code: "review.ts:9" },
      { ...candidate, topic: ["api"] }, { ...candidate, kind: "owner_quote", quote: "Made up wording", statement: "Made up wording" }] });
    return valid;
  };
  const adapter: LocalTextAdapter = { provider: "codex", generate, readiness: async () => ({ installed: true, authenticated: true, ready: true, models: [], loginMethod: "chatgpt" }) };
  const handler = createKnowledgeLocalProjectHandler({ deviceId: "mac", enabled: () => true, repositories: () => [root], adapter: () => adapter, usage: async () => ({}) });
  const job = {
    id: "job", location_id: "fixture", kind: "studio.knowledge_repository", lease_token: "lease", attempts: 1, max_attempts: 1,
    route: { candidates: [{ kind: "device_codex", deviceId: "mac" }] },
    payload: { phase: "extract", repoPath: root, agents: ["t3_code"], backfillDays: "all", includeCommits: false, context: { subject: "Knowledge Base", topics: [], current: [] },
      turns: [{ agent: "t3_code", conversation: "a".repeat(32), timestamp, branch, role: "user", text: ownerWords },
        { agent: "t3_code", conversation: "a".repeat(32), timestamp: later, branch, role: "assistant", text: "The checkout has that action." }] },
  };
  const ctx = { signal: AbortSignal.timeout(10_000), workerId: "fixture" };
  const result = await handler(job, ctx);
  assert.deepEqual(result.items, [{ ...candidate, targetVersion: null, conversation: "a".repeat(32), timestamp, speaker: "user" }]);
  expectHistory = true;
  const withHistory = await handler({ ...job, payload: { ...job.payload, includeCommits: true } }, ctx);
  assert.deepEqual(withHistory.items, result.items);
});
