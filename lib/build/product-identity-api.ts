import { z } from "zod";
import { featureId, identityAdditions, primaryArea, processId, productName } from "./contract";

// Browser and server use the same normalized approval. JSON escapes can
// represent NUL and lone surrogates even in an otherwise valid UTF-8 body.
const validText = (s: string) => !/[\0\uD800-\uDFFF]/u.test(s);
const change = identityAdditions.extend({
  app: z.enum(["estio", "substo", "both"]), primaryArea, name: productName.refine(validText),
}).strict();
const revision = z.number().int().positive().max(2147483646);
export const ownerIdentityRequest = z.discriminatedUnion("action", [
  change.extend({ action: z.literal("confirm-feature"), id: featureId, revision }),
  change.extend({ action: z.literal("assign-process"), id: processId, revision: z.literal(0),
    purpose: z.string().trim().min(1).max(1000).refine(validText) }),
  change.extend({ action: z.literal("edit-process"), id: processId, revision }),
]).refine(c => c.aliases.every(validText) &&
  c.priorKeys.every(key => key.startsWith(c.action === "confirm-feature" ? "area:" : "process:")));
export type OwnerIdentityRequest = z.input<typeof ownerIdentityRequest>;

export const ownerIdentityReceipt = z.object({
  id: z.union([featureId, processId]), revision: z.number().int().positive().max(2147483647),
}).strict();
export type OwnerIdentityReceipt = z.infer<typeof ownerIdentityReceipt>;
