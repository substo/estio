import { z } from "zod";
import { id } from "./contract";

export const watchProtocol = "watch-receipt-v1";
export const watchLimit = 10;
const request = z.object({
  id, url: z.string().url().max(400), revision: z.number().int().positive(),
  receipt: z.string().regex(/^watch-v1-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
}).strict();
function unique(items: z.infer<typeof request>[]) {
  return new Set(items.map(item => item.id)).size === items.length
    && new Set(items.map(item => item.receipt)).size === items.length;
}
export const watchRequests = z.array(request).max(watchLimit).refine(unique);
// Observations become public workspace data and can enter a daily review prompt.
const observation = (max: number) => z.string().max(max).refine(value =>
  !!value.trim() && !value.includes("\0") && !/watch-v1-[0-9a-f-]{36}/i.test(value));
export const watchObservation = z.object({
  latest: observation(200).optional(), summary: observation(600),
}).strict();
export const watchResults = z.array(request.extend(watchObservation.shape)).min(1).max(watchLimit).refine(unique);
