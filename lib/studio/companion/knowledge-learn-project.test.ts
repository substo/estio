import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { BusinessProfile } from "../../business-profile/schema";
import { AI_ROUTED_OPERATIONS } from "../../ai/workflow-capabilities";
import { learnSeed, learnVerification } from "../knowledge-learn-policy";
import type { ConversationTurn } from "../knowledge-conversations-policy";
import { isTaskOrder, learnExchanges, learnSurface, resolveLearnRevision } from "./knowledge-learn-evidence";
import { generateLearnStage, runLearnStage } from "./knowledge-learn-project";
import { createCodeGit } from "./knowledge-code";
import type { LocalTextAdapter } from "./providers";

test("task orders, pastes and agent message wrappers do not become evidence", () => {
  for (const text of ["Please commit, push, deploy.", "continue", "Any updates?", "status update", "> copied text", "[redacted]"])
    assert.equal(isTaskOrder(text), true, text);
  assert.equal(isTaskOrder("Continue using the review queue because owners choose what goes live."), false);
  const base = { conversation: "abc", agent: "t3_code", timestamp: "2026-01-01T10:00:00Z", branch: "product" } as const;
  const turn = (role: ConversationTurn["role"], text: string) => ({ ...base, role, text });
  const result = learnExchanges([
    turn("user", "commit, push, deploy"), turn("assistant", "Done"),
    turn("user", "Keep only relevant decisions.\n> pasted agent answer"),
    turn("tool", "Touched files: app/studio/knowledge/page.tsx"),
    turn("assistant", "[Sub-agent result] Irrelevant."),
    turn("assistant", "Working on it."),
    turn("assistant", "The review requirement is now documented."),
  ]);
  assert.equal(result.length, 1);
  assert.equal(result[0].owner, "Keep only relevant decisions.");
  assert.deepEqual(result[0].final, ["The review requirement is now documented."]);
  assert.deepEqual(result[0].tools, ["Touched files: app/studio/knowledge/page.tsx"]);
});

test("profile confirmation stays separate and missing essentials become question paths", () => {
  const fact = (value: string, confirmedAt: string | null) => ({ status: "known" as const, value, sources: [], confirmedAt });
  const profile: BusinessProfile = { schemaVersion: 1, identity: { summary: fact("A shared product", "2026-01-01T10:00:00Z") },
    offer: { description: fact("Suggested offer", null) }, brandVoice: { avoidedWords: { status: "known", value: [fact("magic", null)],
      sources: [], confirmedAt: "2026-01-01T10:00:00Z" } } };
  const seed = learnSeed(profile, "substo", value => value);
  assert.deepEqual(seed.confirmed, { "identity.summary": "A shared product" });
  assert.equal(seed.suggested["offer.description"], "Suggested offer");
  assert.ok(seed.missing.includes("audienceMarket.audience"));
  assert.ok(seed.style.some(rule => rule.includes("magic")));
});

test("codifies subscription-only routing and redacts every model prompt", async () => {
  assert.deepEqual(AI_ROUTED_OPERATIONS.knowledge_learn_project.kinds, ["device_codex", "device_claude"]);
  const value = { questions: [], oneLine: { text: "A project", status: "guess", facts: [] },
    lines: Array.from({ length: 5 }, () => ({ text: "A description", status: "guess", facts: [] })) };
  const adapter: LocalTextAdapter = { provider: "codex", readiness: async () => ({ installed: true, ready: true, authenticated: true, models: [] }),
    async generate(request) {
      assert.doesNotMatch(request.prompt, /cfut_[a-z]/);
      assert.match(request.prompt, /\[redacted\]/);
      assert.equal(request.repositoryRoot, undefined);
      assert.equal(request.webSearch, undefined);
      assert.equal(request.jsonSchema.$schema, undefined);
      return request.validate(value);
    },
  };
  assert.deepEqual(await generateLearnStage(adapter, "core", { seed: "cfut_abcdefghijklmnopqrstuvwxy0123456" },
    { signal: new AbortController().signal }), value);
});

test("pins the Git revision and validates that every verification line was supplied", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "studio-learn-")));
  const git = (...args: string[]) => execFileSync("/usr/bin/git", ["-C", root, "-c", "user.email=fixture@example.invalid",
    "-c", "user.name=Fixture", ...args], { encoding: "utf8" }).trim();
  try {
    git("init", "-b", "fixture");
    const path = "app/studio/knowledge/page.tsx";
    await mkdir(join(root, "app/studio/knowledge"), { recursive: true });
    await writeFile(join(root, path), "export default function Page() {\nreturn <h1>Knowledge Base</h1>;\n}\n");
    const designPath = "documentation/ui-design-principles.md";
    await mkdir(join(root, "documentation"));
    await writeFile(join(root, designPath), "# Design principles\nThe primary task comes first.\n");
    git("add", "app", "documentation");
    git("commit", "-m", "Describe the area");
    const revision = await resolveLearnRevision(createCodeGit(root), "");
    assert.equal(revision.branch, "fixture");
    await writeFile(join(root, path), "export default function Page() { return <h1>Other branch state</h1>; }");
    git("commit", "-am", "Change heading");
    const surface = await learnSurface(root, revision.commit);
    assert.deepEqual(surface.pages.map(page => page.route), ["/studio/knowledge"]);
    assert.match(surface.pages[0].title, /Knowledge Base/);
    const target = { repoPath: root, branch: "fixture", includeCommits: false };
    const area = { name: "Knowledge Base", purpose: "Organize decisions", pages: ["/studio/knowledge"], internal: false, group: "Studio", edition: "all" as const, confidence: "high" as const };
    const map = await runLearnStage("map", target, { surface }, async (_stage, context) => {
      assert.match(JSON.stringify(context), /The primary task comes first/);
      return { areas: [
        { ...area, kind: "page", sources: [] },
        { ...area, name: "Design & brand", kind: "aspect", sources: [designPath, "invented.md"] },
        { ...area, name: "Invented", kind: "aspect", pages: [], sources: ["invented.md"] },
      ] };
    }) as { areas: Array<typeof area & { kind: string; sources: string[] }> };
    assert.deepEqual(map.areas.map(({ name, pages, sources }) => ({ name, pages, sources })), [
      { name: "Knowledge Base", pages: ["/studio/knowledge"], sources: [] },
      { name: "Design & brand", pages: [], sources: [designPath] },
    ]);
    const design = learnVerification.parse(await runLearnStage("verify", target, { area: map.areas[1] as typeof area & { kind: "aspect" },
      surface, commit: revision.commit }, async (_stage, context) => {
      assert.match(JSON.stringify(context), /The primary task comes first/);
      return { questions: [], claims: [{ text: "Serve the primary task first.", evidence: [{ path: designPath, line: 2 }] }] };
    }));
    assert.equal(design.claims[0].evidence[0].blob, git("rev-parse", `${revision.commit}:${designPath}`));
    const channelMap = await runLearnStage("map", target, { surface: { ...surface, pages: [] } }, async (_stage, context) => {
      assert.match(JSON.stringify(context), /aspectSources/);
      return {
        structure: { projectType: "YouTube channel", pageLabel: "Channel pages", aspectLabel: "Editorial topics" },
        areas: [{ ...area, name: "Presentation", group: "Editorial direction", kind: "aspect", pages: [], sources: [designPath] }],
      };
    }) as { structure: { aspectLabel: string }; areas: Array<{ pages: string[] }> };
    assert.equal(channelMap.structure.aspectLabel, "Editorial topics");
    assert.deepEqual(channelMap.areas[0].pages, []);
    const saved = { id: "12340000-0000-4000-8000-000000000022", version: 3, statement: "The settings are shown first." };
    const compared = learnVerification.parse(await runLearnStage("verify", target, { area, surface, commit: revision.commit, approvedTakeaways: [saved] },
      async (_stage, context) => {
        assert.match(JSON.stringify(context), /The settings are shown first/);
        return { questions: [],
          claims: [
            { text: "Knowledge Base is shown first.", evidence: [{ path, line: 2 }] },
            { text: "Invented", evidence: [{ path, line: 999 }] },
          ],
          discrepancies: [
            { takeawayId: saved.id, claim: 1, text: "Is the invented behaviour intended?", guess: "Invented" },
            { takeawayId: saved.id, claim: 0, text: "Should Knowledge Base appear first?", guess: "Show Knowledge Base first." },
          ] };
      }));
    assert.equal(compared.discrepancies?.length, 1);
    assert.deepEqual(compared.discrepancies?.[0].code, { path, line: 2, commit: revision.commit });
    assert.equal(compared.discrepancies?.[0].takeawayVersion, 3);
    const verification = learnVerification.parse(await runLearnStage("verify", target, { area, surface, commit: revision.commit },
      async (stage, evidence) => {
        assert.equal(stage, "verify");
        assert.doesNotMatch(JSON.stringify(evidence), /Other branch state/);
        return { questions: [], claims: [{ text: "The page is headed Knowledge Base.", evidence: [{ path, line: 2 }] },
          { text: "Invented", evidence: [{ path, line: 999 }] }] };
      }));
    assert.equal(verification.claims.length, 1);
    assert.equal(verification.claims[0].evidence[0].blob, git("rev-parse", `${revision.commit}:${path}`));
  } finally { await rm(root, { force: true, recursive: true }); }
});

test("development-process questions and evidence wording are rejected", async () => {
  const { dropProcess, isProcessText, EVIDENCE_WORDS } = await import("../knowledge-learn-policy");
  const questions = [
    { text: "Should the Sonnet experiment be re-run?", guess: "", why: "x" },
    { text: "Did the build card produce useful knowledge after the deploy?", guess: "", why: "x" },
    { text: "Who is the first audience: agencies or owner-led businesses?", guess: "Owner-led businesses", why: "It sets positioning." },
  ];
  assert.deepEqual(dropProcess(questions).map(item => item.text), ["Who is the first audience: agencies or owner-led businesses?"]);
  assert.equal(isProcessText("Choose the AI model in settings", "AI settings"), false);
  assert.equal(isProcessText("Choose the AI model in settings", "Knowledge"), true);
  assert.equal(EVIDENCE_WORDS.test("The evidence documents no live acceptance"), true);
  assert.equal(EVIDENCE_WORDS.test("Review findings and approve them"), false);
});
