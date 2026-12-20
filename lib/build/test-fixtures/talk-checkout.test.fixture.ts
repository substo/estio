import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";

export const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...args], {
  cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  env: { NODE_ENV: "test", PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "file" },
}).trim();
export const commit = (root: string) => git(root, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
  "commit", "--allow-empty", "-m", "synthetic");
export const origin = "git@github.com:substo/estio.git";
export function identity(dir: string) {
  const { dev, ino } = statSync(dir, { bigint: true });
  return `${dev}:${ino}`;
}

export function syntheticCheckout(t: TestContext) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "talk-destination-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const checkout = path.join(root, "checkout"), worktreePath = path.join(root, "conversation");
  git(root, "init", "-b", "main", checkout);
  commit(checkout);
  git(checkout, "remote", "add", "origin", origin);
  git(checkout, "worktree", "add", "-b", "build/discuss", worktreePath);
  const base = git(checkout, "rev-parse", "HEAD");
  const binding = {
    workerId: "mac", environmentId: "local", t3ProjectId: "project", projectId: "estio-pilot",
    repositoryId: "estio-repository", repository: "github.com/substo/estio", checkout,
    checkoutId: identity(checkout), commonDir: path.join(checkout, ".git"),
    commonId: identity(path.join(checkout, ".git")), checkoutHead: base,
  };
  return { root, checkout, worktreePath, base, binding };
}
