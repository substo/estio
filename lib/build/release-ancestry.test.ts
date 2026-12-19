import assert from "node:assert/strict";
import { execFileSync, type ExecFileOptionsWithStringEncoding } from "node:child_process";
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { inventoryRepository } from "./inventory-evidence";
import { projectForDatabaseOperator } from "./project-access";
import { checkReleaseAncestry, type ReleaseAncestryInput } from "./release-ancestry";

const unknown = { status: "unknown" };
const origin = "git@github.com:substo/estio.git";
const project = projectForDatabaseOperator();
const repository = { projectId: project.projectId, ...inventoryRepository };

function fixture(t: TestContext) {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), "dearbuild-ancestry-")));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const checkout = join(temp, "source");
  mkdirSync(checkout);
  function git(args: string[], input?: string) {
    return execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...args], {
      cwd: checkout, input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], timeout: 5000,
      env: { NODE_ENV: "test", PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
        GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "", GIT_TERMINAL_PROMPT: "0" },
    }).trimEnd();
  }
  git(["init", "-q", "--initial-branch=fixture", "--object-format=sha1"]);
  git(["config", "user.name", "Fixture"]);
  git(["config", "user.email", "fixture@example.invalid"]);
  git(["remote", "add", "origin", origin]);
  const empty = git(["mktree"], "");
  const blob = git(["hash-object", "-w", "--stdin"], "feature\n");
  const changed = git(["mktree"], "100644 blob " + blob + "\tfeature\n");
  const commit = (name: string, tree: string, ...parents: string[]) =>
    git(["commit-tree", tree, "-m", name, ...parents.flatMap(p => ["-p", p])]);
  const base = commit("base", empty);
  const feature = commit("work", changed, base);
  const side = commit("other change", empty, base);
  const merge = commit("reviewed integration", changed, side, feature);
  const external = commit("external change", changed, merge);
  const revert = commit("revert feature", empty, external);
  const hotfix = commit("independent hotfix", empty, base);
  git(["update-ref", "HEAD", hotfix]);
  git(["tag", "-a", "published", "-m", "annotated", merge]);
  const tag = git(["rev-parse", "refs/tags/published"]);
  const input: ReleaseAncestryInput = {
    project, repository: { ...repository }, checkout, mergeCommit: merge, environment: "production",
    publication: { revision: external, buildId: "fixture_1", fingerprint: "a".repeat(64), slot: "green",
      at: "2026-12-19T13:30:00.123456+00:00" },
  };
  const publish = (revision: string) => ({ ...input, publication: { ...input.publication, revision } });
  const remove = (id: string) => rmSync(join(checkout, ".git/objects", id.slice(0, 2), id.slice(2)));
  return { temp, checkout, git, input, publish, remove, base, feature, merge, external, revert, hotfix, blob, changed, tag };
}

function observe(input: ReleaseAncestryInput) {
  return checkReleaseAncestry(input, async () => input);
}

test("exact integration, external descendant and revert contain the commit. Hotfix and rollback exclude it", async t => {
  const f = fixture(t);
  const files = () => readdirSync(f.checkout, { recursive: true, encoding: "utf8" }).sort()
    .map(name => [name, lstatSync(join(f.checkout, name), { bigint: true }).ctimeNs]);
  const before = files();
  const refs = f.git(["show-ref"]);
  for (const revision of [f.merge, f.external, f.revert, f.hotfix, f.base]) {
    const input = f.publish(revision);
    const status = revision === f.hotfix || revision === f.base ? "excluded" : "contained";
    assert.deepEqual(await observe(input), {
      status, projectId: project.projectId, repository: inventoryRepository, environment: "production",
      mergeCommit: f.merge, publication: input.publication,
    });
  }
  assert.equal(f.git(["rev-parse", f.revert + "^{tree}"]), f.git(["rev-parse", f.base + "^{tree}"]));
  assert.deepEqual(files(), before);
  assert.equal(f.git(["show-ref"]), refs);
  assert.equal(f.git(["rev-parse", "HEAD"]), f.hotfix);
});

test("republication preserves the full separate identity, detached from later mutation", async t => {
  const { input } = fixture(t);
  const next = { ...input, publication: { ...input.publication, at: "2026-12-19T13:30:00.123457+00:00" } };
  const original = await observe(input);
  const repeated = await observe(next);
  assert.ok(original.status === "contained" && repeated.status === "contained");
  next.publication.at = input.publication.at;
  assert.notDeepEqual(original, repeated);
  assert.equal(repeated.publication.at, "2026-12-19T13:30:00.123457+00:00");
  assert.ok(Object.isFrozen(repeated) && Object.isFrozen(repeated.publication));
});

test("invalid inputs fail before consulting the current observation", async t => {
  const { input } = fixture(t);
  const current = t.mock.fn(async () => input);
  const invalid = [
    null, { project: { ...project } }, { repository: null }, { environment: "preview" },
    { checkout: "." }, { checkout: input.checkout + "\n" },
    ...["projectId", "id", "identity"].map(key => ({ repository: { ...repository, [key]: "other" } })),
    ...[null, 1, [], [input.mergeCommit], "HEAD", "a".repeat(39), "A".repeat(40), "-".repeat(40), input.mergeCommit + "\n"]
      .flatMap(value => [{ mergeCommit: value }, { publication: { ...input.publication, revision: value } }]),
    ...[{ slot: "red" }, { buildId: "" }, { buildId: "a".repeat(129) }, { fingerprint: "1" },
      { at: "2026-02-29T13:30:00+00:00" }, { at: "2026-12-19T13:30:00.123Z" }, { unexpected: "private" }]
      .map(value => ({ publication: { ...input.publication, ...value } })),
  ];
  for (const bad of invalid) {
    const value = bad && { ...input, ...bad };
    assert.deepEqual(await checkReleaseAncestry(value as ReleaseAncestryInput, current), unknown);
  }
  assert.equal(current.mock.callCount(), 0);
});

test("reject stale or revoked scope, wrong path, changed commit and each changed publication field after waits", async t => {
  const { input, base } = fixture(t);
  const changes = [
    { project: { ...project } }, { checkout: input.checkout + "/elsewhere" }, { mergeCommit: base },
    { repository: { ...repository, id: "moved" } }, { environment: "staging" },
    ...[{ revision: base }, { buildId: "other" }, { fingerprint: "b".repeat(64) }, { slot: "blue" },
      { at: "2026-12-19T13:30:00.123457+00:00" }].map(patch => ({ publication: { ...input.publication, ...patch } })),
  ];
  for (const patch of changes) {
    let calls = 0;
    assert.deepEqual(await checkReleaseAncestry(input, async () =>
      ++calls < 3 ? input : { ...input, ...patch } as ReleaseAncestryInput), unknown);
    assert.equal(calls, 3);
  }
  assert.deepEqual(await checkReleaseAncestry(input, async () => null), unknown);
  assert.deepEqual(await checkReleaseAncestry(input, async () => { throw new Error("private"); }), unknown);
  let calls = 0;
  assert.deepEqual(await checkReleaseAncestry(input, async () => {
    if (++calls === 2) Object.assign(input.publication, { revision: base });
    return input;
  }), unknown);
  assert.equal(calls, 2);
});

test("require the authorized physical root and one matching configured and effective Estio origin", async t => {
  const { input, checkout, temp, git } = fixture(t);
  const alias = join(temp, "alias");
  symlinkSync(checkout, alias);
  const copied = join(temp, "copied");
  mkdirSync(copied);
  writeFileSync(join(copied, ".git"), "gitdir: " + join(checkout, ".git") + "\n");
  mkdirSync(join(checkout, "child"));
  for (const path of [temp, alias, copied, join(checkout, "child"), join(checkout, ".git"), join(temp, "missing")]) {
    assert.deepEqual(await observe({ ...input, checkout: path }), unknown);
  }
  git(["config", "--add", "remote.origin.url", origin]);
  assert.deepEqual(await observe(input), unknown);
  git(["config", "--replace-all", "remote.origin.url", "https://github.com/other/estio"]);
  assert.deepEqual(await observe(input), unknown);
  git(["config", "--unset-all", "remote.origin.url"]);
  assert.deepEqual(await observe(input), unknown);
  git(["config", "remote.origin.url", origin]);
  git(["config", "url.https://github.com/other/.insteadOf", "git@github.com:"]);
  assert.deepEqual(await observe(input), unknown);
});

test("recheck the checkout and origin after Git returns", async t => {
  const { input, git } = fixture(t);
  let calls = 0;
  assert.deepEqual(await checkReleaseAncestry(input, async () => {
    if (++calls === 2) git(["config", "remote.origin.url", "https://github.com/substo/estio"]);
    return input;
  }), unknown);
  assert.equal(calls, 2);
});

test("missing tips and non-commit objects including annotated tags cannot establish either result", async t => {
  const { input, publish, blob, changed, tag } = fixture(t);
  for (const id of ["f".repeat(40), blob, changed, tag]) {
    assert.deepEqual(await observe(publish(id)), unknown);
    assert.deepEqual(await observe({ ...input, mergeCommit: id }), unknown);
  }
});

test("reject partial, shallow, redirected and rewritten histories even for equality", async t => {
  const { checkout, git, publish, merge, feature, base } = fixture(t);
  const input = publish(merge);
  for (const [key, value] of [["remote.origin.promisor", "true"], ["remote.other.partialclonefilter", "blob:none"],
    ["extensions.partialClone", "origin"]]) {
    git(["config", key, value]);
    assert.deepEqual(await observe(input), unknown);
    git(["config", "--unset", key]);
  }
  for (const [file, value] of [["shallow", feature], ["info/grafts", merge], ["objects/info/alternates", checkout],
    ["objects/pack/pack-" + "0".repeat(40) + ".promisor", ""]]) {
    const path = join(checkout, ".git", file);
    writeFileSync(path, value + "\n");
    assert.deepEqual(await observe(input), unknown);
    rmSync(path);
  }
  git(["update-ref", "refs/replace/" + merge, base]);
  assert.deepEqual(await observe(input), unknown);
  git(["pack-refs", "--all"]);
  assert.deepEqual(await observe(input), unknown);
});

for (const [missing, type] of [["feature", "parent commit"], ["blob", "blob"], ["changed", "tree"]] as const) {
  test("missing " + type + " in reachable history blocks equality and exclusion", async t => {
    const f = fixture(t);
    f.remove(f[missing]);
    assert.deepEqual(await observe(f.publish(f.merge)), unknown);
    assert.deepEqual(await observe(f.publish(f.hotfix)), unknown);
  });
}

test("a stalled trusted reader times out and receives cancellation", async t => {
  const { input } = fixture(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let signal: AbortSignal | undefined;
  const result = checkReleaseAncestry(input, async s => {
    signal = s;
    return new Promise(() => {});
  });
  t.mock.timers.tick(15_000);
  assert.deepEqual(await result, unknown);
  assert.ok(signal?.aborted);
});

test("the same deadline terminates a stalled Git child and reveals no diagnostics", async t => {
  const { input } = fixture(t);
  const processes: typeof import("node:child_process") = require("node:child_process");
  const run = processes.execFile;
  let closed: Promise<unknown[]> | undefined;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(processes, "execFile", (file: string, args: string[], options: ExecFileOptionsWithStringEncoding,
    callback: (error: Error | null, stdout: string, stderr: string) => void) => {
    assert.equal(file, "git");
    assert.ok(args.includes("--no-lazy-fetch"));
    assert.equal(options.env?.GIT_ALLOW_PROTOCOL, "");
    const child = run(process.execPath, ["-e", "setInterval(() => {}, 1000)"], options, callback);
    closed = new Promise(resolve => child.once("close", (code, signal) => resolve([code, signal])));
    queueMicrotask(() => t.mock.timers.tick(15_000));
    return child;
  });
  assert.deepEqual(await observe(input), unknown);
  assert.ok(closed);
  assert.deepEqual(await closed, [null, "SIGKILL"]);
});

test("Git failure, warnings or unexpected output cannot count as exclusion or containment", async t => {
  const { input } = fixture(t);
  const processes: typeof import("node:child_process") = require("node:child_process");
  const run = processes.execFile;
  const responses = [
    { error: new Error("private diagnostic"), stdout: "1\n", stderr: "" },
    { error: null, stdout: "0\n", stderr: "private warning" },
    { error: null, stdout: "", stderr: "" },
    { error: null, stdout: "2\n", stderr: "" },
  ];
  t.mock.method(processes, "execFile", (file: string, args: string[], options: ExecFileOptionsWithStringEncoding,
    callback: (error: Error | null, stdout: string, stderr: string) => void) => {
    if (!args.includes("--not")) return run(file, args, options, callback);
    const { error, stdout, stderr } = responses.shift()!;
    return run(file, args, options, () => callback(error, stdout, stderr));
  });
  const cases = responses.length;
  for (let i = 0; i < cases; i++) assert.deepEqual(await observe(input), unknown);
  assert.deepEqual(responses, []);
});
