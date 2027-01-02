import "server-only";
import {createHash} from "node:crypto";
import {Prisma} from "@prisma/client";
import db from "../db";
import {adminProject, BuildForbidden, projectIdOf, type BuildAdmin} from "./project-access";
import {type ContextCommand,contextPreview,contextView} from "./context-api";
import {chatPolicy, ChatConflict, contextOwner, contextWorkNote} from "./owner-chat-store";
import {knowledgeBrief,reportedFeature} from "./thread-recall";
import {publishedTasks} from "./published-task-memory";
import {readRecall} from "./tracked-store";
import {outcomePaths,subjectTrail} from "./architecture";
import {checkedBriefing, currentLibraryCheck} from "./library-check";
import {readContextRules} from "./subject-briefing";
import { releaseGuidance, releaseTopic } from "./release-preferences";
import {studioNavigationGuidance} from "./studio-preferences";
import {matchesImport, importCheckText} from "./isolated-import";
import {isolatedImportCommit} from "./release-evidence";

const project="estio-pilot";
const hash=(text:string)=>createHash("sha256").update(text).digest("hex");
type Grant={revision:string;expires:Date|null;digest:string|null};

export async function manageContext(command:ContextCommand, actor:BuildAdmin, recheck:()=>Promise<void>){
  const settings=chatPolicy();
  if(!settings?.tasks || projectIdOf(adminProject(actor,"read"))!==project) throw new BuildForbidden();
  return db.$transaction(async tx=>{
    const who=await contextOwner(tx,project,actor.internalUserId,actor.clerkUserId);
    if(!who) throw new BuildForbidden();
    // A Mac offer is not authority. Only the signed-in owner can bind it.
    // Include the exact verifier in the pending revision, never the DTO.
    const [offer]=await tx.$queryRaw<{digest:string}[]>`
      SELECT "contextDigest" AS digest FROM "BuildChatRelay"
      WHERE "projectId"=${project} AND "taskAccess"='full-access'
        AND policy IN (${settings.taskPolicy},${settings.subagentPolicy})
        AND "contextDigest" IS NOT NULL
        AND "seenAt">clock_timestamp()-interval '45 seconds'
      FOR SHARE`;
    const [existing]=await tx.$queryRaw<Grant[]> `
      SELECT revision,digest,CASE WHEN "ownerVersion"=${who.ownerVersion}::uuid AND "accountVersion"=${who.accountVersion}
        AND policy=${settings.policy} AND expires>clock_timestamp() THEN expires END AS expires
      FROM "BuildContextGrant" WHERE "projectId"=${project} AND "userId"=${who.userId} FOR UPDATE`;
    const view=(row?:Grant)=>contextView.parse({
      revision:hash(JSON.stringify([who.userId,who.ownerVersion,who.accountVersion,settings.policy,row?.revision,row?.expires?null:offer?.digest])),
      ...(offer && !row?.expires?{mac:"available"}:offer && row?.digest===offer.digest?{mac:"paired"}:{}),
      expires:row?.expires?.toISOString()??null,
    });
    let result=view(existing);
    if(command.kind==="preview"){
      if(!result.expires || result.revision!==command.revision) throw new ChatConflict();
      const preview=await buildContext(tx,who,command.input);
      await recheck();
      if(chatPolicy()?.policy!==settings.policy) throw new BuildForbidden();
      // The row is locked above. A grant can still expire while the lookup runs.
      const [active]=await tx.$queryRaw<{ok:boolean}[]>`
        SELECT expires>clock_timestamp() AS ok FROM "BuildContextGrant"
        WHERE revision=${existing.revision}::uuid AND "projectId"=${project} AND "userId"=${who.userId}`;
      if(!active?.ok) throw new ChatConflict();
      return contextPreview.parse({...result,preview:{...command.input,...preview}});
    }
    if(command.kind!=="status"){
      if(result.revision!==command.revision) throw new ChatConflict();
      if(command.kind!=="revoke" && result.expires) throw new ChatConflict();
      const key=command.kind==="pair-mac"?offer?.digest:command.kind==="enable"?command.digest:null;
      if(key===undefined) throw new ChatConflict();
      const [changed]=await tx.$queryRaw<Grant[]> `
        INSERT INTO "BuildContextGrant" ("projectId","userId","ownerVersion","accountVersion",policy,digest,expires)
        VALUES (${project},${who.userId},${who.ownerVersion}::uuid,${who.accountVersion},${settings.policy},
          ${key},CASE WHEN ${!!key} THEN clock_timestamp()+interval '30 days' END)
        ON CONFLICT ("projectId","userId") DO UPDATE SET
          "ownerVersion"=EXCLUDED."ownerVersion","accountVersion"=EXCLUDED."accountVersion",policy=EXCLUDED.policy,
          digest=EXCLUDED.digest,expires=EXCLUDED.expires,revision=gen_random_uuid()
          WHERE "BuildContextGrant".revision=${existing?.revision??null}::uuid
        RETURNING revision,expires,digest`;
      if(!changed) throw new ChatConflict();
      result=view(changed);
    }
    await recheck();
    if(chatPolicy()?.policy!==settings.policy) throw new BuildForbidden();
    return result;
  });
}

// Build the same bounded, redacted response for the connected reader and the
// signed-in owner's preview. Neither path queues a model request.
async function buildContext(tx:Prisma.TransactionClient,who:Awaited<ReturnType<typeof contextOwner>>,
  input:Extract<ContextCommand,{kind:"preview"}>["input"]){
  const {app,topic}=input;
  const sources=await readRecall(tx,who,app);
  const {rules,studio}=await readContextRules(tx,app,topic,async()=>reportedFeature(sources,app,topic));
  const navigation=(studio || /\b(?:studio|settings|breadcrumbs?|navigation|page headers?)\b/i.test(topic)) ? studioNavigationGuidance+"\n" : "";
  const preferences=navigation+(releaseTopic(topic) ? releaseGuidance+"\n" : "");
  // Use only the projected identity. An empty journal can still have
  // linked reports, while an ambiguous or withheld match has no subject.
  const subject="subject" in rules ? rules.subject : undefined;
  const history=knowledgeBrief(sources,app,topic,"",subject?.id??null,4300-preferences.length,
    (id,pages,screens)=>outcomePaths(project,app,id,pages,screens),await publishedTasks(tx,who,app),"topic");
  let guidance=rules.promptBlock;
  if("subject" in rules) {
    const work=await contextWorkNote(tx,who,rules.subject);
    const sample=await currentLibraryCheck(app,rules.subject.id);
    const checked=checkedBriefing(rules,sample);
    const warning=checked?.oversize ? "The full release comparison did not fit. Review the evidence in DearBuild before edits.\n" : "";
    guidance=work+warning+(checked?.evidence ?? rules.promptBlock);
    // Keep confirmed page links usable after a report is withheld or ages
    // out. Never displace history or approved guidance to fit a source path.
    if(rules.subject.id.startsWith("page-feature-")){
      const trail=await subjectTrail(tx,who,app,rules.subject.id,rules.subject.revision,true);
      if(trail && trail.length+history.length+preferences.length<=4300) guidance+="\n"+trail;
    }
    if(!checked && matchesImport(rules.subject.id,rules.subject.revision)){
      // An obsolete signed criterion must not silently fall back to a passing fixture.
      const commit=sample ? undefined : await isolatedImportCommit();
      guidance+="\n"+importCheckText(commit,app);
    }
  }
  return {text:preferences+[guidance,history||"No matching shareable thread outcomes. Keep existing constraints."].join("\n"),
    subject:subject?.name??null,hasHistory:!!history};
}

// Each MCP request has to prove an active, unexpired grant. A membership
// replacement or account change invalidates the original grant permanently.
export async function projectContext(key:string, input?:{app:"estio"|"substo";topic:string}){
  const settings=chatPolicy();
  if(!settings?.tasks) throw new BuildForbidden();
  const digest=hash(key);
  return db.$transaction(async tx=>{
    const [row]=await tx.$queryRaw<{userId:string;ownerVersion:string;accountVersion:string;revision:string}[]>`
      SELECT "userId","ownerVersion","accountVersion",revision FROM "BuildContextGrant"
      WHERE "projectId"=${project} AND policy=${settings.policy} AND digest=${digest} AND expires>clock_timestamp()`;
    if(!row) throw new BuildForbidden();
    const who=await contextOwner(tx,project,row.userId);
    if(!who || who.ownerVersion!==row.ownerVersion || who.accountVersion!==row.accountVersion) throw new BuildForbidden();
    let result="";
    if(input){
      result=(await buildContext(tx,who,input)).text;
    }
    // A revocation racing the search aborts the repeatable-read transaction.
    const [current]=await tx.$queryRaw`
      SELECT revision FROM "BuildContextGrant" WHERE revision=${row.revision}::uuid AND digest=${digest}
        AND expires>clock_timestamp() FOR SHARE` as {revision:string}[];
    if(!current || chatPolicy()?.policy!==settings.policy) throw new BuildForbidden();
    return result;
  },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
}
