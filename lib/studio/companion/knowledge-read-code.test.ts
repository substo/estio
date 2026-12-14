import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { codeQuoteAnchor, openProjectSnapshot, projectArea, projectRootIdentity, readCode, readProjectMap } from "./knowledge-read-code";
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
  const span = readCode({ path: "app/page.ts", from: 1, to: 9 }, snapshot);
  assert.equal(span.blob, git("rev-parse", "HEAD:app/page.ts"));
  assert.match(String(span.text), /^1: export const limit = 12;\n2: /);
  assert.match(String(span.text), /\n6: export const next = 22;[\s\S]*\n9: export const last = 33;$/);
  for (const secret of [committedSecret, stagedSecret, dirtySecret, "fictional-multiline-key-value", "synthetic-template-first", "synthetic-template-second"]) {
    assert.ok(!JSON.stringify(span).includes(secret));
    assert.deepEqual(readCode({ query: secret }, snapshot).results, []);
    assert.equal(codeQuoteAnchor(snapshot, { codePath: "app/page.ts", from: 1, to: 6, quote: secret }), null);
  }
  assert.equal(codeQuoteAnchor(snapshot, { codePath: "app/page.ts", from: 5, to: 6, quote: "export const next = 22;" })?.blob, span.blob);
  assert.equal(codeQuoteAnchor(snapshot, { codePath: "app/page.ts", from: 5, to: 6, quote: cleanCode }), null);
  assert.match(JSON.stringify(readCode({ query: "limit" }, snapshot)), /limit = 12/);
  assert.deepEqual(readCode({ query: "other" }, snapshot).results, []);
  for (const path of ["../page.ts", "app/private/page.ts", "app/link.ts", "app/.env.prod", "README.md"]) {
    assert.equal(readCode({ path }, snapshot).error, "not_found");
  }
  const map = readProjectMap(snapshot, {});
  assert.deepEqual(map.areas.map(area => area.sample), [["app/page.ts"]]);
  assert.equal(readProjectMap(snapshot, { app: map.areas[0] }).changedAreas, 0);
  assert.equal(projectArea("app/(main)/studio/page.tsx"), "app/(main)/studio");
  await assert.rejects(openProjectSnapshot({ ...policy, root: duplicate }, id, repositories));
  await assert.rejects(openProjectSnapshot({ ...policy, ref: "refs/heads/absent" }, id, repositories));
  const alias = join(temp, "alias");
  await symlink(root, alias);
  await assert.rejects(openProjectSnapshot({ ...policy, root: alias }, id, async () => [alias]));

  git("commit", "-m", "Fixture branch moved");
  assert.notEqual(git("rev-parse", "HEAD"), snapshot.commit);
  assert.equal(readCode({ path: "app/page.ts" }, snapshot).text, span.text);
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
      return Response.json({ ok: true, data: authorized ? body.tool === "project_access"
        ? { grant, commit: body.input.commit ?? null } : { completeRequested: true } : { error: "lease_lost" } });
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
          authorized = false;
          const denied = await call("read_code", { path: "app/page.ts" });
          assert.equal(denied.error, "unavailable");
          assert.equal(denied.text, undefined);
          await call("complete_intake", { processedPartIds: [id], proposalIds: [], skipReason: "Fixture." });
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
});
