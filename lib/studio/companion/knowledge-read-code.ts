import { execFile } from "node:child_process";
import { readFile, realpath } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import { promisify } from "node:util";
import { repositoryAllowlistFile } from "./repositories-file";

const run = promisify(execFile);
const secretPath = /(^|\/)(\.env[^/]*|.*secret[^/]*|.*credential[^/]*|.*\.pem|.*\.key|id_rsa[^/]*)$/i;
const codePath = /\.(tsx?|jsx?|mjs|cjs|sql|md|json|css|swift)$/;

export async function allowedRepositories(file = repositoryAllowlistFile()): Promise<string[]> {
  try {
    const value = JSON.parse(await readFile(file, "utf8"));
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  } catch { return []; }
}

async function git(root: string, args: string[]) {
  try { return (await run("git", ["-C", root, ...args], { maxBuffer: 2_000_000, timeout: 15_000 })).stdout; } catch (error) {
    const out = (error as { stdout?: string }).stdout; return typeof out === "string" ? out : "";
  }
}

/** Read-only look at the allow-listed repositories: search file names and code, or read a short span of one tracked file. */
export async function readCode(input: { query?: string; path?: string; from?: number; to?: number }, roots: string[]): Promise<Record<string, unknown>> {
  if (!roots.length) return { error: "no_repository", message: "No code repository is available on this Mac." };
  if (input.path) {
    for (const root of roots) {
      const full = join(root, input.path);
      const real = await realpath(full).catch(() => null);
      const rel = real ? relative(root, real) : "";
      if (!real || rel.startsWith("..") || isAbsolute(rel) || secretPath.test(rel) || !codePath.test(rel)) continue;
      if (!(await git(root, ["ls-files", "--", rel])).trim()) continue;
      const lines = (await readFile(real, "utf8")).split("\n");
      const from = Math.max(1, input.from ?? 1), to = Math.min(lines.length, input.to ?? from + 79, from + 149);
      return { path: rel, from, to, totalLines: lines.length, text: lines.slice(from - 1, to).map((line, index) => `${from + index}: ${line.slice(0, 240)}`).join("\n") };
    }
    return { error: "not_found", message: "That path is not a tracked source file." };
  }
  const query = input.query?.trim();
  if (!query) return { error: "invalid_input", message: "Give a query or a path." };
  const results: Array<{ path: string; line?: number; text?: string }> = [];
  for (const root of roots) {
    const files = (await git(root, ["ls-files"])).split("\n").filter(file => codePath.test(file) && !secretPath.test(file));
    for (const file of files.filter(file => file.toLowerCase().includes(query.toLowerCase())).slice(0, 10)) results.push({ path: file });
    const grep = await git(root, ["grep", "-n", "-I", "-i", "-F", "--max-count=2", "-e", query, "--", "app", "components", "lib"]);
    for (const line of grep.split("\n").slice(0, 40)) {
      const match = /^([^:]+):(\d+):(.*)$/.exec(line);
      if (match && codePath.test(match[1]) && !secretPath.test(match[1]) && !/\.test\./.test(match[1])) results.push({ path: match[1], line: Number(match[2]), text: match[3].trim().slice(0, 160) });
      if (results.length >= 30) break;
    }
  }
  return { results: results.slice(0, 30), note: results.length ? "Read a path with from and to to see the component." : "No match." };
}
