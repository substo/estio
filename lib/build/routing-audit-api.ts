import { z } from "zod";
import { routingStatusRequest, type RoutingStatus } from "./routing-owner-status-api";

// These are observations by the owner. Never accept a purpose, permission,
// thread reference, token, or any of the original comment text here.
const reportedAdvice = z.enum([
  "removed", "review-filing", "idea", "disposition", "delivery", "incomplete", "stale", "conflicting",
  "destination", "offline", "planning", "blocked", "outcome", "conversation", "suggest", "wait", "plan",
  "history-unknown", "purpose-unknown", "stale-choice", "deferred",
]);
const assessment = z.enum(["right", "wrong", "missed", "duplicate", "blocked", "withdrawn"]);
export const assessments: Record<z.infer<typeof assessment>,string> = {
  right:"Right match", wrong:"Wrong discussion", missed:"Missed a match",
  duplicate:"Possible duplicate", blocked:"Work blocked", withdrawn:"Feedback withdrawn",
};
const version = z.number().int().positive().max(2147483647);
const count = version.or(z.literal(0));
const basis = z.object({
  classificationRevision:version, comparison:z.enum(["matched","stale","unknown","removed"]),
  sequence:count, attemptFiling:count,
  delivery:z.enum(["confirmed","verified-rejection","possible-send","held","no-evidence"]),
}).strict();
const consistent = (b:z.infer<typeof basis>) => b.delivery==="held" || b.delivery==="no-evidence"
  ? b.sequence===0 && b.attemptFiling===0
  : b.sequence>0 && b.attemptFiling>0 && b.attemptFiling<=b.classificationRevision;

export function auditBasis({current,delivery}:Pick<RoutingStatus,"current"|"delivery">) {
  if (!current || (delivery.state==="unknown" && delivery.reason==="inconsistent")) return;
  return basis.parse({
    classificationRevision:current.revision, comparison:current.target?.comparison ?? "removed",
    ...(delivery.state==="unknown" ? {delivery:delivery.reason,sequence:0,attemptFiling:0} :
      {delivery:delivery.state,sequence:delivery.sequence,attemptFiling:delivery.classificationRevision}),
  });
}

const eventId = routingStatusRequest.shape.eventId;
const report = basis.extend({ reportedAdvice, assessment });
const read = z.object({action:z.literal("read-routing-feedback"),eventId}).strict();
const write = report.extend({
  action:z.literal("record-routing-feedback"),eventId,expectedRevision:count,
  changeId:z.string().uuid().regex(/^[a-f0-9-]+$/),
});
export const auditCommand = z.discriminatedUnion("action",[read,write])
  .refine(cmd=>cmd.action==="read-routing-feedback" || consistent(cmd));
export type AuditCommand = z.infer<typeof auditCommand>;
export type AuditWrite = z.infer<typeof write>;
export const auditLimit = 20;
const timestamp=z.string().datetime({precision:3});
export const auditRow = report.extend({
  revision:version, recordedAt:timestamp, serverAdvice:reportedAdvice.nullable(), previewedAt:timestamp.nullable(),
}).refine(row=>consistent(row) && (row.serverAdvice===null)===(row.previewedAt===null));
export type AuditRow = z.infer<typeof auditRow>;

export function sameReport(row:AuditRow, cmd:AuditWrite) {
  return row.revision===cmd.expectedRevision+1 &&
    report.keyof().options.every(key=>row[key]===cmd[key]);
}

export function auditResponseFor(input:AuditCommand) {
  return z.object({
    eventId:z.literal(input.eventId), history:z.array(auditRow).max(auditLimit),
    receipt:auditRow.optional(),
  }).strict().refine(({history,receipt})=>{
    const head=history[0]?.revision ?? 0;
    if (history.length!==Math.min(head,auditLimit) ||
        history.some((row,i)=>row.revision!==head-i ||
          (i>0 && (row.classificationRevision>history[i-1].classificationRevision ||
            row.sequence>history[i-1].sequence)))) return false;
    if (input.action==="read-routing-feedback") return !receipt;
    if (!receipt || !sameReport(receipt,input) || receipt.revision>head) return false;
    const visible=history[head-receipt.revision];
    return !visible || (sameReport(visible,input) && visible.recordedAt===receipt.recordedAt &&
      visible.previewedAt===receipt.previewedAt && visible.serverAdvice===receipt.serverAdvice);
  });
}
export type AuditResult = z.infer<ReturnType<typeof auditResponseFor>>;
