import { constants } from "node:fs";
import { mkdir, open, realpath, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { defaultConfigDir } from "./config";

export const MAX_KNOWLEDGE_REPOSITORIES = 20;
export const repositoryAllowlistFile = (dir = defaultConfigDir()) => join(dir, "repositories.json");

/** Replace the allowlist atomically: a private temp file renamed over `repositories.json`, mode 600, at most 20 real absolute paths. */
export async function writeKnowledgeRepositories(paths: readonly string[], dir = defaultConfigDir()) {
  const clean: string[] = [];
  for (const path of paths) {
    if (typeof path !== "string" || !path.startsWith("/") || path.length > 1024 || /[\x00-\x1f\x7f]/.test(path) || path.split("/").includes("..")) continue;
    const real = await realpath(path).catch(() => null);
    if (real && !clean.includes(real)) clean.push(real);
  }
  if (clean.length > MAX_KNOWLEDGE_REPOSITORIES) throw new Error("too_many_repositories");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const temp = join(dir, `.repositories-${randomUUID()}`);
  try {
    const file = await open(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    try { await file.writeFile(JSON.stringify(clean)); await file.sync(); } finally { await file.close(); }
    await rename(temp, repositoryAllowlistFile(dir));
  } finally { await rm(temp, { force: true }); }
  return clean;
}
