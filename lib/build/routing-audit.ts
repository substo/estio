import "server-only";
import type { BuildRoutingAudit } from "@prisma/client";
import db from "../db";
import { ownerRoutingAuditEnabled } from "./owner-filing-access";
import { readOwnerRequest } from "./owner-request";
import { BuildForbidden } from "./project-access";
import { pinLibraryOwner } from "./review-note-history";
import { recentRoutingPreview } from "./routing-audit-observation";
import { auditStatus } from "./routing-owner-status";
import { auditBasis, auditCommand, auditLimit, auditResponseFor, auditRow, sameReport, type AuditCommand } from "./routing-audit-api";

function project({ projectId: _project, eventId: _event, changeId: _change, recordedAt, previewedAt, ...rest }:BuildRoutingAudit) {
  return auditRow.parse({...rest,previewedAt:previewedAt?.toISOString() ?? null,recordedAt:recordedAt.toISOString()});
}

const checkGate = async () => {
  if (!ownerRoutingAuditEnabled()) throw new BuildForbidden();
};

export async function routingAudit(request:Request) {
  if (!ownerRoutingAuditEnabled() || request.headers.get("x-dearbuild-routing")!=="audit-v1")
    return {status:404} as const;
  const owner=await pinLibraryOwner(request,db);
  let input:AuditCommand;
  try { input=await readOwnerRequest(request,auditCommand); }
  catch {
    await owner.run(null,false,async()=>null,checkGate);
    return {status:400} as const;
  }
  const {eventId}=input;
  const response=await owner.run(eventId,input.action==="record-routing-feedback",async(tx,note,authorId,projectId)=>{
    const table=tx.buildRoutingAudit;
    const where={projectId,eventId};
    let receipt:ReturnType<typeof project>|undefined;
    if (input.action==="record-routing-feedback") {
      // pinLibraryOwner serializes project writes. Replays return the original
      // receipt alongside the *latest* history, even after a filing correction.
      const {action:_action,changeId,expectedRevision,eventId:_,...reported}=input;
      const prior=await table.findUnique({where:{projectId_changeId:{projectId,changeId}}});
      if (prior) {
        if (prior.eventId!==eventId || !sameReport(project(prior),input)) return {status:409} as const;
        receipt=project(prior);
      } else {
        const head=await table.findFirst({where,orderBy:{revision:"desc"}});
        if ((head?.revision ?? 0)!==expectedRevision ||
            (input.assessment==="withdrawn" && (!head || head.assessment==="withdrawn")))
          return {status:409} as const;
        const scope={...where,authorId,editionKey:note.edition};
        const checked=auditBasis(await auditStatus(tx,scope,note));
        if (!checked || Object.entries(checked).some(([k,v])=>input[k as keyof typeof checked]!==v))
          return {status:409} as const;
        const [quota]=await tx.$queryRaw<{available:boolean}[]>`
          SELECT count(*) < 100 AS available FROM public."BuildRoutingAudit"
          WHERE "projectId"=${projectId} AND "recordedAt">=statement_timestamp()-interval '24 hours'`;
        if (!quota?.available) return {status:429} as const;
        const observed=recentRoutingPreview(owner.entry,input);
        receipt=project(await table.create({data:{...where,...reported,...observed,changeId,revision:expectedRevision+1}}));
      }
    }
    const rows=await table.findMany({where,orderBy:{revision:"desc"},take:auditLimit});
    return {result:auditResponseFor(input).parse({eventId,history:rows.map(project),receipt})};
  },checkGate);
  if (!response) throw new BuildForbidden();
  return response;
}
