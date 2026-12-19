import { z } from "zod";
import { TRENDS_PLATFORMS } from "../../contract";
import { browserInput, interactiveViewportKind, INTERACTIVE_MAX_FRAME } from "./interactive-protocol";

export const MAX_IPC_LINE = Math.ceil(INTERACTIVE_MAX_FRAME / 3) * 4 + 128;
export const workerInit = z.object({
  platform: z.enum(TRENDS_PLATFORMS),
  suffixes: z.array(z.string().max(253)).min(1).max(20),
  requests: z.number().int().min(1).max(100_000),
  viewport: interactiveViewportKind,
}).strict();
export type WorkerInit = z.infer<typeof workerInit>;

export const workerCommand = z.discriminatedUnion("action", [
  z.object({ action: z.literal("frame") }).strict(),
  z.object({ action: z.literal("url") }).strict(),
  z.object({ action: z.literal("input"), input: browserInput }).strict(),
]);

/** Private stdio. Reject an oversized, malformed or partial message instead of accumulating it. */
export async function* readIpc(stream: AsyncIterable<Buffer>, limit: number): AsyncGenerator<unknown> {
  let pending = Buffer.alloc(0);
  for await (const chunk of stream) {
    let start = 0;
    while (start < chunk.length) {
      const newline = chunk.indexOf(10, start);
      const end = newline < 0 ? chunk.length : newline;
      if (pending.length + end - start > limit) throw new Error("IPC message limit");
      pending = Buffer.concat([pending, chunk.subarray(start, end)]);
      if (newline < 0) break;
      yield JSON.parse(pending.toString("utf8"));
      pending = Buffer.alloc(0);
      start = end + 1;
    }
  }
  if (pending.length) throw new Error("IPC message incomplete");
}
