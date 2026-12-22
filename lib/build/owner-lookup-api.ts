import { z } from "zod";
import { featureId, primaryArea, processId, productName } from "./contract";

// Check this discriminator before interpreting a response as a full workspace.
const product = z.object({
  revision: z.number().int().positive().max(2147483647), name: productName,
  app: z.enum(["estio", "substo", "both"]), primaryArea,
}).strict();
export const lookupProduct = z.discriminatedUnion("kind", [
  product.extend({ kind: z.literal("feature"), id: featureId }),
  product.extend({ kind: z.literal("process"), id: processId }),
]);
export const ownerLookup = z.object({
  mode: z.literal("lookup-only"), savedComments: z.literal(true).optional(),
  commentPins: z.literal(true).optional(),
  commentFiling: z.literal(true).optional(),
  commentRouting: z.literal(true).optional(),
  conditionalRouting: z.literal(true).optional(),
  publicationComparison: z.literal(true).optional(),
  products: z.array(lookupProduct),
}).strict().refine(value => !value.commentPins || !!(value.savedComments && value.commentFiling))
  .refine(value => !value.conditionalRouting ||
  !!(value.savedComments && value.commentFiling && value.commentRouting));
export type OwnerLookup = z.infer<typeof ownerLookup>;
