import { MAX_REPOSITORY_FILE_BYTES, repositoryWatchPathPattern, repositoryWatchResult } from "./knowledge-watches-repository-result";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { redactEvidenceSecrets } from "./companion/knowledge-conversation-redaction";
import { defaultConfigDir } from "./companion/config";
import { realpath } from "node:fs/promises";
import { promisify } from "node:util";
import { StudioJobError, type StudioJobHandler } from "./worker/handlers";
import { MAX_WATCH_ITEMS, readRepositoryTarget, watchFingerprint } from "./knowledge-watches-policy";

const run = promisify(execFile);
const PAGE_BYTES = 24_000;
export function repositoryWatchPathMatches(path: string, globs: string[]) {
  if (redactEvidenceSecrets(path) !== path || !repositoryWatchPathPattern.test(path) || path.split("/").some(part => part.startsWith("."))) return false;
  return globs.some(glob => {
    const pattern = glob.split(/(\*\*\/|\*|\?)/).map(piece => {
      if (piece === "**/") return "(?:[^/]+/)*";
      if (piece === "*") return "[^/]*";
      if (piece === "?") return "[^/]";
      return piece.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }).join("");
    return new RegExp(`^${pattern}$`).test(path);
  });
}

export function configuredKnowledgeRepositories(value = process.env.STUDIO_KNOWLEDGE_REPOSITORIES) {
  try {
    const paths: unknown = JSON.parse(value ?? readFileSync(join(defaultConfigDir(), "repositories.json"), "utf8"));
    return Array.isArray(paths) ? paths.filter((path): path is string => typeof path === "string" && path.startsWith("/")).slice(0, 20) : [];
  } catch { return []; }
}

/** Collect committed Markdown blobs. Git object IDs are verified before fixed-argument reads. */
export function createKnowledgeRepositoryHandler(deps: { enabled: () => boolean; repositories?: () => string[] }): StudioJobHandler {
  return async (job, { signal }) => {
    const invalid = (message: string) => new StudioJobError("knowledge_repository_unavailable", message, false);
    if (!deps.enabled()) throw invalid("Mac processing is paused.");
    const { repoPath, includeGlobs } = readRepositoryTarget(job.payload);
    const configured = (deps.repositories ?? configuredKnowledgeRepositories)();
    const approved = await Promise.all(configured.map(path => realpath(path).catch(() => null)));
    const root = await realpath(repoPath).catch(() => null);
    if (!root || !approved.includes(root) || (root !== repoPath && !configured.includes(repoPath))) {
      throw invalid("Allow this checkout in the Mac’s Studio repository configuration.");
    }
    const git = async (args: string[], maxBuffer: number) => (await run("/usr/bin/git", [
      "--no-pager", "--no-replace-objects", "--literal-pathspecs", "-c", "core.hooksPath=/dev/null", ...args,
    ], {
      cwd: root, signal, maxBuffer, timeout: 8000, encoding: "utf8",
      env: { NODE_ENV: process.env.NODE_ENV ?? "production", PATH: "/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0" },
    })).stdout;
    if ((await git(["rev-parse", "--show-toplevel"], 4096)).trim() !== root) throw invalid("Use the checkout’s root path.");
    const head = (await git(["rev-parse", "--verify", "HEAD"], 128)).trim();
    if (!/^[a-f0-9]{40,64}$/.test(head)) throw invalid("The Git checkout has no readable revision.");
    const entries = (await git(["ls-tree", "-rlz", head], 4_000_000)).split("\0").flatMap(row => {
      const match = row.match(/^100(?:644|755) blob ([a-f0-9]{40,64}) +([0-9]+)\t(.+)$/);
      return match && Number(match[2]) <= MAX_REPOSITORY_FILE_BYTES && repositoryWatchPathMatches(match[3], includeGlobs)
        ? [{ oid: match[1], path: match[3] }] : [];
    }).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0).slice(0, MAX_WATCH_ITEMS);
    const requested = typeof job.payload.cursor === "string" ? job.payload.cursor : "";
    const known = (job.payload.items ?? {}) as Record<string, string>;
    const files: Array<{ path: string; text: string }> = [];
    let cursor: string | null = null;
    let bytes = 0;
    for (const file of entries.filter(file => file.path > requested)) {
      signal.throwIfAborted();
      const text = redactEvidenceSecrets((await git(["cat-file", "blob", file.oid], MAX_REPOSITORY_FILE_BYTES + 1)).replace(/\u0000/g, ""), "lines").trim();
      if (text && known[file.path] !== watchFingerprint(text)) {
        const size = Buffer.byteLength(JSON.stringify({ path: file.path, text }));
        if (files.length && (files.length >= 12 || bytes + size > PAGE_BYTES)) {
          return repositoryWatchResult.parse({ repositoryFiles: files, cursor, history: await history() });
        }
        // Control-heavy/binary files with a Markdown extension have no readable bounded evidence.
        if (size <= PAGE_BYTES && !/[\x01-\x08\x0b\x0c\x0e-\x1f]/.test(text)) {
          files.push({ path: file.path, text });
          bytes += size;
        }
      }
      cursor = file.path;
    }
    return repositoryWatchResult.parse({ repositoryFiles: files, cursor: null, history: await history() });

    async function history() {
      if (!files.length) return "";
      const since = typeof job.payload.since === "string" && Number.isFinite(Date.parse(job.payload.since))
        ? new Date(job.payload.since).toISOString() : "30 days ago";
      return redactEvidenceSecrets(await git(["log", "-8", `--since=${since}`, "--format=%h %s", head, "--", ...files.map(file => file.path)], 12_000), "lines").trim().slice(0, 800);
    }
  };
}
