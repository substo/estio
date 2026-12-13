import { z } from "zod";

export const erasureCacheWork = z.object({
  requestId: z.string().uuid(),
  recordId: z.string().uuid(),
  challenge: z.string().uuid(),
  store: z.literal("video_cache"),
}).strict();
export const erasureCacheWorkBatch = z.array(erasureCacheWork).max(8);
export const erasureCacheHeartbeat = z.object({
  locationId: z.string().min(1).max(255),
  deviceId: z.string().uuid(),
  work: erasureCacheWorkBatch,
});
export type ErasureCacheWork = z.infer<typeof erasureCacheWork>;
export type ErasureCacheHeartbeat = z.infer<typeof erasureCacheHeartbeat>;
