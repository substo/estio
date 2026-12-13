import { createHash } from "node:crypto";
import { lstat, mkdir, opendir, realpath, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { StudioJobError, type StudioJobHandler } from "../worker/handlers";
import type { ErasureCacheHeartbeat, ErasureCacheWork } from "../knowledge-erasure-device-policy";

const uuid = z.string().uuid();
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === "ENOENT";

export function createKnowledgeErasureCache(base: string, origin: string, deviceId: string) {
  const active = new Map<string, Set<AbortController>>();
  const fenced = new Set<string>();
  const acks = new Map<string, ErasureCacheWork>();
  // The trusted companion base may have a system alias in its ancestors. Never
  // follow a link at the base itself or in the dedicated cache namespace.
  async function cacheDirectory(locationId: string, create: boolean) {
    const baseStat = await lstat(base);
    if (!baseStat.isDirectory() || baseStat.isSymbolicLink() || baseStat.uid !== process.getuid?.() || (baseStat.mode & 0o077)) {
      throw new Error("unsafe_cache_base");
    }
    const root = await realpath(base);
    const scope = createHash("sha256").update(JSON.stringify([origin, deviceId, locationId])).digest("hex");
    let parent = root;
    for (const component of ["owned-video-v1", scope]) {
      parent = join(parent, component);
      if (create) await mkdir(parent, { mode: 0o700 }).catch(error => {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      });
      const stat = await lstat(parent);
      if (!stat.isDirectory() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) || await realpath(parent) !== parent) {
        throw new Error("unsafe_cache_directory");
      }
    }
    return parent;
  }

  function identity(locationId: string, recordId: string) {
    return JSON.stringify([locationId, uuid.parse(recordId)]);
  }

  async function tombstone(dir: string, recordId: string, create = false) {
    const path = join(dir, `${uuid.parse(recordId)}.erased`);
    if (create) await writeFile(path, "", { flag: "wx", mode: 0o600 }).catch(error => {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    });
    const stat = await lstat(path).catch(error => {
      if (!missing(error)) throw error;
      return null;
    });
    if (stat && (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid?.() || stat.size !== 0)) {
      throw new Error("unsafe_cache_tombstone");
    }
    return Boolean(stat);
  }

  async function ownedNames(dir: string, recordId: string) {
    const names = [];
    let scanned = 0;
    for await (const entry of await opendir(dir)) {
      if (++scanned > 10_000) throw new Error("incomplete_cache_inventory");
      if (entry.name.startsWith(`${recordId}.`) && entry.name !== `${recordId}.erased`) names.push(entry.name);
    }
    return names;
  }

  async function clear(locationId: string, recordId: string) {
    try {
      const dir = await cacheDirectory(locationId, true);
      await tombstone(dir, recordId, true);
      const names = await ownedNames(dir, recordId);
      // The cache owns only exact record files and its staging files.
      const supported = new RegExp(`^${recordId}\\.(?:json(?:\\.studio-video-[A-Za-z0-9]+\\.part)?|ocr\\.(?:mp4|mkv|webm)(?:\\.studio-video-[A-Za-z0-9]+\\.part)?)$`);
      const owned = names.filter(name => supported.test(name));
      for (const name of owned) {
        const path = join(await cacheDirectory(locationId, false), name);
        const stat = await lstat(path).catch(error => { if (!missing(error)) throw error; return null; });
        if (!stat) continue;
        if (!stat.isFile() || stat.uid !== process.getuid?.() || stat.nlink !== 1) continue;
        await unlink(path).catch(error => { if (!missing(error)) throw error; });
      }
      return (await ownedNames(await cacheDirectory(locationId, false), recordId)).length === 0;
    } catch {
      return false;
    }
  }

  let processing = false;
  return {
    async directory(locationId: string, recordId?: string) {
      const dir = await cacheDirectory(locationId, true);
      return recordId && await tombstone(dir, recordId) ? undefined : dir;
    },
    wrap(handler: StudioJobHandler): StudioJobHandler {
      return async (job, context) => {
        if (!uuid.safeParse(job.payload.recordId).success) return handler(job, context);
        const recordId = job.payload.recordId as string;
        const record = identity(job.location_id, recordId);
        const erased = await cacheDirectory(job.location_id, false).then(dir => tombstone(dir, recordId)).catch(() => false);
        if (erased || fenced.has(record)) throw new StudioJobError("knowledge_erased", "This source was erased.", false);
        const controller = new AbortController();
        const running = active.get(record) ?? new Set<AbortController>();
        running.add(controller);
        active.set(record, running);
        try {
          return await handler(job, { ...context, signal: AbortSignal.any([controller.signal, context.signal]) });
        } finally {
          running.delete(controller);
          if (!running.size) active.delete(record);
        }
      };
    },
    acknowledgements: () => [...acks.values()].slice(0, 8),
    async reconcile(batch: ErasureCacheHeartbeat, sent: ErasureCacheWork[] = []) {
      if (batch.deviceId !== deviceId) return;
      for (const work of sent) acks.delete(work.challenge);
      if (processing) return;
      processing = true;
      try {
        for (const work of batch.work) {
          const key = identity(batch.locationId, work.recordId);
          fenced.add(key);
          const running = active.get(key);
          if (running?.size) {
            for (const controller of running) controller.abort();
            continue;
          }
          if (acks.size < 8 && await clear(batch.locationId, work.recordId)) acks.set(work.challenge, work);
        }
      } finally {
        processing = false;
      }
    },
  };
}
