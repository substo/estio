import { z } from "zod";
import { featureId, identityAdditions, primaryArea, processId, productName } from "./contract";

// Browser and server use the same normalized approval. JSON escapes can
// represent NUL and lone surrogates even in an otherwise valid UTF-8 body.
const validText = (s: string) => !/[\0\uD800-\uDFFF]/u.test(s);
const subject = {
  app: z.enum(["estio", "substo", "both"]), primaryArea, name: productName.refine(validText),
};
const purpose = z.string().trim().min(1).max(1000).refine(validText);
const change = identityAdditions.extend(subject).strict();
const revision = z.number().int().positive().max(2147483646);
export const ownerIdentityRequest = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("create-feature-from-page"), ...subject, purpose,
    id: z.string().regex(/^feature-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
    pageId: z.string().regex(/^file-[0-9a-f]{24}$/), pageRevision: z.number().int().positive().max(2147483647),
  }).strict(),
  change.extend({ action: z.literal("confirm-feature"), id: featureId, revision }),
  change.extend({ action: z.literal("assign-process"), id: processId, revision: z.literal(0), purpose }),
  change.extend({ action: z.literal("edit-process"), id: processId, revision }),
]).refine(c => c.action === "create-feature-from-page" || (c.aliases.every(validText) &&
  c.priorKeys.every(key => key.startsWith(c.action === "confirm-feature" ? "area:" : "process:"))));
export type OwnerIdentityRequest = z.input<typeof ownerIdentityRequest>;

export const ownerIdentityReceipt = z.object({
  id: z.union([featureId, processId]), revision: z.number().int().positive().max(2147483647),
}).strict();
export type OwnerIdentityReceipt = z.infer<typeof ownerIdentityReceipt>;
