import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { inventoryEvidence } from "./inventory-evidence";
import { removedObservation } from "./pages";
import { scanSources, sourceFileId, type Scan } from "./scanner";
import { buildTestDatabase } from "./test-postgres";

const page = "app/page.tsx", retired = "app/old/page.tsx";
const sources: Record<string, string> = {
  [page]: 'import "@/lib/util"; import "@/components/view";',
  [retired]: 'import "@/lib/util";',
  "lib/util.ts": "export const message = 'Hello';",
  "components/view.tsx": 'import("./dynamic");',
};
const scan = (head: string, paths = Object.keys(sources)) => scanSources(head, paths, path => sources[path]);

function repository(t: TestContext) {
  const root = mkdtempSync("/tmp/dearbuild-source-");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env: NodeJS.ProcessEnv = { NODE_ENV: "test", PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null", GIT_ALLOW_PROTOCOL: "", GIT_TERMINAL_PROMPT: "0" };
  const git = (...args: string[]) => execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...args],
    { cwd: root, env, encoding: "utf8" }).trim();
  const commit = () => {
    git("add", "-A");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "snapshot");
    return git("rev-parse", "HEAD");
  };
  git("init", "-q");
  git("remote", "add", "origin", "git@github.com:substo/estio.git");
  for (const dir of ["app/old", "lib", "components"]) mkdirSync(root + "/" + dir, { recursive: true });
  for (const [file, text] of Object.entries(sources)) writeFileSync(root + "/" + file, text);
  writeFileSync(root + "/lib/skip.test.ts", "ignored");
  const head = commit();
  const generate = (pin: string, ok = true) => {
    const result = spawnSync(process.execPath, ["--import", "tsx", "scripts/build-inventory-evidence.ts", root, pin],
      { env, encoding: "utf8" });
    assert.equal(result.status, ok ? 0 : 1, result.stderr);
    if (!ok) {
      assert.equal(result.stdout, "");
      assert.ok(!result.stderr.includes(root) && !result.stderr.includes("private-value"));
    }
    return result.stdout.trim();
  };
  return { root, git, commit, head, generate };
}

test("offline generation requires an exact local commit, canonical origin and complete usable Git objects", t => {
  const { root, git, commit, head, generate } = repository(t);
  const expected = inventoryEvidence("estio-pilot", scan(head));
  assert.equal(generate(head), expected);
  generate("HEAD", false);
  generate(head.slice(0, 12), false);
  generate(git("rev-parse", "HEAD^{tree}"), false);
  git("config", "url.https://private-value.invalid/.insteadOf", "git@github.com:");
  generate(head, false);
  git("config", "--unset", "url.https://private-value.invalid/.insteadOf");
  git("config", "--add", "remote.origin.url", "https://github.com/substo/estio");
  generate(head, false);
  git("config", "--replace-all", "remote.origin.url", "https://github.com/other/estio");
  generate(head, false);
  git("config", "--replace-all", "remote.origin.url", "https://github.com/substo/estio");
  writeFileSync(root + "/lib/util.ts", Buffer.from([255]));
  const invalid = commit();
  generate(invalid, false);
  git("replace", head, invalid);
  assert.equal(generate(head), expected);
  symlinkSync("util.ts", root + "/lib/link.ts");
  writeFileSync(root + "/lib/util.ts", sources["lib/util.ts"]);
  generate(commit(), false);
  const blob = git("--no-replace-objects", "rev-parse", head + ":lib/util.ts");
  const loose = (id: string) => root + "/.git/objects/" + id.slice(0, 2) + "/" + id.slice(2);
  rmSync(loose(blob));
  generate(head, false);
  // A different, well-formed loose object under the requested name is also invalid.
  copyFileSync(loose(git("rev-parse", "HEAD:app/page.tsx")), loose(blob));
  generate(head, false);
});

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("worker POST accepts only the complete independently reviewed inventory", { skip: !bin }, async t => {
  const { db, sql } = await buildTestDatabase(t, bin!);
  const { POST } = await import("../../app/api/build/worker/route");
  const { root, head, commit, generate } = repository(t);
  const secret = randomBytes(32).toString("hex");
  process.env.BUILD_WORKER_HTTP_SECRET = secret;
  process.env.BUILD_WORKER_ID = "mac";
  const initial = scan(head);
  const evidence = generate(head);
  const post = (scan: Scan, extra = {}, token = secret) => POST(new Request("https://estio.co/api/build/worker", {
    method: "POST", headers: { host: "estio.co", authorization: "Bearer " + token },
    body: JSON.stringify({ action: "reconcile", scan, ...extra }),
  }));
  const order = { orderBy: { id: "asc" as const } };
  const state = async () => ({
    controls: await db.buildControl.findMany(order), nodes: await db.buildNode.findMany(order),
    edges: await db.buildEdge.findMany(order), jobs: await db.buildJob.findMany(order), talks: await db.buildTalk.findMany(order),
  });
  const reject = async (scan: Scan, status = 409, extra = {}) => {
    const before = await state();
    const response = await post(scan, extra);
    assert.equal(response.status, status);
    assert.ok(!(await response.text()).includes(evidence));
    assert.deepEqual(await state(), before);
  };
  const accept = async (scan: Scan, changed: number) => {
    const response = await post(scan);
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.head, scan.head);
    assert.equal(result.changed, changed);
  };

  await t.test("no bootstrap from worker values, missing configuration or wrong repository", async () => {
    delete process.env.BUILD_INVENTORY_EVIDENCE;
    process.env.REVIEWED_HEAD = head;
    await reject(initial);
    await reject(initial, 400, { evidence });
    await reject(initial, 400, { source: "internal" });
    for (const invalid of ["", "invalid", evidence.replace("estio-pilot", "other"), evidence.replace("substo", "other")]) {
      process.env.BUILD_INVENTORY_EVIDENCE = invalid;
      await reject(initial);
    }
    process.env.BUILD_INVENTORY_EVIDENCE = evidence;
    assert.equal((await post(initial, {}, "bad")).status, 403);
    const registration = await db.buildRepository.delete({ where: { id: "estio-repository" } });
    await reject(initial, 403);
    await db.buildRepository.create({ data: registration });
    assert.equal(await db.buildControl.count(), 0);
  });

  await accept(initial, 4);
  const saved = await state();
  assert.equal(saved.edges.length, 3);
  assert.equal(saved.jobs.length + saved.talks.length, 0);
  await t.test("normalized repeats leave all stored fields intact", async () => {
    await accept(initial, 0);
    await accept({ head, files: initial.files.map(f => ({ ...f, imports: [...f.imports].reverse() })).reverse() }, 0);
    assert.deepEqual(await state(), saved);
  });

  rmSync(root + "/" + retired);
  const remaining = Object.keys(sources).filter(p => p !== retired);
  const partial = scan(head, remaining);
  await t.test("a missing working page, a different file or changed graph cannot replace the last map", async () => {
    assert.equal(generate(head), evidence);
    await reject(partial);
    const [first, ...others] = initial.files;
    const substitute = "app/substitute/page.tsx";
    for (const patch of [
      { path: substitute, id: sourceFileId(substitute) }, { hash: "0".repeat(64) },
      { imports: [] }, { imports: [others[0].id, first.imports[1]] }, { uncertain: !first.uncertain },
    ]) await reject({ head, files: [{ ...first, ...patch }, ...others] });
    await reject({ ...initial, head: "a".repeat(40) });
    delete process.env.BUILD_INVENTORY_EVIDENCE;
    await reject(partial);
    process.env.BUILD_INVENTORY_EVIDENCE = evidence;
  });

  const next = scan(commit(), remaining);
  await t.test("only an independent pin change permits deletion and blocks old replays", async () => {
    await reject(next);
    process.env.BUILD_INVENTORY_EVIDENCE = evidence.replace(head, next.head);
    await reject({ ...initial, head: next.head });
    await reject(next);
    process.env.BUILD_INVENTORY_EVIDENCE = generate(next.head);
    await reject(initial);
    await reject({ ...initial, head: next.head });
    await accept(next, 1);
    const after = await state();
    assert.equal(after.edges.length, 2);
    assert.equal((after.nodes.find(n => n.id === sourceFileId(retired))!.spec as { observed: string }).observed, removedObservation);
    await accept(next, 0);
    await reject(initial);
    assert.deepEqual(await state(), after);
  });

  await t.test("a concurrent registration change takes effect before the waiting request writes", async () => {
    const before = await state();
    let pending!: Promise<Response>;
    await db.$transaction(async tx => {
      await tx.buildRepository.updateMany({ data: { identity: "github.com/other/estio" } });
      pending = post(next);
      // Wait until POST actually contests our row lock, then commit the change.
      for (let i = 0; i < 100; i++) {
        const waits = await tx.$queryRaw`SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`;
        if (Array.isArray(waits) && waits.length) return;
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.fail("Reconcile did not wait for the registration lock");
    });
    assert.equal((await pending).status, 409);
    assert.deepEqual(await state(), before);
    await db.buildRepository.updateMany({ data: { identity: "github.com/substo/estio" } });
  });

  await t.test("the registration must match project, record ID and canonical identity together", async () => {
    // Only the disposable copy can represent a registration in another project.
    sql("-c", `ALTER TABLE "BuildRepository" RENAME TO registered;
      CREATE TABLE "BuildRepository" AS TABLE registered;`);
    for (const patch of [{ identity: "github.com/other/estio" }, { id: "other" }, { projectId: "other" }]) {
      await db.buildRepository.updateMany({ data: patch });
      await reject(next, 403);
      sql("-c", 'TRUNCATE "BuildRepository"; INSERT INTO "BuildRepository" TABLE registered');
    }
  });
});
