import { projectForDatabaseOperator } from "./project-access";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { externalCommand, externalId, trackExternal } from "./external";
const project = projectForDatabaseOperator();
const threadId = "73b15758-ef2d-45c2-9055-69d72ce849f6";
test("external updates require revision and result evidence; reject execution fields", () => {
  const update = { threadId, revision: 1, status: "working", note: "Implementing" };
  assert.ok(externalCommand.safeParse(update).success);
  assert.ok(!externalCommand.safeParse({ ...update, status: "done" }).success);
  assert.ok(!externalCommand.safeParse({ ...update, approval: true }).success);
  assert.ok(!externalCommand.safeParse({ threadId, status: "working", note: "Scope missing" }).success);
});
test("external updates preserve identity and never claim a worker lease", async () => {
  let written: any;
  const tx: any = {
    $queryRaw: async (_: unknown, projectId: string, key: string) => {
      assert.equal(projectId, "estio-pilot");
      return [{ key, revision: 2, state: "external-working", checkpoint: {} }];
    },
    buildJob: { update: async (v: any) => { written = v; return { ...v.data, revision: 3 }; } },
  };
  const command = externalCommand.parse({ threadId, revision: 2, status: "blocked", note: "Needs runtime acceptance" });
  const result = await trackExternal(tx, project, command);
  assert.equal(result.id, externalId(threadId));
  assert.equal(result.link, `/dearbuild#${result.id}`);
  assert.deepEqual(written.where, { projectId_key: { projectId: "estio-pilot", key: result.id }, id: result.id, revision: 2, state: "external-working" });
  assert.equal(written.data.state, "external-blocked");
  for (const key of ["approval", "leaseToken", "leaseUntil", "workerId", "attempt"]) assert.ok(!(key in written.data));
  await assert.rejects(trackExternal(tx, project, { ...command, revision: 1 }), /conflict/);
  tx.$queryRaw = async () => [{ key: result.id, revision: 2, state: "working" }];
  await assert.rejects(trackExternal(tx, project, command), /conflict/);
});
test("registration uses stable ledger key, and duplicate registration cannot overwrite scope", async () => {
  let record: any;
  const tx: any = { $queryRaw: async () => [record], buildJob: {
    create: async ({ data }: any) => { record = { ...data, revision: 1 }; return record; },
  } };
  const spec = { title: "Library", outcome: "Cards", reason: "Owner request", scope: ["lib/studio/"], nodeIds: [], acceptance: ["Cards render"], baseRevision: "a".repeat(40), endpoint: "review", taskType: "implementation", profileId: "external-t3", quality: 3, tools: ["code-write"], owner: "estio-build" };
  const command = externalCommand.parse({ threadId, spec, status: "working", note: "Already executing" });
  const result = await trackExternal(tx, project, command);
  assert.equal(record.projectId, "estio-pilot");
  assert.equal(record.key, result.id);
  assert.equal(record.state, "external-working");
  assert.equal(record.approval, undefined);
  await assert.rejects(trackExternal(tx, project, command), /conflict/);
  await assert.rejects(trackExternal(tx, project, { ...command, revision: 1 }), /immutable/);
});

test("external CLI sends only the reporting bearer to the pilot and never falls back to worker authority", () => {
  const worker = randomBytes(32).toString("hex"), reporter = randomBytes(32).toString("hex");
  const fake = `globalThis.fetch = async (url, options) => {
    if (url.href !== "https://estio.co/api/build/external" || options.redirect !== "error" ||
        options.headers.authorization !== "Bearer " + process.env.BUILD_EXTERNAL_SECRET) process.exit(2);
    return Response.json({ accepted: true });
  };`;
  const run = (env: Record<string, string>, allowed = false) => {
    const result = spawnSync(process.execPath, ["--import", "tsx", "--import", "data:text/javascript," + encodeURIComponent(fake),
      "scripts/build-external.ts"], {
      env: { NODE_ENV: "test", PATH: process.env.PATH, BUILD_ORIGIN: "https://estio.co",
        BUILD_WORKER_SECRET: worker, BUILD_WORKER_HTTP_SECRET: worker, ...env },
      encoding: "utf8", input: JSON.stringify({ threadId, revision: 1, status: "working", note: "test" }),
    });
    assert.equal(result.status, allowed ? 0 : 1);
    for (const token of [worker, reporter]) assert.ok(!(result.stdout + result.stderr).includes(token));
    assert.equal(result.stdout.trim(), allowed ? '{"accepted":true}' : "");
  };
  run({});
  run({ BUILD_EXTERNAL_SECRET: "short" });
  run({ BUILD_EXTERNAL_SECRET: reporter, BUILD_ORIGIN: "https://substo.com" });
  run({ BUILD_EXTERNAL_SECRET: reporter }, true);
});
