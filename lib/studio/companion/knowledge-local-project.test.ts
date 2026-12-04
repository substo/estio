import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createKnowledgeLocalProjectHandler } from "./knowledge-local-project";
import { localProjectResult } from "../knowledge-local-project-policy";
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

test("the comparison sees the topic subtree and overview, revises a subtopic takeaway in full and rejects imprecise decisions", async () => {
  const root = await mkdtemp(join(tmpdir(), "knowledge-local-project-compare-"));
  t_after(root);
  const review = "11111111-1111-4111-8111-111111111111", sources = "22222222-2222-4222-8222-222222222222", saved = "33333333-3333-4333-8333-333333333333";
  const text = "Proposed changes arrive in Updates, where you keep, edit or skip each one.";
  const candidate = {
    action: "add", kind: "behaviour", topic: ["Knowledge", "Review and control"], statement: "Updates are reviewed in place with a word diff.",
    lens: "feature", targetId: null, targetVersion: null, message: 0, quote: "reviewed in place", code: "review.ts:1", reason: "The page shows it.",
    conversation: "a".repeat(32), timestamp: "2026-12-04T10:00:00.000Z", speaker: "user",
  };
  const context = { subject: "Substo", overview: "Subject: Substo. What it is.", topics: [],
    subtopics: [{ id: review, path: ["Knowledge", "Review and control"] }, { id: sources, path: ["Knowledge", "Sources"] }],
    current: [{ id: saved, statement: text, version: "2", topicId: review, topic: ["Knowledge", "Review and control"] }] };
  let decisions: unknown[] = [];
  let prompt = "";
  const adapter: LocalTextAdapter = { provider: "claude", readiness: async () => ({ installed: true, authenticated: true, ready: true, models: [], loginMethod: "claudeai" }),
    generate: async <T>(request: TextRequest<T>) => { prompt = request.prompt; return request.validate({ decisions }); } };
  const handler = createKnowledgeLocalProjectHandler({ deviceId: "mac", enabled: () => true, repositories: () => [root], adapter: () => adapter, usage: async () => ({}) });
  const job = { id: "job", location_id: "fixture", kind: "studio.knowledge_repository", lease_token: "lease", attempts: 1, max_attempts: 1,
    route: { candidates: [{ kind: "device_claude", deviceId: "mac" }] },
    payload: { phase: "compare", repoPath: root, agents: ["t3_code"], backfillDays: "all", includeCommits: false, context, commit: "d".repeat(40), candidates: [candidate] } };
  const ctx = { signal: AbortSignal.timeout(10_000), workerId: "fixture" };
  const decide = (extra: Record<string, unknown>) => { decisions = [{ candidate: 0, action: "update", targetId: saved, topicId: null, revised: `${text} Each change shows as a word diff.`,
    summary: "Updates are reviewed in place", reason: "Updates now show in place, so this extends the review description.", ...extra }]; return handler(job, ctx); };

  const result = await decide({});
  assert.match(prompt, /Never write that Knowledge is empty unless "current" is an empty list/);
  assert.match(prompt, /Use "update" instead of "add" whenever an existing takeaway can hold the point/);
  assert.match(prompt, /do not use phrases such as "owner statement" or "owner typed"/);
  for (const expected of [review, sources, saved, text, "Subject: Substo. What it is.", "Review and control"]) assert.ok(prompt.includes(expected), expected);
  assert.equal(result.promptVersion, "studio.knowledge-local-project.v2");
  assert.partialDeepStrictEqual(localProjectResult.parse(result).items[0], { action: "update", targetId: saved, targetVersion: "2", topicId: null,
    revised: `${text} Each change shows as a word diff.`, summary: "Updates are reviewed in place" });

  const added = await decide({ action: "add", targetId: null, topicId: sources, revised: null });
  assert.partialDeepStrictEqual(localProjectResult.parse(added).items[0], { action: "add", targetId: null, topicId: sources, revised: null });
  await assert.rejects(() => decide({ revised: null }), /without a revised takeaway/);
  await assert.rejects(() => decide({ revised: text }), /without a revised takeaway/);
  await assert.rejects(() => decide({ summary: null }), /omitted a summary/);
  await assert.rejects(() => decide({ action: "add", targetId: null, topicId: "44444444-4444-4444-8444-444444444444", revised: null }), /not part of this subject/);
  await assert.rejects(() => decide({ targetId: "55555555-5555-4555-8555-555555555555" }), /invalid candidate or target/);
  const skipped = await decide({ action: "skip", targetId: null, revised: null, summary: null, reason: "A later claim replaces it." });
  assert.partialDeepStrictEqual(localProjectResult.parse(skipped).items[0], { action: "skip", summary: null, revised: null });
});

function t_after(root: string) { process.once("beforeExit", () => { void rm(root, { recursive: true, force: true }); }); }
