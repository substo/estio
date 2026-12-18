import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { conversationPositions, type ConversationBatch } from "../knowledge-conversations-policy";
import { StudioJobError } from "../worker/handlers";
import type { StudioJob } from "../worker/queue";
import { privateDirectory, writePrivateJson } from "./config";
import { MAX_RECORD_TURNS } from "./knowledge-conversation-exchanges";

const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const fingerprint = z.string().regex(/^[a-f0-9]{64}$/);
const unavailable = () => new StudioJobError("knowledge_context_limit",
  "The Mac could not save or read its comparison recovery record. The saved position did not advance.", false);
const plan = z.object({
  limit: z.number().int().positive().optional(),
  collection: z.object({
    id: z.string().uuid(), exchanges: z.number().int().positive(), fingerprint, through: fingerprint,
  }).optional(),
  stopped: fingerprint.optional(),
  stoppedStrategy: z.number().int().positive().optional(),
});
// Strategy 5 batches independent reads and budgets cumulative model rounds.
// Preserve the saved one-exchange boundary and never downgrade a newer stop.
const comparisonStrategy = 5;

const positionHash = (positions: ConversationBatch["positions"]) => hash(Object.entries(positions).sort(([a], [b]) => a.localeCompare(b)));

export type ConversationRecovery = ReturnType<typeof createConversationRecovery>;

/** Only sizes and hashes survive a restart. The server still owns the source position. */
export function createConversationRecovery(directory: string, deviceId: string) {
  function name(job: StudioJob) {
    const watch = z.string().uuid().safeParse(job.payload.watchId);
    return watch.success ? `${hash([deviceId, job.location_id, watch.data])}.json` : undefined;
  }

  async function load(file: string) {
    await privateDirectory(directory);
    const handle = await open(join(directory, file), constants.O_RDONLY | constants.O_NOFOLLOW).catch(error => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    });
    if (!handle) return {};
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) || stat.size > 4096) return {};
      return plan.safeParse(JSON.parse(await handle.readFile("utf8"))).data ?? {};
    } finally { await handle.close(); }
  }

  return {
    async collection(job: StudioJob) {
      const file = name(job);
      if (!file || job.payload.conversationLearning || job.payload.quickTest) return;
      const state = await load(file).catch(() => { throw unavailable(); });
      const positions = conversationPositions.parse(job.payload.positions ?? {});
      // Only a new collection carrying the server's advanced position can widen
      // the window. A staged comparison or a lost acknowledgement cannot.
      const advanced = state.collection?.through === positionHash(positions);
      const limit = state.limit && advanced ? Math.min(MAX_RECORD_TURNS, state.limit * 2) : state.limit;
      return {
        limit,
        async record(batch: ConversationBatch, exchanges: number) {
          if (!exchanges && !state.collection && !state.limit) return;
          const digest = hash(batch.turns);
          if (exchanges === 1 && state.stopped === digest && (state.stoppedStrategy ?? 0) >= comparisonStrategy) {
            throw new StudioJobError("knowledge_context_limit",
              "The same whole exchange exceeded the comparison allowance. The saved position did not advance.", false);
          }
          const updated = { ...positions };
          for (const [id, position] of Object.entries(batch.positions)) {
            delete updated[id];
            updated[id] = position;
          }
          const through = positionHash(Object.fromEntries(Object.entries(updated).slice(-2000)));
          await writePrivateJson(directory, file, exchanges
            ? { limit, collection: { id: job.id, exchanges, fingerprint: digest, through } }
            : {}).catch(() => { throw unavailable(); });
        },
      };
    },
    async reduce(job: StudioJob) {
      const file = name(job);
      if (!file) return;
      const state = await load(file).catch(() => { throw unavailable(); });
      if (!state.collection || state.collection.id !== job.payload.collectionId) return;
      const { exchanges, fingerprint } = state.collection;
      await writePrivateJson(directory, file, {
        limit: Math.max(1, Math.floor(exchanges / 2)),
        // A new comparison strategy gets one attempt at a previously stopped
        // exchange. It keeps the narrowed limit and the server's saved position.
        ...(exchanges === 1 ? { stopped: fingerprint, stoppedStrategy: comparisonStrategy } : {}),
      }).catch(() => { throw unavailable(); });
    },
  };
}
