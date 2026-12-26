import { z } from "zod";
import { projectId, repository, revision } from "./onboard";

const uuid = z.string().uuid();
const harness = z.enum(["t3","external"]);
// The trusted caller supplies the approved project and the actual checkout.
// Neither the question nor the selected conversation travels to the service.
export const checkoutBinding = z.object({project:projectId,repository,revision,harness}).strict();
const capabilities = z.array(z.enum(["read-context","read-guidance","register-work","receive-event","report-evidence"]))
  .min(1).max(5).refine(list => new Set(list).size === list.length);
const text = z.string().trim().min(1).max(500).regex(/^[^\x00-\x1f]+$/);
export const ruleFields=z.object({rule:text.nullable(),reason:text,source:text}).strict();
export const guidance=z.object({
  feature:uuid,version:z.number().int().positive(),number:z.number().int().nonnegative(),
  status:z.enum(["current","withdrawn","needs-review","missing"]),decision:ruleFields.extend({rule:text}).nullable()
}).strict().refine(value=>(value.status==="current")===(value.decision!==null) && (value.status==="missing")===(value.number===0));
export const body = z.discriminatedUnion("operation",[
  z.object({operation:z.literal("negotiate"), capabilities}).strict(),
  z.object({operation:z.literal("read-context")}).strict(),
  z.object({operation:z.literal("read-guidance"),feature:uuid,version:z.number().int().positive(),
    checkout:checkoutBinding.optional()}).strict(),
  z.object({operation:z.literal("register-work"), thread:text, outcome:text,
    basis:z.object({feature:uuid,version:z.number().int().positive(),number:z.number().int().positive(),receipt:uuid}).strict().optional()
  }).strict(),
  z.object({operation:z.literal("receive-event"), work:uuid, feedback:text}).strict(),
  z.object({operation:z.literal("report-evidence"), work:uuid, commit:revision, check:text, passed:z.boolean()}).strict(),
]);
const signed = z.object({
  version:z.literal(1), project:projectId, repository, device:uuid, harness, event:uuid,
  generation:uuid, negotiation:uuid.nullable(), issued:z.number().int().safe(), body,
}).strict();
export const envelope = z.object({ message:signed, signature:z.string().regex(/^[a-zA-Z0-9_-]{86}$/) }).strict();
export function signingBytes(value:unknown) {
  return Buffer.from("dearbuild/connector/v1\n" + JSON.stringify(signed.parse(value)));
}
export const pair = z.object({harness, capabilities, publicKey:z.string().max(120)}).strict();

// A public descriptor for an operator-provisioned, read-only local device.
export const readerRegistration=z.object({
  repository,account:z.string().min(1).max(500),
  publicKey:z.string().regex(/^MCowBQYDK2VwAyEA[A-Za-z0-9+/]{43}=$/),
}).strict();
