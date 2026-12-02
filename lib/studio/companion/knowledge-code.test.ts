import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { anchorStatus, nextRoute } from "../knowledge-code-policy";
import { isCodeSourcePath } from "./knowledge-code-map";
import { collectKnowledgeCode, createCodeGit, readCodeCommits } from "./knowledge-code";

test("route mapping handles groups, parallel slots, interception and catch-alls", () => {
  assert.deepEqual(nextRoute("app/(main)/studio/@drawer/(.)knowledge/page.tsx"), { route: "/studio/knowledge", kind: "page" });
  assert.deepEqual(nextRoute("app/(main)/admin/contacts/@modal/(..)listings/[id]/page.tsx"), { route: "/admin/listings/[id]", kind: "page" });
  assert.deepEqual(nextRoute("src/app/api/[...slug]/route.ts"), { route: "/api/[...slug]", kind: "api" });
  assert.equal(nextRoute("lib/app/page.tsx"), null);
});

test("collector follows the tracked branch, carries anchors across cursor checks and redacts private contents", async () => {
  const root = await mkdtemp(join(tmpdir(), "studio-code-fixture-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  const file = async (path: string, value: string) => {
    const absolute = join(root, path);
    await mkdir(join(absolute, ".."), { recursive: true });
    await writeFile(absolute, value);
  };
  const page = "app/(group)/studio/knowledge/page.tsx";
  const module = "lib/knowledge.ts";
  const target = { repoPath: root, ref: "release/studio-go-live", backfill: "all" as const };
  const dependencies = { git: createCodeGit(root), root };
  const planted = "phase13-planted-value";
  try {
    git("init", "--initial-branch=release/studio-go-live");
    git("config", "user.email", "fixture@example.test");
    git("config", "user.name", "Fixture");
    await file(page, 'import { readKnowledge } from "@/lib/knowledge";\nexport default function Knowledge() { return readKnowledge(); }');
    await file(module, `export function readKnowledge(key = "${planted}") { return process.env.STUDIO_KEY_NAME ?? key; }\n// TODO password=${planted}`);
    await file("lib/.env.ts", `export const leak = "${planted}"`);
    await file("lib/secrets.ts", `export const leak = "${planted}"`);
    await file("app/node_modules/a/page.tsx", `export const leak = "${planted}"`);
    git("add", ".");
    git("commit", "-m", `First watch map; token=${planted}`);
    const first = git("rev-parse", "HEAD");
    git("switch", "--create", "local-feature");
    await file(page, 'export default function BranchOnlyFeature() {}');
    git("add", ".");
    git("commit", "-m", "Untracked branch");
    const result = await collectKnowledgeCode({ target, cursor: null, positions: {}, quickTest: false }, dependencies);
    assert.equal(result.commit, first);
    assert.equal(result.features.length, 1);
    assert.deepEqual(result.changes.map(change => change.sha), [first]);
    assert.equal(result.changeOffset, 1);
    const feature = result.features[0];
    assert.equal(feature.route, "/studio/knowledge");
    assert.ok(feature.env.includes("STUDIO_KEY_NAME"));
    assert.equal(feature.functions.find(fn => fn.name === "readKnowledge")?.params, "key?");
    assert.ok(!JSON.stringify(result).includes(planted));
    assert.ok(!JSON.stringify(result).includes("BranchOnlyFeature"));
    assert.ok(!isCodeSourcePath("lib/.env.ts") && !isCodeSourcePath("lib/secrets.ts") && !isCodeSourcePath("coverage/page.tsx"));
    git("switch", target.ref);
    await file(module, "export function readKnowledge() { return null; }");
    git("add", ".");
    git("commit", "-m", "Update the query");
    const next = await collectKnowledgeCode({ target, cursor: first, positions: result.positions, quickTest: false }, dependencies);
    assert.equal(next.stats.commits, 1);
    assert.equal(next.changes[0].sha, next.commit);
    assert.equal(next.features[0].history[0].subject, "Update the query");
    const asMap = (files: typeof feature.files) => Object.fromEntries(files.map(({ path, blob }) => [path, blob]));
    assert.deepEqual(anchorStatus(asMap(feature.files), asMap(next.features[0].files)), { state: "stale", changed: [module] });
    assert.equal(anchorStatus(asMap(feature.files), asMap(feature.files)).state, "verified");
    assert.equal(anchorStatus(asMap(feature.files), {}).state, "removed");
    const cursor = await readCodeCommits(dependencies.git, next.commit, { cursor: next.commit, backfill: "all" });
    assert.deepEqual(cursor, { commits: [], fromCursor: true });
    const quick = await readCodeCommits(dependencies.git, next.commit, { cursor: next.commit, backfill: "all", quickTest: true });
    assert.equal(quick.commits.length, 2);
    assert.equal(quick.fromCursor, false);
  } finally { await rm(root, { recursive: true, force: true }); }
});
