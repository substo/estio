import { z } from "zod";
import { featureId, productName } from "../contract";
import { pageFeatureLimit } from "../product-identity-api";
import { ownerMemoryProse } from "../product-memory-api";

const fingerprint = z.string().regex(/^[a-f0-9]{64}$/);
export const libraryLinkRequest = z.discriminatedUnion("action", [
  z.object({ action: z.literal("review-library-links"), manage: z.literal(true).optional() }).strict(),
  z.object({ action: z.literal("confirm-library-link"), fingerprint, id: featureId, manage: z.literal(true).optional() }).strict(),
  z.object({ action: z.literal("remove-library-link"), fingerprint, id: featureId, manage: z.literal(true) }).strict(),
]);

export const libraryLinks = z.object({
  fingerprint,
  pageRevision: z.number().int().positive(),
  head: z.string().regex(/^[a-f0-9]{40}$/),
  features: z.array(z.object({
    id: featureId, revision: z.number().int().positive(), name: productName,
    purpose: ownerMemoryProse, linked: z.boolean(), renew: z.boolean(),
    removable: z.literal(true).optional(),
    removed: z.object({ count:z.number().int().positive(), at:z.string().datetime() }).strict().optional(),
  }).strict().refine(f => !(f.linked && f.renew) && (!f.removable || f.linked || f.renew))).min(1).max(pageFeatureLimit),
}).strict().refine(value => new Set(value.features.map(f => f.id)).size === value.features.length);
export type LibraryLinks = z.infer<typeof libraryLinks>;
export type LibraryLinkRequest = z.infer<typeof libraryLinkRequest>;
