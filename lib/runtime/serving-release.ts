import { readFile, realpath } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

/** Use the deploy root shared by the blue/green slots, independent of the web service account's home. */
export async function readServingRelease(buildId: string | null, workingDirectory = process.cwd()): Promise<string | null> {
  if (!buildId) return null;
  try {
    const slot = await realpath(workingDirectory);
    if (!/^estio-app-(blue|green)$/.test(basename(slot))) return null;
    const manifest = JSON.parse(await readFile(join(dirname(slot), ".deploy-state", "current-release.json"), "utf8")) as {
      revision?: unknown; buildId?: unknown;
    };
    return manifest.buildId === buildId && typeof manifest.revision === "string" && /^[a-f0-9]{40}$/.test(manifest.revision)
      ? manifest.revision : null;
  } catch {
    return null;
  }
}
