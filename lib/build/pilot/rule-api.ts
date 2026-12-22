import { z } from "zod";
import { productName } from "../contract";
import { ownerMemoryProse, ownerMemoryTarget } from "../product-memory-api";

const requestId=z.string().uuid().regex(/^[0-9a-f-]+$/);
const version=z.string().regex(/^[a-f0-9]{64}$/);
export const directRecord=z.string().regex(/^direct-rule-[0-9a-f-]{36}$/);
const replace=z.object({
  recordId:directRecord, revision:z.number().int().positive().max(2147483645),
  text:ownerMemoryProse, reason:ownerMemoryProse,
}).strict();
export const ruleDraft=z.object({
  requestId, target:ownerMemoryTarget.refine(t=>t.app!=="both"), name:productName,
  kind:z.enum(["decision","goal"]), text:ownerMemoryProse, reason:ownerMemoryProse,
  replaces:replace.nullable(),
}).strict();
export const ruleRequest=z.discriminatedUnion("action",[
  z.object({action:z.literal("review-rule"),draft:ruleDraft}).strict(),
  z.object({action:z.literal("approve-rule"),draft:ruleDraft,version}).strict(),
  z.object({action:z.literal("check-rule"),draft:ruleDraft,version}).strict(),
]);
const briefingImpact=z.object({
  entry:z.enum(["included","withheld","history-limit"]), shared:z.boolean(),
  otherOmissions:z.number().int().min(0).max(512),
}).strict();
export type BriefingImpact=z.infer<typeof briefingImpact>;
export const ruleResult=z.discriminatedUnion("status",[
  z.object({status:z.literal("review"),draft:ruleDraft,version,impact:briefingImpact}).strict(),
  z.object({status:z.literal("recorded"),draft:ruleDraft,version,at:z.string().datetime(),
    recordId:directRecord,revision:z.number().int().positive(),current:z.boolean()}).strict(),
]);
export type RuleRequest=z.infer<typeof ruleRequest>;
export type RuleDraft=z.infer<typeof ruleDraft>;
export type RuleResult=z.infer<typeof ruleResult>;
export function recordFor(draft:RuleDraft) {
  return draft.replaces?.recordId ?? "direct-rule-"+draft.requestId;
}
export function readRuleResult(input:RuleRequest, value:unknown) {
  const result=ruleResult.parse(value);
  if (JSON.stringify(result.draft)!==JSON.stringify(ruleDraft.parse(input.draft)) ||
    (input.action==="review-rule" ? result.status!=="review" :
      result.status!=="recorded" || result.version!==input.version || result.recordId!==recordFor(input.draft) ||
      result.revision!==(input.draft.replaces?.revision ?? 0)+2)) throw new Error("Unconfirmed product rule");
  return result;
}
