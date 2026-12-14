import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { codeQuoteAnchor, openProjectSnapshot, projectArea, projectRootIdentity, readCode, projectAreas } from "./knowledge-read-code";
import type { ProjectSourcePolicy } from "../knowledge-agent/project-policy";

const committedSecret = "synthetic-committed-token-value";
const stagedSecret = "synthetic-staged-token-value";
const dirtySecret = "synthetic-dirty-token-value";
const cleanCode = 'export const limit = 12;';

async function fixture(dir: string, value: string) {
  await mkdir(join(dir, "app", "private"), { recursive: true });
  const git = (...args: string[]) => execFileSync("/usr/bin/git", ["-C", dir, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
    "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init", "-b", "main");
  await writeFile(join(dir, "app", "page.ts"), value);
  await writeFile(join(dir, "app", "private", "page.ts"), "private fixture");
  await writeFile(join(dir, "README.md"), "# Fixture");
  await writeFile(join(dir, "app", ".env.prod"), "fixture");
  await symlink("page.ts", join(dir, "app", "link.ts"));
  git("add", ".");
  git("commit", "-m", "Fixture");
  return git;
}

test("project map, spans, searches and anchors use one authorized redacted committed snapshot", async t => {
  const temp = await realpath(await mkdtemp(join(tmpdir(), "estio-project-")));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const root = join(temp, "one", "orchard");
  const duplicate = join(temp, "two", "orchard");
  const git = await fixture(root, [
    cleanCode, `const token = "${committedSecret}";`, "-----BEGIN PRIVATE KEY-----",
    "fictional-multiline-key-value", "-----END PRIVATE KEY-----", "export const next = 22;",
    "const clientSecret = `synthetic-template-first", "synthetic-template-second`;", "export const last = 33;",
  ].join("\n"));
  await fixture(duplicate, "export const other = 88;");
  const path = join(root, "app", "page.ts");
  await writeFile(path, `export const limit = 77;\nconst token = "${stagedSecret}";\n`);
  git("add", path);
  await writeFile(path, `export const limit = 99;\nconst token = "${dirtySecret}";\n`);
  const policy: ProjectSourcePolicy = { root, ref: "refs/heads/main", include: ["app"], exclude: ["app/private"],
    preferences: "", conversationRoots: [], conversationProviders: [], providers: ["codex"], localOnly: false };
  const id = (await projectRootIdentity(root))!;
  let approved = [root, duplicate];
  const repositories = async () => approved;
  const snapshot = await openProjectSnapshot(policy, id, repositories);
  assert.equal(snapshot.commit, git("rev-parse", "HEAD"));
  const span = await readCode({ path: "app/page.ts", from: 1, to: 9 }, snapshot);
  assert.equal(span.blob, git("rev-parse", "HEAD:app/page.ts"));
  assert.match(String(span.text), /^1: export const limit = 12;\n2: /);
  assert.match(String(span.text), /\n6: export const next = 22;[\s\S]*\n9: export const last = 33;$/);
  for (const secret of [committedSecret, stagedSecret, dirtySecret, "fictional-multiline-key-value", "synthetic-template-first", "synthetic-template-second"]) {
    assert.ok(!JSON.stringify(span).includes(secret));
    assert.deepEqual((await readCode({ query: secret }, snapshot)).results, []);
    assert.equal(await codeQuoteAnchor(snapshot, { codePath: "app/page.ts", from: 1, to: 6, quote: secret }), null);
  }
  assert.equal((await codeQuoteAnchor(snapshot, { codePath: "app/page.ts", from: 5, to: 6, quote: "export const next = 22;" }))?.blob, span.blob);
  assert.equal(await codeQuoteAnchor(snapshot, { codePath: "app/page.ts", from: 5, to: 6, quote: cleanCode }), null);
  assert.equal((await readCode({ query: "page" }, snapshot)).total, 1);
  assert.deepEqual((await readCode({ query: "other" }, snapshot)).results, []);
  for (const path of ["../page.ts", "app/private/page.ts", "app/link.ts", "app/.env.prod", "README.md"]) {
    assert.equal((await readCode({ path }, snapshot)).error, "not_found");
  }
  const map = projectAreas(snapshot, {});
  assert.deepEqual(map.map(area => area.sample), [["app/page.ts"]]);
  assert.equal(projectAreas(snapshot, { app: map[0] }).filter(area => area.changed).length, 0);
  assert.equal(projectArea("app/(main)/studio/page.tsx"), "app/(main)/studio");
  await assert.rejects(openProjectSnapshot({ ...policy, root: duplicate }, id, repositories));
  await assert.rejects(openProjectSnapshot({ ...policy, ref: "refs/heads/absent" }, id, repositories));
  const alias = join(temp, "alias");
  await symlink(root, alias);
  await assert.rejects(openProjectSnapshot({ ...policy, root: alias }, id, async () => [alias]));

  git("commit", "-m", "Fixture branch moved");
  assert.notEqual(git("rev-parse", "HEAD"), snapshot.commit);
  assert.equal((await readCode({ path: "app/page.ts" }, snapshot)).text, span.text);
  const next = await openProjectSnapshot(policy, id, repositories);
  const diff = await next.compare(snapshot.commit);
  assert.deepEqual(!diff.rebuild && diff.changes.map(change => change.path), ["app/page.ts"]);
  assert.ok(!JSON.stringify(diff).includes(stagedSecret));
  assert.equal((await snapshot.compare(next.commit)).rebuild, true);
  git("rm", "-f", "app/page.ts");
  git("commit", "-m", "Delete page");
  const afterDeletion = await openProjectSnapshot(policy, id, repositories);
  const deletion = await afterDeletion.compare(next.commit);
  assert.equal(!deletion.rebuild && deletion.changes[0].blob, null);

  approved = [duplicate];
  await assert.rejects(snapshot.stillAllowed());
  await assert.rejects(snapshot.compare(snapshot.commit));
  await assert.rejects(openProjectSnapshot(policy, id, repositories));
  await rename(root, join(dirname(root), "previous"));
  await fixture(root, "replacement");
  approved = [root];
  await assert.rejects(openProjectSnapshot(policy, id, repositories));
});

test("the project broker checks the lease before opening a snapshot and stops local reads after revocation", async t => {
  const { createKnowledgeAgentHandler } = await import("./knowledge-agent");
  const { knowledgeAgentVersion } = await import("../knowledge-agent/tools");
  const { createConnection } = await import("node:net");
  const { once } = await import("node:events");
  const dir = await realpath(await mkdtemp(join(tmpdir(), "estio-project-")));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await fixture(dir, cleanCode);
  const id = "ac000000-0000-4000-8000-000000000001";
  const policy: ProjectSourcePolicy = { root: dir, ref: "refs/heads/main", include: [], exclude: [],
    preferences: "", conversationRoots: [], conversationProviders: [], providers: ["codex"], localOnly: false };
  const grant = { version: 1, id, locationId: "fixture", app: "substo", subjectId: id, requester: "owner", deviceId: id,
    rootId: await projectRootIdentity(dir), registration: id, policy };
  let authorized = false;
  let repoReads = 0;
  let generated = 0;
  let revokeOnRead = true;
  let stagedPositions = 0;
  const handler = createKnowledgeAgentHandler({
    deviceId: id,
    credentials: { origin: "http://localhost", token: `studio_device_${"a".repeat(43)}` },
    repositories: async () => { repoReads++; return [dir]; },
    enabled: () => true,
    usage: async () => ({ codex: { remaining: 80, windows: [], at: new Date().toISOString() } }),
    fetcher: async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      assert.equal(body.capability, id);
      assert.equal(body.leaseToken, id);
      if (!authorized) return Response.json({ ok: true, data: { error: "lease_lost" } });
      if (body.tool === "project_access") return Response.json({ ok: true, data: { grant, commit: body.input.commit ?? null } });
      if (body.tool === "read_project_map") return Response.json({ ok: true, data: { savedAreas: {} } });
      if (body.tool === "save_project_progress") {
        assert.deepEqual(Object.keys(body.input.areas), ["app"]);
        stagedPositions++;
        return Response.json({ ok: true, data: { staged: 1 } });
      }
      if (body.tool === "project_overview_checkpoint") {
        assert.equal(body.input.completed, 1);
        assert.equal(body.input.remaining, 2);
        return Response.json({ ok: true, data: { ready: true } });
      }
      if (body.tool === "propose_change") {
        assert.equal(body.input.evidenceRefs[0].quote, cleanCode);
        assert.match(body.projectBlobs[0], /^[0-9a-f]{40}$/);
        return Response.json({ ok: true, data: { proposalId: id } });
      }
      return Response.json({ ok: true, data: { completeRequested: true } });
    },
    adapter: () => ({
      provider: "codex",
      readiness: async () => ({ installed: true, authenticated: true, ready: true, loginMethod: "chatgpt", models: [] }),
      generate: async request => {
        generated++;
        assert.ok(request.knowledgeAgent?.tools.includes("read_code"));
        assert.doesNotMatch(request.prompt, new RegExp(dir));
        const socket = createConnection(request.knowledgeAgent!.args.at(-1)!);
        try {
          const call = async (name: string, args: object) => {
            const response = once(socket, "data");
            socket.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) + "\n");
            const [bytes] = await response;
            return JSON.parse(JSON.parse(String(bytes)).result.content[0].text);
          };
          const result = await call("read_code", { path: "app/page.ts" });
          assert.match(result.text, /limit = 12/);
          if (revokeOnRead) {
            authorized = false;
            const denied = await call("read_code", { path: "app/page.ts" });
            assert.equal(denied.error, "unavailable");
            assert.equal(denied.text, undefined);
            await call("complete_intake", { processedPartIds: [id], proposalIds: [], skipReason: "Fixture." });
          } else {
            assert.match(request.knowledgeAgent?.skill ?? "", /Map what runs/);
            const map = await call("read_project_map", {});
            const app = map.areas.find((item: { area: string }) => item.area === "app");
            assert.equal((await call("read_project_details", { kind: "files", area: "app" })).files[0].route, "/");
            assert.equal((await call("read_project_details", { kind: "commits" })).nextOffset, null);
            const text = "The project sets a limit of 12.";
            const proposal = await call("propose_change", {
              requestKey: "project-limit", operation: "insert", targetTopicId: id, text, reason: "The page defines the limit.",
              evidenceRefs: [{ codePath: "app/page.ts", from: 1, to: 1, quote: cleanCode }],
              levels: { headline: "Project limit of 12", bullets: ["Project limit", "Recorded limit", "Limit setting"].map(label =>
                ({ text: `**${label}:** ${text}`, citations: [0] })), sentenceSpans: [{ start: 0, end: text.length, citations: [0] }] },
            });
            assert.equal(proposal.proposalId, id);
            assert.equal((await call("save_project_progress", { areas: { app: app.fingerprint } })).staged, 1);
            assert.equal((await call("complete_intake", { processedPartIds: [id], proposalIds: [id] })).completionPending, true);
          }
          return request.validate("Finished.");
        } finally { socket.destroy(); }
      },
    }),
  });
  const job = {
    id, location_id: "fixture", device_id: id, created_by_clerk_user_id: "owner", kind: "studio.knowledge_agent",
    lease_token: id, lease_expires_at: new Date(Date.now() + 60_000).toISOString(), attempts: 1, max_attempts: 1,
    route: { candidates: [{ kind: "device_codex", deviceId: id }] },
    payload: { subjectId: id, topicId: id, sourceRevisionId: id, capability: id, promptVersion: knowledgeAgentVersion, learn: true, answerOnly: true, projectAccess: grant },
  };
  const context = { workerId: "fixture", signal: new AbortController().signal };
  await assert.rejects(handler(job, context));
  assert.equal(repoReads, 0);
  assert.equal(generated, 0);
  authorized = true;
  await assert.rejects(handler({ ...job, location_id: "wrong-location" }, context));
  await assert.rejects(handler({ ...job, created_by_clerk_user_id: "another" }, context));
  await assert.rejects(handler({ ...job, payload: { ...job.payload, projectAccess: { ...grant, policy: { ...policy, localOnly: true } } } }, context));
  assert.equal(repoReads, 0);
  assert.equal(generated, 0);
  await assert.rejects(handler(job, context));
  assert.equal(generated, 1);
  assert.equal(stagedPositions, 0);
  revokeOnRead = false;
  authorized = true;
  assert.equal((await handler(job, context)).provider, "codex");
  assert.equal(generated, 2);
  assert.equal(stagedPositions, 1);
});

test("tree metadata pages every area and every net change without opening the blobs", async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "estio-project-pages-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const git = await fixture(root, cleanCode);
  const old = git("rev-parse", "HEAD");
  for (let area = 0; area < 70; area++) {
    const dir = join(root, "src", `unit${area}`);
    await mkdir(dir, { recursive: true });
    for (let file = 0; file < 5; file++) await writeFile(join(dir, `file${file}.ts`), `export const value = "${area}-${file}";\n`);
  }
  await writeFile(join(root, "app", "page.ts"), 'import { value } from "../src/unit0/file0";\nexport default value;');
  await writeFile(join(root, "package.json"), '{"name":"orchard-fixture"}');
  git("add", ".");
  git("commit", "-m", "Establish orchard modules");
  const missing = git("rev-parse", "HEAD:src/unit69/file4.ts");
  await rm(join(root, ".git", "objects", missing.slice(0, 2), missing.slice(2)));
  const policy: ProjectSourcePolicy = { root, ref: "refs/heads/main", include: [], exclude: ["app/private"],
    preferences: "", conversationRoots: [], conversationProviders: [], providers: ["codex"], localOnly: false };
  const id = (await projectRootIdentity(root))!;
  const snapshot = await openProjectSnapshot(policy, id, async () => [root]);
  const { planProjectOverview } = await import("./knowledge-project-overview");
  const signal = new AbortController().signal;
  const overview = await planProjectOverview(snapshot, policy, { savedAreas: {}, savedCommit: old }, signal);
  const seen = new Set<string>();
  let offset: number | null = 0;
  while (offset !== null) {
    const areaPage: ReturnType<typeof overview.map> = overview.map(offset);
    for (const { area } of areaPage.areas) {
      assert.ok(!seen.has(area));
      seen.add(area);
    }
    offset = areaPage.nextOffset;
  }
  assert.equal(seen.size, 72);
  assert.equal(overview.outcome().remaining, 72);
  const changes = new Set<string>();
  offset = 0;
  while (offset !== null) {
    const result: Awaited<ReturnType<typeof snapshot.compare>> = await snapshot.compare(old, offset);
    assert.ok(!result.rebuild);
    for (const change of result.changes) {
      assert.ok(!changes.has(change.path));
      changes.add(change.path);
    }
    offset = result.nextOffset;
  }
  assert.equal(changes.size, 352);
  assert.ok(changes.has("src/unit69/file4.ts"));
  const span = await readCode({ path: "app/page.ts", from: 1, to: 2 }, snapshot);
  assert.deepEqual(span.imports, ["src/unit0/file0.ts"]);
  assert.match(String(span.text), /2: export default value/);
  const rootFiles = await overview.details({ kind: "files", area: "(root files)" });
  assert.match(JSON.stringify(rootFiles), /"path":"package.json".*"kind":"config"/);
  await assert.rejects(snapshot.readFile("src/unit69/file4.ts"));
  assert.match(JSON.stringify(await snapshot.history(old, undefined)), /Establish orchard modules/);
});

test("interval positions distinguish partial review, deletion, unchanged tips and rewritten history", async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "estio-project-progress-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const git = await fixture(root, cleanCode);
  await mkdir(join(root, "src", "orchard"), { recursive: true });
  await writeFile(join(root, "src", "orchard", "weights.ts"), "export const grams = 240;\n");
  git("add", ".");
  git("commit", "-m", "Add orchard weights");
  const policy: ProjectSourcePolicy = { root, ref: "refs/heads/main", include: [], exclude: ["app/private"],
    preferences: "", conversationRoots: [], conversationProviders: [], providers: ["codex"], localOnly: false };
  const id = (await projectRootIdentity(root))!;
  const snapshot = (pinned?: string) => openProjectSnapshot(policy, id, async () => [root], undefined, undefined, pinned);
  const { planProjectOverview } = await import("./knowledge-project-overview");
  const signal = new AbortController().signal;
  const before = await snapshot();
  const first = await planProjectOverview(before, policy, { savedAreas: {} }, signal);
  const original = first.map().areas;
  const area = original.find(item => item.area === "src/orchard")!;
  assert.equal(first.stage({ [area.area]: area.fingerprint }), false);
  first.observeFile("src/orchard/weights.ts");
  assert.equal(first.stage({ [area.area]: area.fingerprint }), true);
  assert.equal(first.outcome().complete, false);
  assert.equal(first.outcome().remaining, original.length - 1);
  const savedAreas = Object.fromEntries(original.map(({ area, fingerprint }) => [area, { fingerprint, commit: before.commit }]));
  const saved = { savedAreas, savedCommit: before.commit, conversationFingerprint: first.outcome().conversationFingerprint };
  const unchanged = await planProjectOverview(await snapshot(), policy, saved, signal);
  assert.equal(unchanged.unchanged, true);
  assert.equal(unchanged.outcome().complete, true);
  git("rm", "src/orchard/weights.ts");
  git("commit", "-m", "Remove weights");
  const deleted = await snapshot();
  const continued = await snapshot(before.commit);
  assert.equal(continued.commit, before.commit);
  assert.ok(continued.contains("src/orchard/weights.ts"));
  const deletion = await planProjectOverview(deleted, policy, saved, signal);
  const removed = deletion.map().areas.find(item => item.area === area.area)!;
  assert.ok(removed.removed && removed.changed);
  const detail = await deletion.details({ kind: "changes", area: area.area });
  assert.ok("changes" in detail && detail.changes?.length);
  const proof = detail.changes[0];
  assert.ok("removal" in proof);
  const { codePath, removedFrom, quote } = proof.removal as { codePath: string; removedFrom: string; quote: string };
  assert.equal(removedFrom, before.commit);
  assert.equal(await deletion.removalEvidence(codePath, removedFrom, quote), before.files.find(file => file.path === codePath)?.blob);
  assert.equal(await deletion.removalEvidence(codePath, removedFrom, "incorrect quote"), null);
  assert.equal(deletion.stage({ [area.area]: removed.fingerprint }), true);
  assert.equal(deletion.outcome().complete, false);
  await deletion.details({ kind: "commits" });
  assert.equal(deletion.outcome().complete, true);

  const firstCommit = git("rev-list", "--max-parents=0", "HEAD");
  git("reset", "--hard", firstCommit);
  git("commit", "--allow-empty", "-m", "Alternate branch");
  await assert.rejects(deleted.readFile("README.md"), /registered checkout or branch is unavailable/);
  await assert.rejects(snapshot(deleted.commit), { code: "knowledge_project_ref_changed" });
  const rewritten = await planProjectOverview(await snapshot(), policy, saved, signal);
  assert.equal(rewritten.unchanged, false);
  assert.equal(rewritten.map().changedAreas, original.length);
  assert.equal(rewritten.outcome().rebuilt, true);
  assert.deepEqual(await rewritten.details({ kind: "changes", area: area.area }), { rebuild: true, commit: git("rev-parse", "HEAD") });
});

test("changed or removed imports reopen the observed consumer area without storing raw paths", async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "estio-project-dependency-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const git = await fixture(root, 'export { weights } from "../lib/orchard/weights";');
  await mkdir(join(root, "lib", "orchard"), { recursive: true });
  await writeFile(join(root, "lib", "orchard", "weights.ts"), "export const weights = [12, 24];\n");
  git("add", ".");
  git("commit", "-m", "Add orchard weights");
  const policy: ProjectSourcePolicy = { root, ref: "refs/heads/main", include: [], exclude: ["app/private"],
    preferences: "", conversationRoots: [], conversationProviders: [], providers: ["codex"], localOnly: false };
  const id = (await projectRootIdentity(root))!;
  const snapshot = () => openProjectSnapshot(policy, id, async () => [root]);
  const { planProjectOverview } = await import("./knowledge-project-overview");
  const signal = new AbortController().signal;
  const before = await snapshot();
  const first = await planProjectOverview(before, policy, { savedAreas: {} }, signal);
  const app = first.map().areas.find(item => item.area === "app")!;
  const span = await readCode({ path: "app/page.ts" }, before);
  assert.deepEqual(span.imports, ["lib/orchard/weights.ts"]);
  first.observeFile("app/page.ts", span.imports as string[]);
  assert.equal(first.stage({ app: app.fingerprint }), true);
  const observed = first.outcome().dependencies.app;
  assert.equal(Object.keys(observed).length, 1);
  assert.doesNotMatch(JSON.stringify(observed), /page\.ts|weights|orchard/);
  const savedAreas = { app: { fingerprint: app.fingerprint, commit: before.commit, dependencies: observed } };
  git("rm", "lib/orchard/weights.ts");
  git("commit", "-m", "Remove weights");
  const after = await snapshot();
  const changed = await planProjectOverview(after, policy, { savedAreas, savedCommit: before.commit }, signal);
  assert.deepEqual(changed.map().areas.find(item => item.area === "app")?.affectedConsumers, ["app/page.ts"]);
  assert.equal(changed.stage({ app: app.fingerprint }), false);
  changed.observeFile("app/page.ts");
  assert.equal(changed.stage({ app: app.fingerprint }), true);
  assert.ok(Object.values(changed.outcome().dependencies.app).some(values => Object.values(values).includes(null)));
});

test("the project overview indexes named conversation metadata under the exact branch and provider scope", async t => {
  const temp = await realpath(await mkdtemp(join(tmpdir(), "estio-project-conversations-")));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const root = join(temp, "one", "orchard");
  const other = join(temp, "two", "orchard");
  const git = await fixture(root, cleanCode);
  await fixture(other, cleanCode);
  await mkdir(join(root, "src", "orchard"), { recursive: true });
  await writeFile(join(root, "src", "orchard", "weights.ts"), "export const grams = 240;\n");
  git("add", ".");
  git("commit", "-m", "Orchard weights");
  const home = join(temp, "home");
  const sessions = join(home, ".codex", "sessions");
  const t3 = join(home, ".t3", "userdata");
  await mkdir(sessions, { recursive: true });
  await mkdir(t3, { recursive: true });
  const conversation = (id: string, cwd: string, branch: string, title: string) => [
    JSON.stringify({ type: "session_meta", payload: { id, cwd, git: { branch }, title } }),
    JSON.stringify({ type: "user", message: { content: "Fictional provider body marker" } }),
    ...Array(32).fill(JSON.stringify({ type: "user", message: { content: "x".repeat(4096) } })),
    JSON.stringify({ type: "custom-title", customTitle: "Body tail marker" }),
  ].join("\n");
  const native = "ac000000-0000-4000-8000-000000000001";
  const valid = join(sessions, `${native}.jsonl`);
  await writeFile(valid, conversation(native, root, "main", 'Review src/orchard/weights.ts token="fictional-session-token"'));
  for (const [index, cwd, branch] of [[2, other, "main"], [3, root, "feature"], [4, join(root, "app", "private"), "main"]] as const) {
    const id = `ac000000-0000-4000-8000-00000000000${index}`;
    await writeFile(join(sessions, `${id}.jsonl`), conversation(id, cwd, branch, `Excluded fixture ${index}`));
  }
  await symlink(valid, join(sessions, "ac000000-0000-4000-8000-000000000005.jsonl"));
  const db = join(t3, "statev2.sqlite");
  const json = (value: object) => "'" + JSON.stringify(value).replaceAll("'", "''") + "'";
  execFileSync("/usr/bin/sqlite3", [db, `
    CREATE TABLE projection_projects(project_id TEXT,workspace_root TEXT,deleted_at TEXT);
    CREATE TABLE orchestration_v2_projection_threads(thread_id TEXT,project_id TEXT,title TEXT,payload_json TEXT,updated_at TEXT,deleted_at TEXT);
    INSERT INTO projection_projects VALUES('project','${root.replaceAll("'", "''")}',NULL);
    INSERT INTO orchestration_v2_projection_threads VALUES('fixture-thread','project','T3 work on src/orchard/weights.ts',
      ${json({ branch: "main" })},'${new Date().toISOString()}',NULL);
  `]);
  const policy: ProjectSourcePolicy = { root, ref: "refs/heads/main", include: [], exclude: ["app/private"],
    preferences: "", conversationRoots: [sessions, t3], conversationProviders: ["codex"], providers: ["codex"], localOnly: false };
  const id = (await projectRootIdentity(root))!;
  const signal = new AbortController().signal;
  const { indexProjectConversations } = await import("./knowledge-conversations");
  const { planProjectOverview } = await import("./knowledge-project-overview");
  const snapshot = await openProjectSnapshot(policy, id, async () => [root]);
  const index = (scope: ProjectSourcePolicy, check: () => Promise<void>, abort?: AbortSignal) =>
    indexProjectConversations(scope, check, abort, home);
  const overview = await planProjectOverview(snapshot, policy, { savedAreas: {} }, signal, index);
  const visible = await overview.details({ kind: "conversations" });
  assert.match(JSON.stringify(visible), /Review src\/orchard\/weights\.ts/);
  assert.match(JSON.stringify(visible), /"areas":\["src\/orchard"\]/);
  assert.doesNotMatch(JSON.stringify(visible), /fictional-session-token|Fictional provider body marker|Body tail marker|Excluded fixture|fixture-thread|ac000000/);
  assert.equal(overview.conversationLocators.length, 1);
  assert.equal(overview.conversationLocators[0].nativeId, native);
  assert.equal(overview.conversationLocators[0].location, valid);

  const onlyT3 = await index({ ...policy, conversationProviders: ["t3"], conversationRoots: [t3] }, async () => undefined, signal);
  assert.deepEqual(onlyT3.entries.map(entry => entry.provider), ["t3"]);
  assert.match(onlyT3.entries[0].title ?? "", /T3 work/);
  const unauthorized = await index({ ...policy, conversationRoots: [join(home, "unknown")] }, async () => undefined, signal);
  assert.equal(unauthorized.state, "unavailable");
  assert.deepEqual(unauthorized.entries, []);
  let checks = 0;
  await assert.rejects(index(policy, async () => {
    if (++checks > 2) throw new Error("Revoked");
  }, signal), /Revoked/);
});

test("the project handler sends no model request when the completed committed map is unchanged", async t => {
  const { createKnowledgeAgentHandler } = await import("./knowledge-agent");
  const { knowledgeAgentCompletion, knowledgeAgentVersion } = await import("../knowledge-agent/tools");
  const { planProjectOverview } = await import("./knowledge-project-overview");
  const root = await realpath(await mkdtemp(join(tmpdir(), "estio-project-unchanged-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  await fixture(root, cleanCode);
  const id = "ac000000-0000-4000-8000-000000000001";
  const policy: ProjectSourcePolicy = { root, ref: "refs/heads/main", include: [], exclude: ["app/private"],
    preferences: "", conversationRoots: [], conversationProviders: [], providers: ["codex"], localOnly: false };
  const rootId = (await projectRootIdentity(root))!;
  const repositories = async () => [root];
  const snapshot = await openProjectSnapshot(policy, rootId, repositories);
  const signal = new AbortController().signal;
  const first = await planProjectOverview(snapshot, policy, { savedAreas: {} }, signal);
  const savedAreas = Object.fromEntries(first.map().areas.map(({ area, fingerprint }) => [area, { fingerprint, commit: snapshot.commit }]));
  const grant = { version: 1, id, locationId: "fixture", app: "substo", subjectId: id, requester: "owner", deviceId: id,
    rootId, registration: id, policy };
  const calls = new Set<string>();
  const handler = createKnowledgeAgentHandler({
    deviceId: id, enabled: () => true, repositories,
    credentials: { origin: "http://localhost", token: `studio_device_${"a".repeat(43)}` },
    adapter: () => assert.fail("Unchanged maps do not dispatch a model"),
    usage: async () => assert.fail("Unchanged maps do not probe provider capacity"),
    fetcher: async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      calls.add(body.tool);
      assert.equal(body.capability, id);
      assert.equal(body.leaseToken, id);
      if (body.tool === "project_access") return Response.json({ ok: true, data: { grant, commit: body.input.commit ?? null } });
      if (body.tool === "read_project_map") return Response.json({ ok: true, data: { savedAreas, savedCommit: snapshot.commit,
        overviewRevision: id, conversationFingerprint: first.outcome().conversationFingerprint } });
      assert.equal(body.tool, "project_overview_checkpoint");
      assert.equal(body.input.complete, true);
      assert.equal(body.input.completed, 0);
      assert.equal(body.input.base, id);
      return Response.json({ ok: true, data: { ready: true } });
    },
  });
  const result = await handler({
    id, location_id: "fixture", device_id: id, created_by_clerk_user_id: "owner", kind: "studio.knowledge_agent",
    lease_token: id, lease_expires_at: new Date(Date.now() + 60_000).toISOString(), attempts: 1, max_attempts: 1,
    route: { candidates: [{ kind: "device_codex", deviceId: id }] },
    payload: { subjectId: id, topicId: id, sourceRevisionId: id, capability: id, promptVersion: knowledgeAgentVersion,
      learn: true, answerOnly: true, projectAccess: grant },
  }, { workerId: "fixture", signal });
  const receipt = knowledgeAgentCompletion.parse(result);
  assert.ok("checkpointOnly" in receipt && receipt.checkpointOnly);
  assert.equal(result.projectUnchanged, true);
  assert.deepEqual([...calls], ["project_access", "read_project_map", "project_overview_checkpoint"]);
});

test("the incremental history position resumes beyond the first-pass history window", async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "estio-project-history-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const git = await fixture(root, cleanCode);
  const old = git("rev-parse", "HEAD");
  for (let index = 0; index < 26; index++) {
    await writeFile(join(root, "README.md"), `# Orchard ${index}`);
    git("add", "README.md");
    git("commit", "-m", `Update orchard ${index}`);
  }
  const policy: ProjectSourcePolicy = { root, ref: "refs/heads/main", include: [], exclude: ["app/private"],
    preferences: "", conversationRoots: [], conversationProviders: [], providers: ["codex"], localOnly: false };
  const id = (await projectRootIdentity(root))!;
  const snapshot = await openProjectSnapshot(policy, id, async () => [root]);
  const { planProjectOverview } = await import("./knowledge-project-overview");
  const signal = new AbortController().signal;
  const first = await planProjectOverview(snapshot, policy, { savedAreas: {}, savedCommit: old }, signal);
  const visited = new Set<string>();
  const loadPage = async (plan: typeof first) => {
    const result = await plan.details({ kind: "commits" });
    assert.ok("commits" in result && result.commits);
    for (const { sha } of result.commits) {
      assert.ok(!visited.has(sha));
      visited.add(sha);
    }
  };
  await loadPage(first);
  assert.equal(first.outcome().history?.nextOffset, 12);
  assert.equal(first.outcome().historyPending, true);
  const next = await planProjectOverview(snapshot, policy,
    { savedAreas: {}, savedCommit: old, projectHistory: first.outcome().history }, signal);
  await loadPage(next);
  await loadPage(next);
  assert.equal(visited.size, 26);
  assert.equal(next.outcome().history?.nextOffset, null);
  assert.equal(next.outcome().historyPending, false);
  assert.equal((await snapshot.history(undefined, undefined, 12)).bounded, true);
});
