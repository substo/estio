import { constants } from "node:fs";
import { open, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { privateDirectory, writePrivateJson } from "./config";

const completion = z.object({
  jobId: z.string().uuid(),
  workerId: z.string().min(1).max(100),
  leaseToken: z.string().uuid(),
  result: z.record(z.unknown()),
  routeActual: z.unknown().optional(),
});
export type KnowledgeCompletion = z.infer<typeof completion>;

const filename = (body: KnowledgeCompletion) => `${body.leaseToken}.json`;
const receiptName = /^[a-f0-9-]{36}\.json$/i;

/** Keep only the pending completion, without source bytes or the device credential. */
export function createKnowledgeCompletionStore(dir: string) {
  const sending = new Set<string>();
  return {
    async save(input: unknown) {
      const body = completion.parse(input);
      const name = filename(body);
      sending.add(name);
      try { await writePrivateJson(dir, name, body); }
      catch (error) { sending.delete(name); throw error; }
      return body;
    },
    release(body: KnowledgeCompletion) { sending.delete(filename(body)); },
    async remove(body: KnowledgeCompletion) {
      await rm(join(dir, filename(body)), { force: true });
    },
    async pending() {
      await privateDirectory(dir);
      const receipts: KnowledgeCompletion[] = [];
      for (const name of await readdir(dir)) {
        if (!receiptName.test(name) || sending.has(name)) continue;
        const file = await open(join(dir, name), constants.O_RDONLY | constants.O_NOFOLLOW);
        try {
          const stat = await file.stat();
          if (!stat.isFile() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0 || stat.size > 32768) {
            throw new Error("unsafe_knowledge_receipt");
          }
          const body = completion.parse(JSON.parse(await file.readFile("utf8")));
          if (filename(body) !== name) throw new Error("invalid_knowledge_receipt");
          receipts.push(body);
        } finally { await file.close(); }
      }
      return receipts;
    },
  };
}
