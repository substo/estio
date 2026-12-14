import { lstat, readFile, realpath, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { redactEvidenceSecrets } from "./knowledge-conversation-redaction";
import { createCodeGit, readCodeSnapshot, type CodeSnapshot } from "./knowledge-code";
import { repositoryAllowlistFile } from "./repositories-file";
import { projectOid, type ProjectSourcePolicy } from "../knowledge-agent/project-policy";
import { StudioJobError } from "../worker/handlers";

const secretPath = /(?:^|\/)(?:\.env[^/]*|[^/]*(?:secret|credential|password)[^/]*|[^/]*\.(?:pem|key|p12|pfx)|id_(?:rsa|ed25519)[^/]*|\.git|\.ssh|\.aws)(?:\/|$)/i;
const codePath = /\.(tsx?|jsx?|mjs|cjs|sql|md|json|css|swift|ya?ml|toml|py|rs|go|sh)$/i;
const safePath = /^[A-Za-z0-9_./()@+ [\]-]{1,255}$/;
const within = (path: string, prefix: string) => path === prefix || path.startsWith(prefix + "/");

export async function allowedRepositories(file = repositoryAllowlistFile()): Promise<string[]> {
  try {
    const value = JSON.parse(await readFile(file, "utf8"));
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  } catch { return []; }
}

function includeProjectPath(path: string, policy: ProjectSourcePolicy) {
  return safePath.test(path) && !path.includes("..") && !path.startsWith("/") && codePath.test(path) && !secretPath.test(path)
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

export async function openProjectSnapshot(policy: ProjectSourcePolicy, rootId: string, repositories: () => Promise<string[]>, signal?: AbortSignal) {
  const { root, ref } = policy;
  const git = createCodeGit(root, signal);
  const stillAllowed = async () => {
    if (!(await repositories()).includes(root) || await projectRootIdentity(root).catch(() => null) !== rootId) throw unavailable();
  };
  try {
    await stillAllowed();
    if ((await git(["rev-parse", "--show-toplevel"], { maxBuffer: 4096 })).trimEnd() !== root) throw unavailable();
    const snapshot = await readCodeSnapshot(root, ref, git, signal, null, false, path => includeProjectPath(path, policy));
    await stillAllowed();
    const redacted = redactProjectSnapshot(snapshot);
    return {
      ...redacted,
      stillAllowed,
      /** Compare only a commit reachable from this session's authorized ref, with the same path and redaction policy. */
      async compare(previous: string) {
        try {
          await stillAllowed();
          if (!projectOid.safeParse(previous).success ||
              !await git(["merge-base", "--is-ancestor", previous, snapshot.commit], { maxBuffer: 512 }).then(() => true, () => false)) {
            return { rebuild: true as const, commit: snapshot.commit };
          }
          const before = await readCodeSnapshot(root, ref, git, signal, previous, true, path => includeProjectPath(path, policy));
          await stillAllowed();
          const prior = new Map(before.files.map(file => [file.path, file.blob]));
          const changes = snapshot.files.flatMap(file => {
            const blob = prior.get(file.path);
            prior.delete(file.path);
            return file.blob === blob ? [] : [{ path: file.path, blob: file.blob, previousBlob: blob ?? null }];
          });
          return { rebuild: false as const, commit: snapshot.commit, previous,
            changes: [...changes, ...[...prior].map(([path, previousBlob]) => ({ path, blob: null, previousBlob }))].slice(0, 300),
            more: changes.length + prior.size > 300 };
        } catch {
          signal?.throwIfAborted();
          throw unavailable();
        }
      },
    };
  } catch {
    // Git and fs errors may include source text, command output and local paths.
    signal?.throwIfAborted();
    throw unavailable();
  }
}

function redactProjectSnapshot(snapshot: CodeSnapshot): CodeSnapshot {
  return { ...snapshot, files: snapshot.files.map(file => ({
    ...file, text: redactEvidenceSecrets(file.text, "lines").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, ""),
  })) };
}

type CodeReadInput = { query?: string; path?: string; from?: number; to?: number };
function fileSpan(snapshot: CodeSnapshot, path: string, from = 1, to = from + 79) {
  const file = snapshot.files.find(item => item.path === path);
  if (!file || from < 1 || to < from) return;
  const lines = file.text.split(/\r?\n/);
  if (from > lines.length) return;
  to = Math.min(lines.length, to, from + 149);
  return { path, from, to, totalLines: lines.length, blob: file.blob, commit: snapshot.commit,
    lines: lines.slice(from - 1, to).map(line => line.slice(0, 240)) };
}

export function readCode(input: CodeReadInput, snapshot: CodeSnapshot): Record<string, unknown> {
  if (input.path) {
    const span = fileSpan(snapshot, input.path, input.from, input.to);
    if (!span) return { error: "not_found", message: "That span is outside the authorized snapshot." };
    const { lines, ...anchor } = span;
    return { ...anchor, text: lines.map((line, index) => `${anchor.from + index}: ${line}`).join("\n") };
  }
  const query = input.query?.trim().toLowerCase();
  if (!query) return { error: "invalid_input", message: "Give a query or a path." };
  const names = snapshot.files.filter(file => file.path.toLowerCase().includes(query)).slice(0, 10);
  const results: Array<{ path: string; blob: string; line?: number; text?: string }> = names.map(({ path, blob }) => ({ path, blob }));
  for (const { path, blob, text } of snapshot.files) {
    if (results.length >= 30) break;
    let matches = 0;
    const lines = text.split(/\r?\n/);
    for (const [index, line] of lines.entries()) {
      if (!line.toLowerCase().includes(query)) continue;
      results.push({ path, blob, line: index + 1, text: line.slice(0, 160) });
      if (++matches >= 2 || results.length >= 30) break;
    }
  }
  return { commit: snapshot.commit, results };
}

const deepAreas = new Set(["app", "pages", "src", "lib", "components"]);
export function projectArea(path: string): string {
  const parts = path.split("/");
  if (parts.length === 1) return "(root files)";
  if (!deepAreas.has(parts[0]) || parts.length === 2) return parts[0];
  const depth = /^\(.*\)$/.test(parts[1]) && parts.length > 3 ? 3 : 2;
  return parts.slice(0, depth).join("/");
}

export function readProjectMap(snapshot: CodeSnapshot, saved: Record<string, { fingerprint?: string } | undefined>) {
  const files = new Map<string, CodeSnapshot["files"]>();
  for (const file of snapshot.files) {
    if (/\.test\./.test(file.path)) continue;
    const area = projectArea(file.path);
    if (!files.has(area)) files.set(area, []);
    files.get(area)!.push(file);
  }
  const all = [...files].map(([area, list]) => {
    const fingerprint = createHash("sha256").update(list.map(file => `${file.path} ${file.blob}`).join("\n")).digest("hex").slice(0, 16);
    return { area, files: list.length, fingerprint, changed: saved[area]?.fingerprint !== fingerprint, sample: list.slice(0, 5).map(file => file.path) };
  }).sort((a, b) => Number(b.changed) - Number(a.changed) || b.files - a.files || a.area.localeCompare(b.area));
  return { commit: snapshot.commit, areas: all.slice(0, 60), omittedAreas: Math.max(0, all.length - 60), changedAreas: all.filter(item => item.changed).length };
}

export function codeQuoteAnchor(snapshot: CodeSnapshot, ref: { codePath: string; from: number; to: number; quote: string }) {
  const span = fileSpan(snapshot, ref.codePath, ref.from, ref.to);
  if (!span || span.to !== ref.to || !ref.quote.trim() || !span.lines.join("\n").includes(ref.quote)) return null;
  return { ...ref, blob: span.blob };
}
