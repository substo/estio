import "server-only";
import { constants, lstat, open, readlink } from "node:fs/promises";
import type { BigIntStats } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { matchesSourceFile, publication, type Publication } from "./release-publication";
import type { ReleaseGaps } from "./owner-chat-api";

const root = "/home/martin";
const state = join(root, ".deploy-state");
const live = join(root, "estio-app");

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

function parseManifest(raw: string) {
  const value = committed.parse(JSON.parse(raw));
  // JSON.parse collapses duplicate names, including escaped spellings.
  const fields = (json: string) => json.replace(/"(?:[^"\\]|\\.)*"/g, "").split(":").length;
  if (fields(raw) !== fields(JSON.stringify(value)) || value.slot === value.previous.slot ||
      ("token" in value.previous && value.token === value.previous.token)) return;
  return value;
}

function parseCurrent(raw: string) {
  const value = parseManifest(raw);
  if (value) return { current: project(value), previous: project(value.previous) };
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
    const buffer = Buffer.alloc(Number(info.size) + 1);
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
    if (build.raw.replace(/\n$/, "") !== current.buildId || !matchesSourceFile(source.raw, current) ||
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

// This result covers the isolated importer fixture only. It never satisfies
// the independent signatures required for a live behavior comparison.
export async function isolatedImportCommit() {
  try {
    const release = await readLocalReleaseEvidence();
    if (release.status !== "local-match") return;
    const {revision:head,buildId,fingerprint,slot} = release.current;
    const file = await sample(join(root,"estio-app-"+slot,".next","dearbuild-import-check.json"),512);
    if (file.raw !== JSON.stringify({head,buildId,fingerprint,test:"repeat-video-v1"}) ||
        file.info.nlink !== BigInt(1) || (file.info.mode & BigInt(0o022)) !== BigInt(0)) return;
    const after = await readLocalReleaseEvidence();
    if (after.status === "local-match" && JSON.stringify(after.current) === JSON.stringify(release.current) &&
        await sameFile(file)) return head.slice(0,12);
  } catch { return; }
}

// Only carry a verified Library placement across a complete first-parent
// comparison. Other parents, partial diffs and older release archives cannot
// establish continuity. The caller checks the serving slot again before save.
export async function sameLibraryPlacement(current: Publication, scanned: string) {
  if (current.revision === scanned) return true;
  const areas = new Map<string,string[]>();
  const parents = await releaseParents(join(root,"estio-app-"+current.slot,".next","dearbuild-parents.json"),current,areas);
  let head: string | undefined = current.revision;
  while (head && head !== scanned) {
    const changed = areas.get(head);
    if (!changed || changed.some(code => ["library","studio","feedback"].includes(code))) return false;
    head = parents.get(head)?.[0];
  }
  return head === scanned;
}

export type ReleaseTrail = {
  recall?:"corrected-choice-v1";
  releases: Publication[];
  parents: Map<string, string[]>;
  // Optional codes for recent first-parent diffs. Missing data cannot prove a change.
  areas?: Map<string,string[]>;
  // Historical edges prove a past release only. Never include these in serving.
  historical?: Map<string,string[]>;
  partial: boolean;
  gaps?: Pick<ReleaseGaps,"releases"|"commits">;
};

// Only follow the links from the committed publication. A history file can
// exist before a failed switch and must never establish a release by itself.
export async function readReleaseTrail(): Promise<ReleaseTrail> {
  const empty: ReleaseTrail = { releases: [], parents: new Map(), partial: true, gaps:{releases:"unavailable"} };
  const evidence = await readLocalReleaseEvidence();
  if (evidence.status !== "local-match") return empty;
  const { current } = evidence;
  try {
    const record = await sample(join(state, "current-release.json"), 4096);
    const head = parseManifest(record.raw);
    if (!head || JSON.stringify(project(head)) !== JSON.stringify(current)) return empty;
    const releases = [current];
    const priorReleases: Array<z.infer<typeof published>> = [];
    let cursor = head.previous;
    const seen = new Set([head.token]);
    const history = join(state, "history");
    const gaps: NonNullable<ReleaseTrail["gaps"]> = {};
    const deadline = Date.now() + 300;
    while ("token" in cursor) {
      if (seen.has(cursor.token)) { gaps.releases = "gap"; break; }
      if (releases.length >= 128) { gaps.releases = "limit"; break; }
      if (Date.now() > deadline) { gaps.releases = "timeout"; break; }
      seen.add(cursor.token);
      releases.push(project(cursor));
      priorReleases.push(cursor);
      try {
        if (!(await lstat(history)).isDirectory()) throw Error();
        const previous = await sample(join(history, cursor.token + ".json"), 4096);
        const value = parseManifest(previous.raw);
        if (!value || value.token !== cursor.token ||
            JSON.stringify(project(value)) !== JSON.stringify(project(cursor)) || !await sameFile(previous)) throw Error();
        cursor = value.previous;
      } catch {
        gaps.releases = "gap";
        break;
      }
    }
    const checks:Pick<ReleaseTrail,"recall">={};
    const areas = new Map<string,string[]>();
    const parents = await releaseParents(join(root,"estio-app-" + current.slot,".next","dearbuild-parents.json"),current,areas,checks);
    const historical = new Map<string,string[]>();
    let reads = 0;
    for (const prior of priorReleases) {
      if (parents.has(prior.revision) || historical.has(prior.revision)) continue;
      if (++reads > 4) { gaps.commits ??= "limit"; break; }
      if (Date.now() > deadline) { gaps.commits ??= "timeout"; break; }
      if (!await lstat(history).then(info => info.isDirectory(), () => false)) { gaps.commits = "earlier"; break; }
      const graph = await releaseParents(join(history,prior.token+".parents"),prior);
      if (!graph.size || graph.size + historical.size > 100000) {
        gaps.commits ??= graph.size ? "limit" : "earlier";
        continue;
      }
      for (const [id,edges] of graph)
        if (!parents.has(id)) historical.set(id,edges);
    }
    const checked = await readLocalReleaseEvidence();
    if (checked.status !== "local-match" || JSON.stringify(checked.current) !== JSON.stringify(current) || !await sameFile(record)) return empty;
    const partial = !!(gaps.releases || gaps.commits);
    return { releases, parents, historical, ...checks, ...(areas.size ? {areas} : {}), partial, ...(partial ? {gaps} : {}) };
  } catch { return empty; }
}

async function releaseParents(path:string,current:Publication,areas?:Map<string,string[]>,checks?:Pick<ReleaseTrail,"recall">) {
  const parents = new Map<string,string[]>();
  try {
    const file = await sample(path, 5*1024*1024);
    const data = JSON.parse(file.raw);
    if (data.head !== current.revision || data.buildId !== current.buildId || data.fingerprint !== current.fingerprint ||
        !await sameFile(file)) throw Error();
    const lines = data.parents.split("\n") as string[];
    if (lines[0].split(" ")[0] !== current.revision || lines.length > 50000) throw Error();
    // Reverse topological order proves closure and excludes cycles.
    for (const line of lines.reverse()) {
      const [id,...ids] = line.split(" ");
      if (!/^[a-f0-9]{40}$/.test(id) || parents.has(id) || ids.some(p => !parents.has(p))) throw Error();
      parents.set(id,ids);
    }
    const pending = [current.revision], reachable = new Set<string>();
    while (pending.length) {
      const id = pending.pop()!;
      if (reachable.has(id)) continue;
      reachable.add(id);
      for (const parent of parents.get(id) ?? []) pending.push(parent);
    }
    if (reachable.size !== parents.size) throw Error();
    if (areas && data.areas && typeof data.areas==="object") {
      let id:string|undefined=current.revision;
      while (id && areas.size<512 && Object.hasOwn(data.areas,id)) {
        const codes=data.areas[id];
        if (!Array.isArray(codes) || codes.length>24 || codes.some(c=>typeof c!=="string" || !/^[a-z]{1,16}$/.test(c))) break;
        areas.set(id,codes);
        id=parents.get(id)?.[0];
      }
    }
    if(checks && data.recall==="corrected-choice-v1" && file.info.nlink===BigInt(1) &&
      (file.info.mode & BigInt(0o022))===BigInt(0)) checks.recall=data.recall;
  } catch { parents.clear(); areas?.clear(); }
  return parents;
}
