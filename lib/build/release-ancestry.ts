import { execFile } from "node:child_process";
import { lstat, opendir, realpath } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { inventoryRepository } from "./inventory-evidence";
import { projectIdOf, type BuildProjectContext } from "./project-access";
import { publication, type Publication } from "./release-publication";
import { matchesEstioOrigin } from "./worker-diagnostics";

// Trusted internal inputs only. Project scope does not grant access. The caller
// independently authorizes the physical checkout and reads the current registration.
export type ReleaseAncestryInput = Readonly<{
  project: BuildProjectContext;
  repository: Readonly<{ projectId: string; id: string; identity: string }>;
  checkout: string;
  mergeCommit: string;
  environment: "production";
  publication: Publication;
}>;

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error("Unverified ancestry");
}

function snapshot(input: ReleaseAncestryInput) {
  const { project, repository, checkout, mergeCommit, environment } = input;
  const projectId = projectIdOf(project);
  check(repository.projectId === projectId && repository.id === inventoryRepository.id &&
    repository.identity === inventoryRepository.identity && environment === "production");
  check(typeof checkout === "string" && isAbsolute(checkout) && checkout.length <= 4096 && !/[\x00-\x1f\x7f]/.test(checkout));
  check(typeof mergeCommit === "string" && /^[a-f0-9]{40}$/.test(mergeCommit));
  const current = Object.freeze(publication.parse(input.publication));
  return { checkout, binding: { projectId, repository: inventoryRepository, environment, mergeCommit, publication: current } };
}

export type ReleaseAncestry =
  | { status: "unknown" }
  | Readonly<{ status: "contained" | "excluded" } & ReturnType<typeof snapshot>["binding"]>;

function localGit(cwd: string, signal: AbortSignal) {
  return (...args: string[]) => new Promise<string>((resolve, reject) => {
    signal.throwIfAborted();
    const child = execFile("git", [
      "--no-lazy-fetch", "--no-replace-objects", "--no-optional-locks",
      "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "-c", "core.commitGraph=false",
      "-c", "pack.useBitmaps=false", "-c", "advice.graftFileDeprecated=false", ...args,
    ], {
      cwd, killSignal: "SIGKILL", maxBuffer: 64 * 1024, encoding: "utf8",
      env: { NODE_ENV: "production", PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
        GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "", GIT_TERMINAL_PROMPT: "0", GIT_NO_REPLACE_OBJECTS: "1",
        GIT_GRAFT_FILE: "/dev/null" },
    }, (error, stdout, stderr) => {
      if (error || stderr || stdout.includes("\uFFFD")) reject(new Error("Git read failed"));
      else resolve(stdout);
    });
    // execFile can use SIGTERM on AbortSignal cancellation even with killSignal set.
    const stop = () => child.kill("SIGKILL");
    signal.addEventListener("abort", stop, { once: true });
    child.once("close", () => signal.removeEventListener("abort", stop));
    child.stdin?.end();
  });
}

async function absent(file: string) {
  try {
    await lstat(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  throw new Error("Unsupported Git history");
}

async function directory(path: string) {
  check(await realpath(path) === path);
  const stat = await lstat(path, { bigint: true });
  check(stat.isDirectory());
  return [stat.dev, stat.ino, stat.ctimeNs];
}

async function source(root: string, git: ReturnType<typeof localGit>) {
  const checkout = await directory(root);
  const layout = await git("rev-parse", "--path-format=absolute", "--show-toplevel", "--absolute-git-dir",
    "--git-common-dir", "--is-shallow-repository", "--show-object-format");
  const [top, gitDir, common] = layout.split("\n");
  check(top === root && layout === [root, gitDir, common, "false", "sha1", ""].join("\n"));
  // A copied .git pointer can report this directory as its top level while
  // the repository still registers another checkout.
  const registered = await git("worktree", "list", "--porcelain", "-z");
  check(registered.split("\0\0").some(entry => entry.startsWith("worktree " + root + "\0")));
  const worktree = await directory(gitDir);
  const repository = await directory(common);
  const configured = await git("config", "--null", "--get-all", "remote.origin.url");
  const effective = (await git("remote", "get-url", "--all", "origin")).replace(/\n$/, "");
  check(matchesEstioOrigin(configured, effective));

  const keys = await git("config", "--null", "--name-only", "--list");
  check(!keys.split("\0").some(key => /^(extensions\.partialclone|remote\..*\.(promisor|partialclonefilter))$/i.test(key)));
  check(await git("for-each-ref", "--count=1", "--format=%(refname)", "refs/replace/") === "");
  for (const file of ["shallow", "info/grafts", "objects/info/alternates"]) await absent(join(common, file));
  const objects = await directory(join(common, "objects"));
  const packPath = join(common, "objects/pack");
  const packDirectory = await directory(packPath);
  const packs = await opendir(packPath);
  let count = 0;
  for await (const entry of packs) check(++count <= 4096 && !entry.name.endsWith(".promisor"));
  return { checkout, layout, worktree, repository, objects, packDirectory, effective };
}

type Current = (signal: AbortSignal) => Promise<ReleaseAncestryInput | null>;

/** Local observation only. No inference about traffic, behavior or authorization. */
export async function checkReleaseAncestry(input: ReleaseAncestryInput, readCurrent: Current): Promise<ReleaseAncestry> {
  const unknown = { status: "unknown" } as const;
  const controller = new AbortController();
  const { signal } = controller;
  const limit = 15_000;
  const deadline = performance.now() + limit;
  const timer = setTimeout(() => controller.abort(), limit);
  async function observe(): Promise<ReleaseAncestry> {
    const expected = snapshot(input);
    async function confirm() {
      signal.throwIfAborted();
      const current = await readCurrent(signal);
      check(current && isDeepStrictEqual(expected, snapshot(current)) && isDeepStrictEqual(expected, snapshot(input)));
      check(performance.now() < deadline);
    }
    await confirm();
    const { checkout, binding } = expected;
    const { mergeCommit, publication: { revision } } = binding;
    const git = localGit(checkout, signal);
    const before = await source(checkout, git);
    for (const id of [mergeCommit, revision]) check(await git("cat-file", "-t", id) === "commit\n");
    // A fast positive, equality or an early negative could hide a missing parent.
    // Walk both histories including trees and blobs before interpreting the difference.
    const objects = await git("rev-list", "--objects", "--count", "--missing=error", mergeCommit, revision, "--");
    check(/^[1-9]\d*\n$/.test(objects));
    // The merge has no unique reachable commits exactly when the release contains it.
    const difference = await git("rev-list", "--max-count=1", "--count", mergeCommit, "--not", revision, "--");
    check(difference === "0\n" || difference === "1\n");
    await confirm();
    check(isDeepStrictEqual(before, await source(checkout, git)));
    await confirm();
    return Object.freeze({ status: difference === "0\n" ? "contained" : "excluded", ...binding });
  }
  try {
    return await Promise.race([observe(), new Promise<typeof unknown>(resolve =>
      signal.addEventListener("abort", () => resolve(unknown), { once: true }))]);
  } catch {
    return unknown;
  } finally {
    clearTimeout(timer);
  }
}
