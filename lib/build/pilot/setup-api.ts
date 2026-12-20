import { z } from "zod";
import { featureId, id, primaryArea, productName } from "../contract";
import { ownerMemoryProse } from "../product-memory-api";

const digest = z.string().regex(/^[0-9a-f]{64}$/);
const app = z.enum(["both", "estio", "substo"]);
const link = z.string().min(1).max(400);
export const setupFeature = z.object({
  id: featureId, name: productName, area: primaryArea, app,
  aliases: z.array(productName).max(12), purpose: ownerMemoryProse, observed: ownerMemoryProse,
  source: link, docs: link,
}).strict();
export const setupDecision = z.object({
  id, subjectId: featureId, app, text: ownerMemoryProse, reason: ownerMemoryProse, reference: link,
}).strict();
export const setupRequest = z.discriminatedUnion("action", [
  z.object({ action: z.literal("preview") }).strict(),
  z.object({ action: z.literal("confirm-features"), digest }).strict(),
  z.object({ action: z.literal("approve-decision"), digest, decisionId: id,
    text: ownerMemoryProse, reason: ownerMemoryProse }).strict(),
]);
export const setupPreview = z.object({
  status: z.enum(["ready", "confirmed", "conflict"]),
  digest, release: z.string().regex(/^[0-9a-f]{40}$/),
  features: z.array(setupFeature), decisions: z.array(setupDecision), approved: z.array(id),
}).strict();
export type SetupPreview = z.infer<typeof setupPreview>;
export type SetupRequest = z.infer<typeof setupRequest>;
