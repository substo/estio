import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import type { QuestionReceipts } from "./question-receipts";
import { startProjectQuestion, type Rpc, type SelectedRule } from "./first-question";
import type { Session } from "./console";
import { brief } from "./onboard";
import { ownerWork } from "./work";
import { projectQuestionContext, type QuestionContext } from "./question-context";

// Supplied by a trusted launcher. No command, path, provider or grant can
// come from the browser. The channel owns one exclusive Codex app server.
export type QuestionChannel = {
  user:string; project:string; device:string; root:string;
  provider:string; model:string;
  generation:string; receipts:QuestionReceipts;
  rpc:Rpc;
  notifications:(signal:AbortSignal)=>AsyncIterable<unknown>;
  revoked:AbortSignal;
};
export type QuestionHistory=Pick<QuestionChannel,"user"|"project"|"receipts">;
type Scope = {
  project:string; repository:string; revision:string; generation:string;
  membership:string; rule:SelectedRule; days:number; context?:QuestionContext;
};
const running = new WeakSet<QuestionChannel>();
const label = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/);
export type Answer = {status:"answered"; text:string} | {status:"withheld"|"uncertain"};

// Ignore intermediate commentary. Only one completed assistant message from
// the acknowledged turn may become the answer. Never render RPC errors.
export async function finalAnswer(stream:AsyncIterable<unknown>, threadId:string, turnId:string) {
  let answer:string|undefined;
  for await (const row of stream) {
    const message=z.object({method:z.string(),params:z.object({threadId:z.string()}).passthrough()}).safeParse(row);
    if (!message.success || message.data.params.threadId!==threadId) continue;
    const {method,params}=message.data;
    if(method==="item/completed" && params.turnId===turnId) {
      const item=z.object({type:z.string()}).passthrough().parse(params.item);
      if(item.type!=="agentMessage" || item.phase==="commentary") continue;
      if(answer!==undefined || (item.phase!=null && item.phase!=="final_answer")) throw Error();
      answer=z.string().min(1).max(32000).refine(value=>!!value.trim()).parse(item.text);
    }
    if(method==="turn/completed") {
      const turn=z.object({id:z.string(),status:z.string(),error:z.unknown().optional()}).parse(params.turn);
      if(turn.id!==turnId) continue;
      if(turn.status!=="completed" || turn.error!=null || !answer) throw Error();
      return answer;
    }
  }
  throw Error();
}

export async function offerQuestion(db:PrismaClient, channel:QuestionChannel, session:Session, scope:Scope,
  authorize:()=>Promise<Session>) {
  const {root,project,user,model,provider,device}=channel;
  const {repository,revision,rule}=scope;
  const source=session.sources.find(s=>s.repository===repository && s.revision===revision);
  if(!source || source.checkout!==root || user!==session.user || project!==scope.project ||
     !label.safeParse(provider).success || !label.safeParse(model).success) return;
  const expires=Date.now()+300000;
  const token=randomUUID();
  async function current(receipt:string|null,context?:QuestionContext,contextEvent:string|null=null) {
    if(channel.revoked.aborted || channel.model!==model || channel.provider!==provider || channel.root!==root ||
       channel.project!==project || channel.device!==device || channel.user!==user) return false;
    if(context && receipt && !contextEvent) return false;
    // Work has its own owner check. Recheck the device, membership and rule
    // afterwards, including when a revoked reader saw an empty collection.
    const work=context ? await ownerWork(db,project,user,scope.membership,scope.generation,rule.feature) : null;
    const [row]=await db.$queryRaw<{brief:unknown;name:string;purpose:string;version:number}[]>`
      SELECT p.brief,f.name,f.purpose,f.version FROM build_connection.profile p
      JOIN "BuildProjectMember" m ON m."projectId"=p.project
      JOIN build_connection.device d ON d.project=p.project AND d.sponsor=m."userId" AND d.membership=m."reviewVersion"
      JOIN LATERAL (SELECT version,name,purpose FROM build_connection.feature WHERE project=p.project AND id=${rule.feature}::uuid
        ORDER BY version DESC LIMIT 1) f ON true
      JOIN LATERAL (SELECT * FROM build_connection.decision WHERE project=p.project AND feature=${rule.feature}::uuid
        ORDER BY number DESC LIMIT 1) r ON true
      WHERE p.project=${project} AND p.repository=${repository} AND p.revision=${revision} AND NOT p.paused
        AND p.generation=${scope.generation}::uuid AND m."userId"=${user} AND m."revokedAt" IS NULL
        AND m.role='OWNER' AND m."reviewVersion"=${scope.membership}::uuid
        AND d.id=${device}::uuid AND d.revoked IS NULL AND d.harness='external'
        AND 'read-guidance'=ANY(d.capabilities) AND d.capabilities <@ ARRAY['read-guidance','read-context']::text[]
        AND (${!context} OR 'read-context'=ANY(d.capabilities))
        AND (${contextEvent}::uuid IS NULL OR EXISTS (SELECT FROM build_connection.entry e WHERE e.project=p.project
          AND e.device=d.id AND e.event=${contextEvent}::uuid AND e.operation='read-context' AND e.payload IS NOT NULL))
        AND f.version=${rule.version} AND r.feature_version=f.version AND r.number=${rule.number}
        AND r.rule=${rule.rule} AND r.reason=${rule.reason} AND r.source=${rule.source}
        AND (${receipt}::uuid IS NULL OR EXISTS (SELECT FROM build_connection.entry e WHERE e.project=p.project
          AND e.device=d.id AND e.event=${receipt}::uuid AND e.operation='read-guidance' AND e.payload IS NOT NULL))`;
    if(!row) return false;
    if(context && work) {
      const latest=projectQuestionContext(brief.parse(row.brief),row,rule.number,revision,work);
      if(!isDeepStrictEqual(latest,context)) return false;
    }
    return !channel.revoked.aborted && isDeepStrictEqual(session,await authorize());
  }
  if(!await current(null)) return;
  const summary={token,model,provider,context:scope.context};
  async function ask(question:string, revoked:AbortSignal,includeContext=false):Promise<Answer> {
    const context=includeContext?scope.context:undefined;
    if(includeContext && !context) throw Error("Context is unavailable");
    if(running.has(channel) || revoked.aborted || Date.now()>=expires) return {status:"withheld"};
    running.add(channel);
    const timeout=AbortSignal.timeout(120000);
    const signal=AbortSignal.any([revoked,channel.revoked,timeout]);
    let event:string|undefined,contextEvent:string|undefined;
    try {
      if(!await current(null,context)) return {status:"withheld"};
      const input={checkout:{project,repository,revision,harness:"external" as const},
        feature:rule.feature,version:rule.version,question,model,provider,...(context?{context}:{})};
      const permission={input,root,approval:token,reservation:randomUUID(),generation:channel.generation,expires};
      const receipt=channel.receipts.prepare({
        user,project,membership:scope.membership,days:scope.days,device,repository,revision,
        policy:scope.generation,rule,question,model,provider,context,
      });
      const run=await startProjectQuestion({
        root,rpc:channel.rpc,ledger:receipt.ledger,revoked:signal,current:()=>permission,
        verify:async (selected,receipt,contextRead)=>{
          if(!isDeepStrictEqual(selected,rule) || !await current(receipt,context,contextRead)) return false;
          event=receipt;
          contextEvent=contextRead;
          return true;
        },
      },input);
      if(run.status!=="started") return {status:run.status};
      let text:string;
      try {
        receipt.advance("accepted");
        text=await finalAnswer(channel.notifications(signal),run.threadId,run.turnId);
        receipt.advance("completed");
      } catch {return {status:"uncertain"};}
      if(signal.aborted || !event || !await current(event,context,contextEvent)) throw Error("Project access changed");
      return {status:"answered",text};
    } finally { running.delete(channel); }
  }
  return {summary,ask,stillCurrent:(include=false)=>current(null,include?scope.context:undefined)};
}
