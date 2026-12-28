import { isDeepStrictEqual } from "node:util";
import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { administer, command, DeviceListChanged, listProjects, readProject } from "./connector";
import { ownerWork, workReceipt } from "./work";
import { offerQuestion, type QuestionChannel, type QuestionHistory } from "./console-question";
import type { QuestionReceipt } from "./question-receipts";
import { projectQuestionContext } from "./question-context";
import { reviewPageMap } from "./page-map";
import type { LocalReader } from "./reader";
import { brief, previewProject, projectId, registerProject, verifyCheckout, type Registration } from "./onboard";

type Source = Omit<Registration,"brief"> & { checkout:string };
export type Session = {
  user:string; version:string;
  sources:readonly Source[];
  // A directory maintained by the host. Clients cannot nominate arbitrary accounts.
  reviewers:readonly {id:string;name:string}[];
};
const select = z.object({action:z.literal("open"),project:projectId,feature:z.string().uuid().optional(),page:z.string().regex(/^[a-f0-9]{64}$/).optional()}).strict();
const request = z.discriminatedUnion("action",[
  select,
  z.object({action:z.literal("check-reader"),project:projectId,generation:z.string().uuid(),
    device:z.string().uuid(),feature:z.string().uuid().optional()}).strict(),
  z.object({action:z.literal("work-receipt"),project:projectId,generation:z.string().uuid(),event:z.string().uuid()}).strict(),
  z.object({action:z.literal("ask"),project:projectId,token:z.string().uuid(),
    includeContext:z.literal(true).optional(),
    question:z.string().min(1).max(8000).refine(q=>!!q.trim() && !/[\0\ud800-\udfff]/u.test(q))}).strict(),
  z.object({action:z.literal("list")}).strict(),
  z.object({action:z.literal("preview"),source:z.string().max(180),brief}).strict(),
  z.object({action:z.literal("confirm"),token:z.string().uuid()}).strict(),
  z.object({action:z.literal("review-pages"),project:projectId,generation:z.string().uuid()}).strict(),
  z.object({action:z.literal("update-pages"),project:projectId,token:z.string().uuid()}).strict(),
  z.object({action:z.literal("manage"),project:projectId,generation:z.string().uuid(),command}).strict(),
]);
export type ProjectCommand=z.infer<typeof request>;

// One console per authenticated host session. Never mount this on the Estio
// operator endpoint. No browser path, repository URL, role or actor is trusted.
export async function projectConsole(db:PrismaClient,authorize:(tx?:Prisma.TransactionClient)=>Promise<Session>,
  channel?:QuestionChannel,history:QuestionHistory|undefined=channel,readers:readonly LocalReader[]=[]) {
  const {user,version}=await authorize();
  function requireValid(value:unknown):asserts value {
    if(!value) throw Error("Project access changed");
  }
  async function current() {
    const next=await authorize();
    requireValid(user && version && next.user===user && next.version===version);
    return next;
  }
  type Preview=ReturnType<typeof previewProject>;
  let proposal:{token:string;draft:Preview;at:number;checkout:string}|undefined;
  type Offer = NonNullable<Awaited<ReturnType<typeof offerQuestion>>>;
  let offer:{project:string;feature:string;value:Offer}|undefined;
  const latestInvitation=()=>offer?.value.summary;
  let visiting=new AbortController();
  let pageOffer:{token:string;expires:number;review:Awaited<ReturnType<typeof reviewPageMap>>["review"]}|undefined;
  async function open(session:Session,project:string,page?:string,feature?:string,visit?:AbortSignal) {
    const map=await readProject(db,user,project,page,feature);
    const [record]=await db.$queryRaw<{brief:unknown;role:string;membership:string;repository:string;generation:string;paused:boolean;daily:number;days:number}[]>`
      SELECT p.brief,m.role::text AS role,m."reviewVersion" AS membership,p.repository,p.generation,p.paused,p.daily_limit AS daily,p.retention_days AS days
      FROM build_connection.profile p JOIN "BuildProjectMember" m ON m."projectId"=p.project
      WHERE p.project=${project} AND m."userId"=${user} AND m."revokedAt" IS NULL AND p.revision=${map.revision}`;
    requireValid(record);
    const base={...map,brief:brief.parse(record.brief)};
    if(record.role!=="OWNER") return {...base,controls:null};
    const devices=await db.$queryRaw<{id:string;harness:string;capabilities:string[];publicKey:string}[]>`
      SELECT id,harness,capabilities,public_key AS "publicKey" FROM build_connection.device WHERE project=${project} AND revoked IS NULL ORDER BY id`;
    const members=await db.$queryRaw<{id:string}[]>`
      SELECT "userId" AS id FROM "BuildProjectMember" WHERE "projectId"=${project} AND role='REVIEWER' AND "revokedAt" IS NULL`;
    const {repository,generation,paused,daily,days}=record;
    const reviewers=session.reviewers.filter(person=>person.id!==user).map(person=>({
      id:person.id,name:person.name,active:members.some(m=>m.id===person.id)
    }));
    // A reviewer who leaves the directory must still be removable.
    for(const member of members) if(!reviewers.some(r=>r.id===member.id))
      reviewers.push({id:member.id,name:"Former reviewer · "+member.id,active:true});
    const work=await ownerWork(db,project,user,record.membership,generation,feature);
    let receipts:QuestionReceipt[]|null=[];
    if(history && history.project===project && history.user===user) {
      try {
        receipts=history.receipts.history({user,project,membership:record.membership,days},map.target?.id);
      } catch {
        // A missing private ledger stops questions, not ordinary project access.
        receipts=null;
      }
    }
    const [active]=await db.$queryRaw<{ok:boolean}[]>`
      SELECT true AS ok FROM build_connection.profile p JOIN "BuildProjectMember" m ON m."projectId"=p.project
      WHERE p.project=${project} AND p.generation=${generation}::uuid AND m."userId"=${user}
        AND m."reviewVersion"=${record.membership}::uuid AND m.role='OWNER' AND m."revokedAt" IS NULL`;
    requireValid(active?.ok);
    const changed=session.sources.some(s=>s.repository===repository && s.revision!==map.revision);
    const last=map.history[0];
    if(channel && receipts && visit && !paused && !changed && map.target && last?.rule && last.version===map.target.version) {
      const rule={feature:map.target.id,version:last.version,number:last.number,
        rule:last.rule,reason:last.reason,source:last.source};
      const value=await offerQuestion(db,channel,session,{
        project,revision:map.revision,repository,generation,membership:record.membership,rule,days,
        context:devices.some(d=>d.id===channel.device && d.capabilities.includes("read-context")) ?
          projectQuestionContext(base.brief,map.target,rule.number,map.revision,work) : undefined,
      },current);
      if(value && !visit.aborted) offer={project,feature:map.target.id,value};
    }
    let local:{publicKey:string;paired?:string;revoked:boolean}|undefined;
    const reader=readers.find(r=>r.account===user && r.repository===repository);
    if(reader && session.sources.some(s=>s.repository===repository && s.revision===map.revision)) {
      const match=devices.find(d=>d.publicKey===reader.publicKey);
      const [registered]=await db.$queryRaw<{id:string;valid:boolean}[]>`
        SELECT id,(sponsor=${user} AND membership=${record.membership}::uuid AND revoked IS NULL) AS valid
        FROM build_connection.device WHERE project=${project} AND public_key=${reader.publicKey}`;
      const paired=match && registered?.valid && registered.id===match.id && match.harness==="external" &&
        isDeepStrictEqual(match.capabilities,reader.grant.capabilities) ? match.id : undefined;
      local={publicKey:reader.publicKey,paired,revoked:!paired && !!registered};
    }
    return {...base,controls:{repository,generation,paused,daily,days,devices,reviewers,work,changed,receipts,local}};
  }
  return async (input:ProjectCommand)=>{
    const value=request.parse(input);
    const selected=offer;
    offer=undefined;
    visiting.abort();
    visiting=new AbortController();
    const visit=visiting.signal;
    const offered=pageOffer;
    pageOffer=undefined;
    const session=await current();
    const confirmSession=async(tx?:Prisma.TransactionClient)=>{
      requireValid(isDeepStrictEqual(await authorize(tx),session));
    };
    if(value.action==="ask") {
      requireValid(selected && selected.project===value.project && selected.value.summary.token===value.token);
      const answer=await selected.value.ask(value.question,visit,value.includeContext);
      requireValid(!visit.aborted);
      // Only a definitely unsent question can receive a new invitation.
      // An uncertain turn keeps the conversation closed against replay.
      const detail=await open(session,value.project,undefined,selected.feature,answer.status==="withheld"?visit:undefined);
      await confirmSession();
      requireValid(detail.controls && await selected.value.stillCurrent(value.includeContext && answer.status==="answered") && !visit.aborted);
      return {kind:"detail",detail,answer,question:value.question,
        invitation:answer.status==="withheld"?latestInvitation():undefined,
        included:value.includeContext && answer.status==="answered" ? selected.value.summary.context : undefined} as const;
    }
    if(value.action==="check-reader") {
      const {project,generation,device,feature}=value;
      const inspect=async()=>{
        const detail=await open(session,project,undefined,feature);
        const c=detail.controls;
        requireValid(c && !c.paused && c.generation===generation && c.local?.paired===device && !visit.aborted);
        const source=session.sources.find(s=>s.repository===c.repository && s.revision===detail.revision);
        requireValid(source);
        verifyCheckout(source.checkout,source);
        await confirmSession();
        return detail;
      };
      const initial=await inspect();
      const reader=readers.find(r=>r.publicKey===initial.controls?.local?.publicKey);
      requireValid(reader);
      const checked=await reader.check(initial,generation,device).then(()=>true,()=>false);
      const detail=await inspect();
      requireValid(!visit.aborted && isDeepStrictEqual(initial,detail));
      return {kind:"detail",detail,readerChecked:checked} as const;
    }
    if(value.action==="work-receipt") {
      proposal=undefined;
      const {project,generation,event}=value;
      const receipt=await workReceipt(db,project,user,generation,event,confirmSession);
      requireValid(!visit.aborted);
      return {kind:"work-receipt",project,generation,event,receipt} as const;
    }
    if(value.action==="review-pages") {
      proposal=undefined;
      const {review,changes}=await reviewPageMap(db,session,value.project,value.generation,confirmSession);
      const token=randomUUID();
      if(!changes.linked.length && !changes.gaps.length) pageOffer={token,review,expires:Date.now()+300000};
      return {kind:"pages",project:value.project,changes,token:pageOffer?.token} as const;
    }
    if(value.action==="update-pages") {
      requireValid(offered && value.token===offered.token && value.project===offered.review.project);
      await reviewPageMap(db,session,value.project,offered.review.generation,confirmSession,offered);
    }
    if(value.action==="list") {
      proposal=undefined;
      const projects=await listProjects(db,user);
      const sources=session.sources.map(s=>s.repository);
      await confirmSession();
      return {kind:"list",projects,sources} as const;
    }
    if(value.action==="preview") {
      proposal=undefined;
      const source=session.sources.find(s=>s.repository===value.source);
      requireValid(source);
      const {checkout,...identity}=source;
      const draft=previewProject(checkout,{...identity,brief:value.brief});
      await confirmSession();
      const token=randomUUID();
      proposal={token,draft,at:Date.now(),checkout};
      return {kind:"preview",token,draft} as const;
    }
    if(value.action==="confirm") {
      const accepted=proposal;
      proposal=undefined;
      requireValid(accepted && accepted.token===value.token && Date.now()-accepted.at<300000);
      const {draft,checkout}=accepted;
      requireValid(session.sources.some(s=>s.checkout===checkout && s.repository===draft.repository &&
        s.revision===draft.revision && s.origin===draft.origin));
      const project=await registerProject(db,user,checkout,draft,confirmSession);
      await current();
      return {kind:"registered",project} as const;
    }
    let target: string | undefined;
    if(value.action==="manage") {
      const change=value.command;
      const reader="device" in change ? readers.find(r=>r.publicKey===change.device.publicKey) : undefined;
      if(reader && "device" in change) {
        const c=(await open(session,value.project)).controls;
        requireValid(c?.local?.publicKey===reader.publicKey && !c.local.paired && !c.local.revoked && change.action==="pair" &&
          isDeepStrictEqual(change.device,reader.grant));
        await reader.verifyIdentity();
      }
      if(change.action==="reviewer" && change.enabled) requireValid(session.reviewers.some(r=>r.id===change.subject));
      const result=await administer(db,value.project,user,change,value.generation,confirmSession).catch(error=>{
        if(error instanceof DeviceListChanged) return null;
        throw error;
      });
      await current();
      if(!result) {
        const detail=await open(session,value.project);
        await confirmSession();
        requireValid(detail.controls && !visit.aborted);
        return {kind:"detail",detail,devicesChanged:true} as const;
      }
      if(change.action==="export") return {kind:"export",data:JSON.stringify(result,null,2)} as const;
      target=result.featureId ?? undefined;
    }
    const detail=await open(session,value.project,value.action==="open"?value.page:undefined,value.action==="open"?value.feature:target,visit);
    await confirmSession();
    requireValid(!visit.aborted);
    const invitation=latestInvitation();
    return {kind:"detail",detail,...(invitation?{invitation}:{})} as const;
  };
}
export type ProjectClient=Awaited<ReturnType<typeof projectConsole>>;
export type ProjectReply=Awaited<ReturnType<ProjectClient>>;
