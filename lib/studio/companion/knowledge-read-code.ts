import { lstat, readFile, realpath, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { redactEvidenceSecrets } from "./knowledge-conversation-redaction";
import { MAX_FILE_BYTES, createCodeGit, readBlobs, readCodeTree, resolveCodeCommit } from "./knowledge-code";
import { nextRoute } from "../knowledge-code-policy";
import { repositoryAllowlistFile } from "./repositories-file";
import { projectOid, type ProjectSourcePolicy } from "../knowledge-agent/project-policy";
import { StudioJobError } from "../worker/handlers";

const secretPath = /(?:^|\/)(?:\.env[^/]*|[^/]*(?:secret|credential|password)[^/]*|[^/]*\.(?:pem|key|p12|pfx)|id_(?:rsa|ed25519)[^/]*|\.git|\.ssh|\.aws)(?:\/|$)/i;
const generatedPath = /(?:^|\/)(?:node_modules|vendor|\.next|coverage|dist|build|\.vercel|playwright-report)(?:\/|$)|(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock)$/i;
export const projectRemovalQuote = (path: string) => `Deleted from the committed tree: ${path}`;
const configPath = /(?:^|\/)(?:Caddyfile|Dockerfile(?:\.[\w-]+)?|Makefile|Procfile|Gemfile|go\.mod|Cargo\.toml|package\.json|(?:[\w.-]+\.)?config\.[\w]+|[\w.-]*compose\.ya?ml|tsconfig[\w.-]*\.json)$/i;
const codePath = /\.(tsx?|jsx?|mjs|cjs|sql|mdx?|json|css|swift|ya?ml|toml|py|rs|go|sh)$/i;
const safePath = /^[A-Za-z0-9_./()@+ [\]-]{1,255}$/;
const within = (path: string, prefix: string) => path === prefix || path.startsWith(prefix + "/");

export async function allowedRepositories(file = repositoryAllowlistFile()): Promise<string[]> {
  try {
    const value = JSON.parse(await readFile(file, "utf8"));
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  } catch { return []; }
}

function includeProjectPath(path: string, policy: ProjectSourcePolicy) {
  return safePath.test(path) && !path.includes("..") && !path.startsWith("/") && (codePath.test(path) || configPath.test(path)) && !secretPath.test(path) && !generatedPath.test(path)
    && redactEvidenceSecrets(path) === path
    && (!policy.include.length || policy.include.some(prefix => within(path, prefix)))
    && !policy.exclude.some(prefix => within(path, prefix));
}

const unavailable = () => new StudioJobError("knowledge_project_unavailable", "The registered checkout or branch is unavailable on this Mac.", false);

/** Opaque identity of this checkout on the registered Mac, including Git's checkout entry. */
export async function projectRootIdentity(root: string) {
  if (await realpath(root) !== root) return null;
  const [directory, gitEntry] = await Promise.all([stat(root, { bigint: true }), lstat(`${root}/.git`, { bigint: true })]);
  if (!directory.isDirectory() || !gitEntry.isDirectory() && !gitEntry.isFile()) return null;
  // A worktree uses a .git file. Bind it to the authorized worktree as well as its directory.
  const link = gitEntry.isFile() && gitEntry.size <= BigInt(4096) ? await readFile(`${root}/.git`, "utf8") : "";
  if (gitEntry.isFile() && !link.startsWith("gitdir: ")) return null;
  return createHash("sha256").update(`${root}\0${directory.dev}:${directory.ino}\0${gitEntry.dev}:${gitEntry.ino}\0${link}`).digest("hex");
}

export async function projectRootInventory(roots: string[]) {
  return Object.fromEntries((await Promise.all(roots.slice(0, 20).map(async root => {
    const identity = await projectRootIdentity(root).catch(() => null);
    return identity ? [[root, identity] as const] : [];
  }))).flat());
}

type Tree = Awaited<ReturnType<typeof readCodeTree>>;
type FileEntry = Tree["files"][number];
const projectTrees = new Map<string, Tree>();
const clean = (text: string) => redactEvidenceSecrets(text, "lines").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "");

export async function openProjectSnapshot(policy: ProjectSourcePolicy, rootId: string, repositories: () => Promise<string[]>,
  signal?: AbortSignal, authorize?: (commit?: string) => Promise<void>, pinned?: string) {
  const { root, ref } = policy;
  const git = createCodeGit(root, signal);
  const stillAllowed = async () => {
    signal?.throwIfAborted();
    if (!(await repositories()).includes(root) || await projectRootIdentity(root).catch(() => null) !== rootId) throw unavailable();
  };
  try {
    await authorize?.();
    await stillAllowed();
    if ((await git(["rev-parse", "--show-toplevel"], { maxBuffer: 4096 })).trimEnd() !== root) throw unavailable();
    const include = (path: string) => includeProjectPath(path, policy);
    const commit = await resolveCodeCommit(ref, git, pinned);
    if (pinned && commit !== pinned) {
      throw new StudioJobError("knowledge_project_ref_changed", "The saved revision is no longer on the authorized branch.", false);
    }
    const check = async () => {
      await authorize?.(commit);
      await stillAllowed();
      // A fast-forward preserves the pin. A rewrite can remove it from the authorized ref.
      const current = (await git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { maxBuffer: 512 })).trim();
      if (!projectOid.safeParse(current).success || current !== commit &&
        !await git(["merge-base", "--is-ancestor", commit, current], { maxBuffer: 512 }).then(() => true, () => false)) throw unavailable();
    };
    await check();
    const loadTree = async (revision: string) => {
      const key = JSON.stringify([rootId, ref, policy.include, policy.exclude, revision]);
      const cached = projectTrees.get(key);
      if (cached) return cached;
      const result = await readCodeTree(ref, git, revision, true, include, false);
      if (result.files.length <= 20_000) {
        if (projectTrees.size >= 3) projectTrees.delete(projectTrees.keys().next().value!);
        projectTrees.set(key, result);
      }
      return result;
    };
    const tree = await loadTree(commit);
    const files = new Map(tree.files.map(entry => [entry.path, entry.blob]));
    const blobs = new Map<string, string>();
    const guarded = async <T>(read: () => Promise<T>) => {
      try {
        await check();
        const result = await read();
        await check();
        return result;
      } catch (error) {
        signal?.throwIfAborted();
        if (error instanceof StudioJobError) throw error;
        throw unavailable();
      }
    };
    const ancestor = (previous: string) => projectOid.safeParse(previous).success &&
      git(["merge-base", "--is-ancestor", previous, tree.commit], { maxBuffer: 512 }).then(() => true, error => {
        if (error.code === 1) return false;
        // A previous object can disappear after a rewrite and garbage collection.
        return git(["cat-file", "-t", previous], { maxBuffer: 512 }).then(() => { throw error; }, () => false);
      });
    const deltas = new Map<string, Array<{ path: string; blob: string | null; previousBlob: string | null }>>();
    const historyPaths = new Map<string, { paths: string[]; fullyScoped: boolean; subject?: string }>();
    await check();
    return {
      ...tree,
      stillAllowed,
      check,
      contains: (path: string) => files.has(path),
      fileToken: (path: string) => createHash("sha256").update(rootId + "\0" + path).digest("hex").slice(0, 24),
      isAncestor: (previous: string) => previous === tree.commit ? Promise.resolve(true) : guarded(async () => ancestor(previous)),
      async readFile(path: string) {
        const blob = files.get(path);
        if (!blob) return null;
        return guarded(async () => {
          if (!blobs.has(blob)) {
            const size = Number((await git(["cat-file", "-s", blob], { maxBuffer: 512 })).trim());
            if (!Number.isSafeInteger(size) || size < 0 || size > MAX_FILE_BYTES) return null;
            const text = (await readBlobs(root, [blob], signal)).get(blob);
            if (text === undefined || text.includes("\0")) return null;
            // Keep only redacted text, and cap the lifetime cache independently of repository size.
            if (blobs.size >= 24) blobs.delete(blobs.keys().next().value!);
            blobs.set(blob, clean(text));
          }
          return { path, blob, text: blobs.get(blob)! };
        });
      },
      /** Metadata only. Includes removals and gives a stable offset inside the pinned pair. */
      compare(previous: string, offset = 0, area?: string) {
        return guarded(async () => {
          if (!await ancestor(previous)) return { rebuild: true as const, commit: tree.commit };
          if (!deltas.has(previous)) {
            const before = previous === tree.commit ? tree : await loadTree(previous);
            const prior = new Map(before.files.map(file => [file.path, file.blob]));
            const changes = tree.files.flatMap(file => {
              const blob = prior.get(file.path);
              prior.delete(file.path);
              return file.blob === blob ? [] : [{ path: file.path, blob: file.blob, previousBlob: blob ?? null }];
            });
            if (deltas.size >= 3) deltas.delete(deltas.keys().next().value!);
            deltas.set(previous, [...changes, ...[...prior].map(([path, previousBlob]) => ({ path, blob: null, previousBlob }))]
              .sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
          }
          const all = deltas.get(previous)!.filter(change => !area || projectArea(change.path) === area);
          return { rebuild: false as const, commit: tree.commit, previous, ...page(all, offset, 40, "changes") };
        });
      },
      async removal(path: string, previous: string) {
        if (!include(path) || files.has(path)) return null;
        return guarded(async () => {
          if (!await ancestor(previous)) return null;
          const before = await readCodeTree(ref, git, previous, true, name => name === path, false, path);
          return before.files[0]?.blob ?? null;
        });
      },
      /** Only the first-parent window. Mixed-scope commit subjects can describe excluded material. */
      history(previous: string | undefined, area: string | undefined, offset = 0) {
        return guarded(async () => {
          const incremental = previous && await ancestor(previous);
          const range = incremental ? `${previous}..${tree.commit}` : tree.commit;
          const limit = 12;
          const cap = incremental ? Number.MAX_SAFE_INTEGER : 24;
          const count = Math.min(limit, cap - offset);
          if (count < 1) return { commits: [], nextOffset: null, bounded: true };
          const listing = await git(["log", "--first-parent", "--format=%H%x09%cI%x09%P", `--skip=${offset}`, `-n${count + 1}`, range, "--"], { maxBuffer: 8192 });
          const commits = [];
          const rows = listing.trim().split("\n").filter(Boolean);
          for (const row of rows.slice(0, count)) {
            const [sha, at, parents] = row.split("\t");
            const parent = parents?.split(" ")[0];
            if (!projectOid.safeParse(sha).success || parent && !projectOid.safeParse(parent).success || !Number.isFinite(Date.parse(at))) throw unavailable();
            let metadata = historyPaths.get(sha);
            if (!metadata) {
              const fields = (await git(["diff-tree", "--root", "--no-commit-id", "--no-renames", "--raw", "-r", "-z", ...(parent ? [parent] : []), sha, "--"],
                { maxBuffer: 16_000_000 })).split("\0").slice(0, -1);
              const paths: string[] = [];
              for (let index = 0; index + 1 < fields.length; index += 2) {
                const [modeBefore, modeAfter] = fields[index].slice(1).split(" ");
                const path = fields[index + 1];
                if (/^(?:000000|100644|100755)$/.test(modeBefore) && /^(?:000000|100644|100755)$/.test(modeAfter)
                  && include(path)) paths.push(path);
              }
              metadata = { paths, fullyScoped: fields.length === paths.length * 2 };
              if (historyPaths.size >= 96) historyPaths.delete(historyPaths.keys().next().value!);
              historyPaths.set(sha, metadata);
            }
            const scoped = metadata.paths.filter(path => !area || projectArea(path) === area);
            if (!scoped.length) continue;
            if (metadata.fullyScoped && metadata.subject === undefined) {
              metadata.subject = clean((await git(["show", "-s", "--format=%s", sha], { maxBuffer: 128_000 })).trim()).slice(0, 180);
            }
            const { subject } = metadata;
            commits.push({ sha, at, ...(subject && { subject }), paths: scoped.slice(0, 8), pathCount: scoped.length });
          }
          return { commits, nextOffset: rows.length > count && offset + count < cap ? offset + count : null,
            bounded: rows.length > count && offset + count >= cap };
        });
      },
    };
  } catch (error) {
    // Git and fs errors may include source text, command output and local paths.
    signal?.throwIfAborted();
    if (error instanceof StudioJobError && ["knowledge_project_ref_changed", "knowledge_project_scope"].includes(error.code)) throw error;
    throw unavailable();
  }
}

export type ProjectSnapshot = Awaited<ReturnType<typeof openProjectSnapshot>>;
export function page<T, K extends string>(all: T[], offset: number, limit: number, key: K) {
  return { [key]: all.slice(offset, offset + limit), nextOffset: all.length > offset + limit ? offset + limit : null,
    total: all.length } as Record<K, T[]> & { nextOffset: number | null; total: number };
}

type CodeReadInput = { query?: string; path?: string; from?: number; to?: number };
async function fileSpan(snapshot: ProjectSnapshot, path: string, from = 1, to = from + 79) {
  if (from < 1 || to < from) return;
  const file = await snapshot.readFile(path);
  if (!file) return;
  const lines = file.text.split(/\r?\n/);
  if (from > lines.length) return;
  to = Math.min(lines.length, to, from + 149);
  return { path, from, to, totalLines: lines.length, blob: file.blob, commit: snapshot.commit,
    lines: lines.slice(from - 1, to).map(line => line.slice(0, 240)), file };
}

export async function readCode(input: CodeReadInput, snapshot: ProjectSnapshot): Promise<Record<string, unknown>> {
  if (input.path) {
    const span = await fileSpan(snapshot, input.path, input.from, input.to);
    if (!span) return { error: "not_found", message: "That span is outside the authorized snapshot." };
    const { lines, file, ...anchor } = span;
    const { projectImports } = await import("./knowledge-code-map");
    const imports = /\.[cm]?[jt]sx?$/.test(file.path) ? projectImports(file, snapshot.contains).slice(0, 16) : [];
    return { ...anchor, imports, text: lines.map((line, index) => `${anchor.from + index}: ${line}`).join("\n") };
  }
  const query = input.query?.trim().toLowerCase();
  if (!query) return { error: "invalid_input", message: "Give a path or a filename query." };
  const names = snapshot.files.filter(file => file.path.toLowerCase().includes(query));
  return { commit: snapshot.commit, ...page(names, 0, 20, "results") };
}

const deepAreas = new Set(["app", "pages", "src", "lib", "components"]);
export function projectArea(path: string): string {
  const parts = path.split("/");
  if (parts.length === 1) return "(root files)";
  if (!deepAreas.has(parts[0]) || parts.length === 2) return parts[0].length <= 120 ? parts[0] : "(long paths)";
  const depth = /^\(.*\)$/.test(parts[1]) && parts.length > 3 ? 3 : 2;
  const area = parts.slice(0, depth).join("/");
  return area.length <= 120 ? area : parts[0];
}

export type ProjectSavedArea = { fingerprint?: string; commit?: string };
export function projectFileKind(path: string) {
  const route = nextRoute(path);
  if (route) return route;
  if (configPath.test(path)) return { kind: "config" as const };
  if (/\.md$/i.test(path)) return { kind: "documentation" as const };
  return { kind: "module" as const };
}

function fileRank(file: FileEntry) {
  if (/^README\.md$/i.test(file.path)) return 0;
  const kind = projectFileKind(file.path).kind;
  return kind === "page" || kind === "api" ? 1 : kind === "config" ? 2 : kind === "documentation" ? 3 : 4;
}

export function projectAreas(snapshot: Tree, saved: Record<string, ProjectSavedArea | undefined>, rewritten = new Set<string>()) {
  const files = new Map<string, FileEntry[]>();
  for (const file of snapshot.files) {
    if (/\.test\.|\.spec\.|(?:^|\/)(?:__tests__|tests)(?:\/|$)/.test(file.path)) continue;
    const area = projectArea(file.path);
    if (!files.has(area)) files.set(area, []);
    files.get(area)!.push(file);
  }
  for (const area of Object.keys(saved)) if (!files.has(area)) files.set(area, []);
  return [...files].map(([area, entries]) => {
    const fingerprint = createHash("sha256").update(entries.map(file => `${file.path} ${file.blob}`).join("\n")).digest("hex").slice(0, 16);
    const ranked = [...entries].sort((a, b) => fileRank(a) - fileRank(b));
    return { area, files: entries.length, fingerprint, changed: saved[area]?.fingerprint !== fingerprint || rewritten.has(area),
      removed: !entries.length, sample: ranked.slice(0, 4).map(file => file.path), entries: ranked };
  }).sort((a, b) => Number(b.changed) - Number(a.changed) || Number(b.removed) - Number(a.removed) ||
    Number(b.area === "(root files)") - Number(a.area === "(root files)") || b.files - a.files || a.area.localeCompare(b.area));
}

export async function codeQuoteAnchor(snapshot: ProjectSnapshot, ref: { codePath: string; from: number; to: number; quote: string }) {
  const span = await fileSpan(snapshot, ref.codePath, ref.from, ref.to);
  if (!span || span.to !== ref.to || !ref.quote.trim() || !span.lines.join("\n").includes(ref.quote)) return null;
  return { ...ref, blob: span.blob };
}
