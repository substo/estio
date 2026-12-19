import "server-only";
import { constants, lstat, open, readlink } from "node:fs/promises";
import type { BigIntStats } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

const root = "/home/martin";
const state = join(root, ".deploy-state");
const live = join(root, "estio-app");

// The guard uses UTC with either six fractional digits or none.
// Check the calendar without rounding the captured string to JS milliseconds.
const publication = z.object({
  revision: z.string().regex(/^[0-9a-f]{40}$/),
  buildId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  slot: z.enum(["blue", "green"]),
  at: z.string().regex(/^(?!0000)\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{6})?\+00:00$/).refine(at => {
    const date = new Date(at);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 19) === at.slice(0, 19);
  }),
}).strict();

type Publication = Readonly<z.infer<typeof publication>>;
export type LocalReleaseEvidence =
  | { status: "unknown" }
  | { status: "local-match"; environment: "production"; current: Publication; previous: Publication };

// publish() strips the predecessor's own previous field. A bootstrap can be
// that predecessor, but has no post-soak publication of its own.
const published = publication.extend({ token: z.string().regex(/^[A-Za-z0-9_-]{8,128}$/) });
const committed = published.extend({
  previous: z.union([
    published,
    publication.extend({ bootstrap: z.literal("explicit-operator-verified-live-build") }),
  ]),
});

function project({ revision, buildId, fingerprint, slot, at }: Publication): Publication {
  return { revision, buildId, fingerprint, slot, at };
}

function parseCurrent(raw: string) {
  const value = committed.parse(JSON.parse(raw));
  // JSON.parse collapses duplicate names, including escaped spellings.
  const fields = (json: string) => json.replace(/"(?:[^"\\]|\\.)*"/g, "").split(":").length;
  if (fields(raw) !== fields(JSON.stringify(value)) || value.slot === value.previous.slot ||
      ("token" in value.previous && value.token === value.previous.token)) return;
  return { current: project(value), previous: project(value.previous) };
}

function unchanged(a: BigIntStats, b: BigIntStats) {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size &&
    a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}

// Bound the actual read even if a file grows after stat. Never follow a
// substituted marker or wait for a pipe writer. Keep all errors private.
async function sample(file: string, limit: number) {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await handle.stat({ bigint: true });
    if (!info.isFile() || info.size < 1 || info.size > limit) throw new Error();
    const buffer = Buffer.alloc(limit + 1);
    const { bytesRead } = await handle.read(buffer);
    if (bytesRead !== Number(info.size) || !unchanged(info, await handle.stat({ bigint: true }))) throw new Error();
    const raw = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(buffer.subarray(0, bytesRead));
    return { file, info, raw };
  } finally {
    await handle.close();
  }
}

async function sameFile(first: Awaited<ReturnType<typeof sample>>) {
  return unchanged(first.info, await lstat(first.file, { bigint: true }));
}

async function localWebSlot(current: Publication, slot: string, next: string) {
  if (process.env.NODE_ENV !== "production" || process.env.PROCESS_ROLE !== "web" ||
      process.env.ESTIO_WEB_REVISION !== current.revision || process.cwd() !== slot ||
      process.env.PORT !== (current.slot === "blue" ? "3001" : "3002")) return false;
  const dir = await lstat(slot, { bigint: true });
  if (!dir.isDirectory() || !unchanged(dir, await lstat(".", { bigint: true })) ||
      !(await lstat(state)).isDirectory() || !(await lstat(next)).isDirectory() ||
      await readlink(live) !== slot) return false;
  try {
    await lstat(join(next, "estio-draining"));
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT";
  }
}

/**
 * Server-local observation only. This cannot attest to proxy routing, the
 * document in a tab, Git ancestry or behavior. Recheck after every wait.
 */
export async function readLocalReleaseEvidence(): Promise<LocalReleaseEvidence> {
  const unknown = { status: "unknown" } as const;
  try {
    if (process.env.PROCESS_ROLE !== "web" || !(await lstat(state)).isDirectory()) return unknown;
    // History is written first. Only the atomic replacement here commits it.
    const record = await sample(join(state, "current-release.json"), 4096);
    const evidence = parseCurrent(record.raw);
    if (!evidence) return unknown;
    const { current } = evidence;
    const slot = join(root, "estio-app-" + current.slot);
    const next = join(slot, ".next");
    const link = await lstat(live, { bigint: true });
    if (!link.isSymbolicLink() || !await localWebSlot(current, slot, next)) return unknown;

    const build = await sample(join(next, "BUILD_ID"), 129);
    const source = await sample(join(next, "estio-source.sha256"), 65);
    const marker = await sample(join(next, "estio-published"), 41);
    // The marker only carries a revision. Reject a known older marker even
    // for the same SHA. File times alone cannot identify a publication.
    if (build.raw.replace(/\n$/, "") !== current.buildId || source.raw !== current.fingerprint + "\n" ||
        marker.raw !== current.revision + "\n" || marker.info.mtimeNs < record.info.mtimeNs) return unknown;

    // Check paths again, including atomic replacement by an identical record.
    if (!await sameFile(build) || !await sameFile(source) || !await sameFile(marker) ||
        !await localWebSlot(current, slot, next) || !unchanged(link, await lstat(live, { bigint: true })) ||
        !await sameFile(record)) return unknown;
    return { status: "local-match", environment: "production", ...evidence };
  } catch {
    return unknown;
  }
}
