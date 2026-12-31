import assert from "node:assert/strict";
import { test } from "node:test";
import { AI_ROUTED_OPERATIONS, AI_WORKFLOW_CAPABILITIES } from "../../ai/workflow-capabilities";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { threadBranchFiles } from "./knowledge-conversation-branches";
import { FEATURE_CARD_PROMPT, areaLinkPaths, featureCard, featureCardIssues, selectLinkedExchanges, toolSummaryTouchesPaths, verbatimOwnerQuotes } from "../knowledge-feature-card-policy";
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

test("Knowledge Base splits by route segment into a parent and sub-areas", () => {
  const area = (route: string) => codeFeatureArea({ route, files: [] }).key;
  assert.equal(area("/studio/knowledge"), "studio/knowledge");
  assert.equal(area("/api/studio/knowledge/context"), "studio/knowledge");
  assert.equal(area("/studio/knowledge/subjects/[subjectId]"), "studio/knowledge/subjects");
  assert.equal(area("/studio/knowledge/subjects/[subjectId]/settings"), "studio/knowledge/sources");
  assert.equal(area("/studio/knowledge/extractions/[reviewId]"), "studio/knowledge/library");
  assert.equal(area("/studio/records/[recordId]/extract"), "studio/knowledge/library");
  assert.deepEqual(codeFeatureArea({ route: "/studio/content", files: [{ path: "lib/studio/knowledge-card.ts" }] }), { key: "studio/content", name: "Studio · Content" });
});

test("chats link to areas through touched files, edited paths and directories, never shared roots", () => {
  const paths = new Set(["app/(main)/studio/(tenant)/knowledge/subjects/[subjectId]/page.tsx", "lib/studio/knowledge-base.ts"]);
  assert.equal(toolSummaryTouchesPaths("Touched files: README.md,lib/studio/knowledge-base.ts", paths), true);
  assert.equal(toolSummaryTouchesPaths("Edited lib/studio/knowledge-base.ts; Touched files: a.ts", paths), true);
  assert.equal(toolSummaryTouchesPaths("Edited 3 files under lib/studio/", paths), false);
  assert.equal(toolSummaryTouchesPaths("Edited 3 files under app/(main)/studio/(tenant)/knowledge/", paths), true);
  assert.deepEqual([...areaLinkPaths("studio/knowledge/subjects", ["lib/studio/knowledge-base.ts", "lib/db.ts", "app/x/knowledge/subjects/page.tsx"])].sort(), ["app/x/knowledge/subjects/", "app/x/knowledge/subjects/page.tsx", "lib/studio/knowledge-base.ts"]);
  assert.equal(toolSummaryTouchesPaths("Touched files: app/x/knowledge/new-file.tsx", areaLinkPaths("studio/knowledge", ["app/x/knowledge/page.tsx"])), true);
});

test("linked exchanges keep whole owner-heavy threads first and drop exchanges without an owner message", () => {
  const m = (recordId: string, role: string, text: string) => ({ recordId, role, text });
  const list = [{ messages: [m("a", "user", "x".repeat(300)), m("a", "assistant", "ok")] }, { messages: [m("b", "assistant", "brief")] },
    { messages: [m("c", "user", "one"), m("c", "assistant", "r")] }, { messages: [m("c", "user", "two"), m("c", "assistant", "r")] }];
  const kept = selectLinkedExchanges(list, 400);
  assert.deepEqual(kept.map(item => item.messages[0].recordId), ["c", "c"]);
  assert.equal(selectLinkedExchanges(list, 10_000).length, 3);
});

test("owner quotes must be verbatim owner words", () => {
  const exchanges = [{ messages: [{ role: "user", text: "Keep it  local, please." }, { role: "assistant", text: "Keep it local." }] }];
  assert.equal(verbatimOwnerQuotes(card as never, exchanges).ownerQuotes.length, 0);
  assert.equal(verbatimOwnerQuotes({ ...card, ownerQuotes: [{ ...card.ownerQuotes[0], quote: "keep it local" }] } as never, exchanges).ownerQuotes.length, 1);
});

test("page-first checks reject constants and unmentioned pages", () => {
  const withText = (text: string) => ({ ...card, howItWorks: [{ ...card.howItWorks[0], text }] }) as unknown as Parameters<typeof featureCardIssues>[0];
  const pages = [{ route: "/studio/knowledge/subjects/[subjectId]" }, { route: "/studio/knowledge" }];
  assert.deepEqual(featureCardIssues(withText("On the subject page (/studio/knowledge/subjects/[subjectId]) you review. Minor pages: /studio/knowledge"), pages), { constants: [], missingPages: [] });
  const bad = featureCardIssues(withText("Takeaways are listed 50 per page in batches of 20."), pages);
  assert.equal(bad.constants.length, 1); assert.equal(bad.missingPages.length, 2);
});

test("a branch's files come from Git alone, including after it was merged", async () => {
  const dir = await mkdtemp(join(tmpdir(), "branch-files-"));
  const run = (...args: string[]) => execFileSync("git", ["-C", dir, "-c", "user.email=t@example.com", "-c", "user.name=t", ...args], { encoding: "utf8" });
  try {
    run("init", "-q", "-b", "main"); await writeFile(join(dir, "a.txt"), "a"); run("add", "."); run("commit", "-qm", "base");
    run("checkout", "-qb", "feature/kb-demo"); await mkdir(join(dir, "lib"), { recursive: true }); await writeFile(join(dir, "lib/knowledge-x.ts"), "x"); run("add", "."); run("commit", "-qm", "work");
    const git = (args: string[]) => Promise.resolve(run(...args));
    assert.deepEqual(await threadBranchFiles(git, "feature/kb-demo", ["main"]), ["lib/knowledge-x.ts"]);
    run("checkout", "-q", "main"); run("merge", "-q", "--no-ff", "-m", "Merge feature/kb-demo", "feature/kb-demo");
    assert.deepEqual(await threadBranchFiles(git, "feature/kb-demo", ["main"]), ["lib/knowledge-x.ts"]);
    assert.deepEqual(await threadBranchFiles(git, "main", ["main"]), []);
    assert.deepEqual(await threadBranchFiles(git, "feature/none", ["main"]), []);
  } finally { await rm(dir, { recursive: true, force: true }); }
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
    if (value.args[0] === "app-server") return { stdout: JSON.stringify({ id: 2, result: { data: [{ id: "fixture-model" }] } }), stderr: "" };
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

test("legacy working-tree feature cards remain in Research with execution disabled", () => {
  assert.equal(AI_ROUTED_OPERATIONS.knowledge_feature_card.family, "research");
  assert.deepEqual(AI_ROUTED_OPERATIONS.knowledge_feature_card.kinds, []);
  assert.deepEqual(AI_WORKFLOW_CAPABILITIES.knowledge_feature_card.routes, []);
  assert.equal(AI_WORKFLOW_CAPABILITIES.knowledge_feature_card.tools, false);
  assert.equal(AI_WORKFLOW_CAPABILITIES.knowledge_feature_card.paidApi, false);
});
