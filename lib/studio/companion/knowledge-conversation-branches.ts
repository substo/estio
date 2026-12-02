import { conversationFilePath } from "./knowledge-conversation-redaction";

/** A read-only Git runner, as created by createCodeGit. */
export type BranchGit = (args: string[], options?: { maxBuffer?: number }) => Promise<string>;

export const BRANCH_BASES = ["release/studio-go-live", "origin/release/studio-go-live", "main", "origin/main"];
const MAX_FILES = 60;
const MAX_BYTES = 2_400;
const MAX_CHANGED = 400;
const REF = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,198}$/;

const quiet = async (git: BranchGit, args: string[]) => { try { return (await git(args)).trim(); } catch { return ""; } };
const names = (output: string) => output.split("\n").map(line => line.trim()).filter(Boolean);

/**
 * Files a T3 thread's branch changed, from Git alone (no model). Unmerged branches use their own commits since the merge base.
 * Merged branches use the merge commit that brought them in, or a base-branch commit whose message names the branch.
 */
export async function threadBranchFiles(git: BranchGit, branch: string | null, bases = BRANCH_BASES): Promise<string[]> {
  if (!branch || !REF.test(branch) || bases.includes(branch) || /^(?:work\/shared-root)/.test(branch)) return [];
  const present: string[] = [];
  for (const base of bases) if (await quiet(git, ["rev-parse", "--verify", "-q", `${base}^{commit}`])) present.push(base);
  if (!present.length) return [];
  let tip = "";
  for (const candidate of [`refs/heads/${branch}`, `refs/remotes/origin/${branch}`]) {
    tip = await quiet(git, ["rev-parse", "--verify", "-q", `${candidate}^{commit}`]);
    if (tip) break;
  }
  let changed: string[] = [];
  for (const base of present) {
    if (tip) {
      const mergeBase = await quiet(git, ["merge-base", tip, base]);
      if (mergeBase && mergeBase !== tip) { changed = names(await quiet(git, ["diff", "--name-only", mergeBase, tip])); break; }
      const merges = names(await quiet(git, ["log", "--merges", "--ancestry-path", "--format=%H", `${tip}..${base}`]));
      const merge = merges.at(-1);
      if (merge) { changed = names(await quiet(git, ["diff", "--name-only", `${merge}^1`, merge])); break; }
      // A fast-forwarded branch has no merge commit. Its reflog still starts at the commit it was created from.
      const created = names(await quiet(git, ["reflog", "show", "--format=%H", `refs/heads/${branch}`])).at(-1);
      if (created && created !== tip) { changed = names(await quiet(git, ["diff", "--name-only", created, tip])); if (changed.length) break; }
    }
    const named = (await quiet(git, ["log", "-n1", "--format=%H", "--fixed-strings", `--grep=${branch}`, base]));
    if (named) {
      const parents = (await quiet(git, ["rev-list", "--parents", "-n1", named])).split(" ").length - 1;
      changed = names(await quiet(git, parents > 1 ? ["diff", "--name-only", `${named}^1`, named] : ["show", "--name-only", "--format=", named]));
      break;
    }
  }
  if (changed.length > MAX_CHANGED) return [];
  const clean = [...new Set(changed.map(conversationFilePath).filter((path): path is string => Boolean(path)))];
  // Code and pages first: they are what areas are built from. Documentation and migrations come last.
  const rank = (path: string) => /^(?:app|lib|components|scripts)\//.test(path) ? 0 : /^(?:documentation|prisma|studio)\//.test(path) ? 2 : 1;
  clean.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  const kept: string[] = [];
  let bytes = 0;
  for (const path of clean) { if (kept.length >= MAX_FILES || bytes + path.length + 1 > MAX_BYTES) break; kept.push(path); bytes += path.length + 1; }
  return kept;
}
