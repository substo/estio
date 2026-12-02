import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { writeKnowledgeRepositories } from "./repositories-file";

test("writes a private atomic allowlist, dropping missing and relative paths", async () => {
  const dir = await mkdtemp(join(tmpdir(), "estio-repos-"));
  try {
    const repo = join(dir, "repo");
    await mkdir(repo);
    const saved = await writeKnowledgeRepositories([repo, repo, "relative", join(dir, "missing")], join(dir, "cfg"));
    assert.deepEqual(saved, [await realpath(repo)]);
    const file = join(dir, "cfg", "repositories.json");
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    assert.deepEqual(JSON.parse(await readFile(file, "utf8")), saved);
    assert.deepEqual(await readdir(join(dir, "cfg")), ["repositories.json"]);
    await writeKnowledgeRepositories([], join(dir, "cfg"));
    assert.deepEqual(JSON.parse(await readFile(file, "utf8")), []);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
