import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { discoverProjectCandidates } from "./project-discovery";

test("finds main checkouts, ignores linked worktrees, and uses transcript cwds", async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), "estio-discovery-")));
  try {
    await mkdir(join(home, "Projects", "alpha", ".git"), { recursive: true });
    await mkdir(join(home, "Projects", "node_modules", "dep", ".git"), { recursive: true });
    await mkdir(join(home, "work", "beta", ".git"), { recursive: true });
    await mkdir(join(home, "Projects", "alpha-wt"), { recursive: true });
    await writeFile(join(home, "Projects", "alpha-wt", ".git"), `gitdir: ${join(home, "Projects", "alpha", ".git", "worktrees", "wt")}\n`);
    await mkdir(join(home, "elsewhere", "gamma", ".git"), { recursive: true });
    const claude = join(home, ".claude", "projects", "-x");
    await mkdir(claude, { recursive: true });
    await writeFile(join(claude, "s.jsonl"), JSON.stringify({ cwd: join(home, "elsewhere", "gamma", "sub"), type: "user" }) + "\n");
    await utimes(join(claude, "s.jsonl"), new Date(Date.now() + 5000), new Date(Date.now() + 5000));
    const alpha = join(home, "Projects", "alpha");
    const beta = join(home, "work", "beta");
    for (const [path, remote] of [[alpha, "https://fixture-token@github.com/example/alpha.git"], [beta, "git@github.com:example/beta.git"]]) {
      await writeFile(join(path, ".git", "HEAD"), "ref: refs/heads/main\n");
      await mkdir(join(path, ".git", "objects"));
      await mkdir(join(path, ".git", "refs"));
      await writeFile(join(path, ".git", "config"), `[remote "origin"]\n  url = ${remote}\n`);
    }
    const found = await discoverProjectCandidates({ home, allowedCheckouts: [alpha] });
    const names = found.map(item => item.name);
    assert.deepEqual([...names].sort(), ["alpha", "beta", "gamma"]);
    assert.equal(names[0], "gamma");
    assert.equal(found.find(item => item.name === "alpha")?.githubRepo, "example/alpha");
    assert.equal(found.find(item => item.name === "beta")?.githubRepo, undefined);
    assert.ok(found.every(item => item.path.startsWith(home) && !item.path.includes("node_modules")));
  } finally { await rm(home, { recursive: true, force: true }); }
});
