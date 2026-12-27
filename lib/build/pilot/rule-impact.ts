import "server-only";
import type {Prisma} from "@prisma/client";
import {projectAgentBriefing} from "../agent-briefing";
import {openWork} from "../briefing-work";
import {canAppendRule} from "../briefing-search";
import type {ProductMemoryScope} from "../product-memory";
import type {verifyOwnerJournal} from "../product-memory-store";
import {briefingSection,maxEvents} from "../subject-briefing";
import {recordFor,type RuleDraft,type BriefingImpact} from "./rule-api";

type Journal=ReturnType<typeof verifyOwnerJournal> & {where:Omit<ProductMemoryScope,"subjects">};

// Reuse the production citation order, disclosure checks and byte limits.
// The unapproved text stays in memory. Return no other rule or work content.
export async function ruleImpact(tx:Prisma.TransactionClient,draft:RuleDraft,
  local:Journal,common?:Journal):Promise<BriefingImpact> {
  const {kind,text,reason,target}=draft;
  const {app,subjectId:id,nodeRevision:revision}=target;
  if (app==="both") throw Error("A direct rule needs an edition");
  const shared=!!common?.current.length;
  if (local.events.length+3>maxEvents || (common?.events.length ?? 0)>maxEvents ||
      !await canAppendRule(tx,local.where.projectId,app))
    return {entry:"history-limit",otherOmissions:0,shared};
  const subject={id,revision,app,kind:target.kind,name:draft.name,scope:common ? "both" as const : app};
  const citation={...local.where,recordId:recordFor(draft),revision:(draft.replaces?.revision ?? 0)+2};
  const unit={kind,text,reason,citation,
    feedback:{text,citation:{...local.where,recordId:"direct-original-"+draft.requestId,revision:1}}};
  const scopes=[briefingSection(local.where,local,unit)];
  if (common) scopes.push(briefingSection(common.where,common));
  const preview=projectAgentBriefing({
    ...(shared ? {status:"review" as const,reason:"shared-overlap" as const} :
      scopes[0].omitted ? {status:"review" as const,reason:"omissions" as const} : {status:"found" as const}),
    subject,scopes,openWork:await openWork(tx,local.where.projectId,subject),release:{status:"unknown"},
  },true);
  const included="scopes" in preview ? preview.scopes.flatMap(s=>s.accepted) : [];
  const visible=included.some(r=>r.citation.app===app && r.citation.recordId===citation.recordId &&
    r.citation.revision===citation.revision);
  const total=scopes.reduce((n,s)=>n+s.accepted.length+s.omitted,0);
  return {entry:visible?"included":"withheld",shared,
    otherOmissions:total-included.length-(visible?0:1)};
}
