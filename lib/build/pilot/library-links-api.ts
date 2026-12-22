import { z } from "zod";
import { featureId, productName } from "../contract";
import { pageFeatureLimit } from "../product-identity-api";
import { ownerMemoryProse } from "../product-memory-api";

const fingerprint = z.string().regex(/^[a-f0-9]{64}$/);
export const libraryLinkRequest = z.discriminatedUnion("action", [
  z.object({ action: z.literal("review-library-links") }).strict(),
  z.object({ action: z.literal("confirm-library-link"), fingerprint, id: featureId }).strict(),
]);

export const libraryLinks = z.object({
  fingerprint,
  pageRevision: z.number().int().positive(),
  head: z.string().regex(/^[a-f0-9]{40}$/),
  features: z.array(z.object({
    id: featureId, revision: z.number().int().positive(), name: productName,
    purpose: ownerMemoryProse, linked: z.boolean(), renew: z.boolean(),
  }).strict()).min(1).max(pageFeatureLimit),
}).strict().refine(value => new Set(value.features.map(f => f.id)).size === value.features.length);
export type LibraryLinks = z.infer<typeof libraryLinks>;
export type LibraryLinkRequest = z.infer<typeof libraryLinkRequest>;
