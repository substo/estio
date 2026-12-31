import "server-only";
import {remoteKey,unbound,insertKeys} from "./thread-storage";
import {launchId} from "./thread-identity";
import {privateThread,pagePoll} from "./thread-page-store";
import { Prisma } from "@prisma/client";
import { createHash, randomUUID } from "node:crypto";
import { recallSources, priorFindings, outcomeIdentity, missingCorrections, singleTopic } from "./thread-recall";
import { matchesCompletedRun, retainRunLookups, threadSnapshot, trackingList, type TrackCommand, type trackResult } from "./tracked-threads";
import { withhold } from "./briefing-safety";
import { recallProducts } from "./recall-products";
import { linkedPage } from "./architecture";
import {suggestions,unfinished} from "./thread-review";
import { threadKnowledge,type ThreadKnowledge } from "./thread-knowledge";
import type { z } from "zod";

type Tx=Prisma.TransactionClient;
type Owner={projectId:string;userId:string;ownerVersion:string;accountVersion:string};
type Entry=Owner & {progress:ThreadKnowledge|null;review:Reviews|null;launchId:string|null;expectedEnvironment:string|null;app:"project"|"estio"|"substo";historical:boolean;knowledge:ThreadKnowledge|null;threadId:string;requested:Date|null; claim:string|null;analysis:string|null;snapshot:{updated:string;runs:number}|null};
const scope=(o:Owner)=>Prisma.sql`"projectId"=${o.projectId} AND "userId"=${o.userId} AND "ownerVersion"=${o.ownerVersion}::uuid AND "accountVersion"=${o.accountVersion}`;

type Reviews={key:string;state:"resolved"|"dismissed"}[];
function reviewKeys(k:ThreadKnowledge){
  return suggestions(k).map(q=>createHash("sha256").update(JSON.stringify([q.position,q.text,q.gap])).digest("hex"));
}
function statuses(k:ThreadKnowledge,review:Reviews|null){
  return reviewKeys(k).map(key=>review?.find(r=>r.key===key)?.state??null);
}
// A later run may omit a correction seen in an interrupted section. Keep
// its retirement evidence private. It must never become a Product citation.
async function preserveCorrections(tx:Tx,key:Prisma.Sql) {
  await tx.$executeRaw`INSERT INTO "BuildThreadKnowledgeRevision"
    ("projectId","userId","ownerVersion","accountVersion","threadId",revision,knowledge)
    SELECT "projectId","userId","ownerVersion","accountVersion","threadId",gen_random_uuid(),progress
    FROM "BuildTrackedThread" WHERE ${key} AND progress IS NOT NULL AND EXISTS (
      SELECT FROM jsonb_array_elements(progress->'outcomes') AS report
      WHERE jsonb_array_length(report->'replaces')>0)`;
}

// Only finished, idle roots are eligible. Metadata-only changes such as
// pinning and settlement must not spend another model call.
const historyConsent=Prisma.sql`EXISTS (SELECT FROM "BuildThreadSync" sync
  WHERE sync."projectId"="BuildTrackedThread"."projectId" AND sync."userId"="BuildTrackedThread"."userId"
  AND sync."ownerVersion"="BuildTrackedThread"."ownerVersion"
  AND sync."accountVersion"="BuildTrackedThread"."accountVersion" AND sync."historyEnabled")`;
// A project choice applies only to this owner generation. Before a choice,
// keep following individual threads whose owners already requested analysis.
const launchConsent=Prisma.sql`coalesce((SELECT sync."launchAnalysis" FROM "BuildThreadSync" sync
  WHERE sync."projectId"="BuildTrackedThread"."projectId" AND sync."userId"="BuildTrackedThread"."userId"
  AND sync."ownerVersion"="BuildTrackedThread"."ownerVersion"
  AND sync."accountVersion"="BuildTrackedThread"."accountVersion"),knowledge IS NOT NULL)`;
const eligible=Prisma.sql`snapshot->>'status'='completed' AND snapshot->>'runs'<>'0'
  AND snapshot->>'pending'='0' AND coalesce(snapshot->>'waiting','false')='false'
  AND coalesce(snapshot->>'background','0')='0'
  AND (knowledge IS NULL OR (knowledge->>'updated')::timestamptz <= (snapshot->>'updated')::timestamptz)`;
const ready=Prisma.sql`${eligible} AND (knowledge IS NULL OR (knowledge->>'runs')::bigint < (snapshot->>'runs')::bigint)`;
const legacy=Prisma.sql`${eligible} AND NOT knowledge ? 'outcomes' AND knowledge->>'runs'=snapshot->>'runs'`;

// Read the latest completed analysis at use time. Pending refreshes and
// different source revisions stay out. A failed same-run upgrade keeps its prior summary.
export async function readRecall(tx:Tx,o:Owner,app?:"estio"|"substo",linkFeatures=true,includeQuestions=false) {
  // A rolling upgrade can still have the older chat-only schema.
  const [schema]=await tx.$queryRaw<{ready:boolean}[]>`SELECT EXISTS (
    SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('"BuildTrackedThread"')
    AND attname='progress' AND NOT attisdropped) AND to_regclass('"BuildThreadKnowledgeRevision"') IS NOT NULL AS ready`;
  if(!schema.ready) return [];
  const rows=await tx.$queryRaw<{threadId:string;app:Entry["app"];requested:Date|null;progress:unknown;review:Reviews|null;snapshot:unknown;knowledge:unknown;prior:unknown[]|null}[]>`
    SELECT coalesce(t."launchId",t."threadId"::text) AS "threadId",app,requested,snapshot,knowledge,progress,review,
      (SELECT jsonb_agg(h.knowledge ORDER BY h.saved DESC) FROM "BuildThreadKnowledgeRevision" h
        WHERE h."projectId"=t."projectId" AND h."userId"=t."userId" AND h."ownerVersion"=t."ownerVersion"
          AND h."accountVersion"=t."accountVersion" AND h."threadId"=t."threadId") AS prior
    FROM "BuildTrackedThread" t
    WHERE ${scope(o)} AND (knowledge IS NOT NULL OR progress IS NOT NULL OR EXISTS (
        SELECT FROM "BuildThreadKnowledgeRevision" h WHERE h."projectId"=t."projectId" AND h."userId"=t."userId"
          AND h."ownerVersion"=t."ownerVersion" AND h."accountVersion"=t."accountVersion" AND h."threadId"=t."threadId"))
      AND (t."launchId" IS NULL OR NOT EXISTS (SELECT FROM "BuildChatTurn" c WHERE c."projectId"=t."projectId" AND c."t3Thread"=t."launchId"))
      ${app?Prisma.sql`AND app IN ('project',${app})`:Prisma.empty}
    ORDER BY knowledge->>'updated' DESC,"threadId"`;
  const bind=linkFeatures && rows.length?await recallProducts(tx,o.projectId,app):undefined;
  const pending=new Set<string>();
  const corrections=missingCorrections();
  const sources=rows.flatMap(row=>{
    const s=threadSnapshot.safeParse(row.snapshot).data;
    const k=threadKnowledge.safeParse(row.knowledge).data;
    const checkpoint=threadKnowledge.safeParse(row.progress).data;
    if(checkpoint) for(const item of checkpoint.outcomes??[]){
      const subject=outcomeIdentity(bind?bind(item,row.app):item,row);
      if(subject) pending.add(subject.key);
    }
    const outcomes=k?.outcomes?.map(item=>bind?bind(item,row.app):item);
    const current=new Set(outcomes?.filter(item=>item.status==="implemented" || item.status==="deployed")
      .map(item=>outcomeIdentity(item,row)?.key));
    const prior=(row.prior??[]).flatMap(previous=>{
      const parsed=threadKnowledge.safeParse(previous);
      if(!parsed.success) return [];
      const historical=priorFindings(parsed.data).map((item,i)=>{
        const past=bind?bind(item,row.app):item;
        const subject=outcomeIdentity(past,row);
        if(subject && !current.has(subject.key)) corrections.remember(subject.key,parsed.data.outcomes![i],item.at);
        return past;
      });
      return unfinished(parsed.data)?[]:historical;
    });
    if(!k || !s || row.requested || row.progress || !matchesCompletedRun(s,k)) {
      // A stale correction must not make an older report current again.
      // Keep only the subject key, never the stale text.
      for(const item of outcomes??[]) {
        const subject=outcomeIdentity(item,row);
        if(subject) pending.add(subject.key);
      }
      return [];
    }
    const source=recallSources.element.safeParse({
      ...(prior.length?{prior}:{}),outcomes,
      threadId:row.threadId,app:row.app,title:s.title,environment:s.environment,
      updated:k.updated,messageDates:k.messageDates,
      intent:k.intent,decisions:k.decisions,stages:k.stages,partial:k.partial,analyzed:k.analyzed
    });
    if(!source.success) return [];
    if(includeQuestions && singleTopic(source.data)) {
      const reviewed=statuses(k,row.review);
      const questions=k.open.filter((q,i)=>!reviewed[i] && !withhold(q.text));
      if(questions.length) source.data.questions=questions;
    }
    if(linkFeatures) for(const item of source.data.outcomes??[]){
      const subject=outcomeIdentity(item,source.data);
      if(!subject || (subject.featureId && !subject.featureId.startsWith("page-feature-")) || (app && subject.app!=="project" && app!==subject.app)) continue;
      const path=linkedPage(o.projectId,subject.app==="project"?undefined:subject.app,
        subject.feature,item.pages,item.screens??[]);
      if(path) item.featurePage=path;
    }
    return [source.data];
  });
  corrections.check(sources,pending);
  if(pending.size) for(const source of sources) {
    const keys=(source.outcomes??[]).flatMap(item=>{
      const subject=outcomeIdentity(item,source);
      return subject && pending.has(subject.key) ? [subject.key] : [];
    });
    if(keys.length) source.pendingTopics=keys;
  }
  return sources;
}

export async function trackedWork(tx:Tx,o:Owner,command:TrackCommand,linkFeatures=false,includeQuestions=false,roots=false,showHistoryFlag=false,coverage=false) {
  if(command.kind==="detail" || command.kind==="archive" || command.kind==="link") return roots?privateThread(tx,o,command):null;
  if(command.kind==="recent") return tx.$queryRaw`SELECT ${remoteKey} AS id,snapshot->>'title' AS title,snapshot->>'updated' AS updated
    FROM "BuildTrackedThread" WHERE ${scope(o)} AND ${unbound} AND snapshot IS NOT NULL
    AND snapshot->>'settled' IS DISTINCT FROM 'true'
    ${command.app?Prisma.sql`AND app IN ('project',${command.app})`:Prisma.empty}
    ORDER BY (snapshot->>'updated')::timestamptz DESC,id LIMIT 6`;
  if("threadId" in command && !roots && launchId.safeParse(command.threadId).success) return null;
  if(command.kind==="recall"){
    const sources=await readRecall(tx,o,command.app,linkFeatures,includeQuestions);
    // A strict legacy consumer cannot represent a large group. Withhold the
    // projection instead of leaking just one side of a correction.
    if(!coverage && sources.some(s=>(s.outcomes?.length??0)>8 || (s.messageDates?.length??0)>31 || (s.pendingTopics?.length??0)>8)) return [];
    return roots?sources:sources.filter(s=>!launchId.safeParse(s.threadId).success);
  }
  if(command.kind==="add" || command.kind==="remove") {
    await tx.$executeRaw`INSERT INTO "BuildThreadSync" ("projectId","userId","ownerVersion","accountVersion")
      VALUES (${o.projectId},${o.userId},${o.ownerVersion}::uuid,${o.accountVersion}) ON CONFLICT DO NOTHING`;
    await tx.$executeRaw`SELECT 1 FROM "BuildThreadSync" WHERE ${scope(o)} FOR UPDATE`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"tracked-"+o.ownerVersion},0))`;
  }
  if(command.kind==="add") {
    const id=command.threadId,launch=launchId.safeParse(id).success;
    const [existing]=await tx.$queryRaw<{app:string;environment:string|null}[]>`SELECT app,
      coalesce(snapshot->>'environment',"expectedEnvironment"::text) AS environment FROM "BuildTrackedThread"
      WHERE ${scope(o)} AND ${unbound} AND ${remoteKey}=${id}`;
    if(existing && ((existing.app!==command.app && command.app!=="project") ||
      (command.environment && existing.environment && existing.environment!==command.environment))) return null;
    if(!existing && !(await tx.$executeRaw`INSERT INTO "BuildTrackedThread"
      ("projectId","userId","ownerVersion","accountVersion","threadId","launchId","expectedEnvironment",app)
      SELECT ${o.projectId},${o.userId},${o.ownerVersion}::uuid,${o.accountVersion},key,launch,${command.environment??null}::uuid,${command.app}
      FROM (${insertKeys([id])}) AS candidate
      WHERE (SELECT count(*) FROM "BuildTrackedThread" WHERE ${scope(o)} AND NOT historical
        AND ("launchId" IS NOT NULL)=${launch})<${launch?60:50}
      AND NOT EXISTS (SELECT 1 FROM "BuildChatTurn" WHERE "projectId"=${o.projectId} AND "t3Thread"=${id})
      ON CONFLICT DO NOTHING`)) return null;
    await tx.$executeRaw`UPDATE "BuildThreadSync" SET ${launch?Prisma.sql`"ignoredLaunch"=array_remove("ignoredLaunch",${id})`:
      Prisma.sql`ignored=array_remove(ignored,${id}::uuid)`} WHERE ${scope(o)}`;
  } else if(command.kind!=="list") {
    const current=Prisma.sql`${scope(o)} AND ${remoteKey}=${command.threadId} AND revision=${command.revision}::uuid AND ${unbound}`;
    if(command.kind==="remove") await tx.$executeRaw`UPDATE "BuildThreadSync"
      SET ${launchId.safeParse(command.threadId).success?Prisma.sql`"ignoredLaunch"=array_append("ignoredLaunch",${command.threadId})`:
        Prisma.sql`ignored=array_append(ignored,${command.threadId}::uuid)`}
      WHERE ${scope(o)} AND EXISTS(SELECT FROM "BuildTrackedThread" WHERE ${current})`;
    if(command.kind==="review"){
      if(!coverage) return null;
      const [row]=await tx.$queryRaw<Entry[]>`SELECT * FROM "BuildTrackedThread" WHERE ${current}
        AND ${eligible} AND requested IS NULL AND progress IS NULL AND analysis IS NULL FOR UPDATE`;
      const k=threadKnowledge.safeParse(row?.knowledge).data;
      if(!row || !k || k.runs!==row.snapshot?.runs) return null;
      const keys=reviewKeys(k),key=keys[command.index];
      if(!key) return null;
      const next=(row.review??[]).filter(r=>r.key!==key && keys.includes(r.key));
      if(command.state) next.push({key,state:command.state});
      if(!await tx.$executeRaw`UPDATE "BuildTrackedThread" SET review=${JSON.stringify(next)}::jsonb,
        revision=gen_random_uuid() WHERE ${current}`) return null;
    } else {
      if(command.kind==="coverage" && command.mode==="restart" && coverage) await preserveCorrections(tx,current);
      const count=command.kind==="file"
        ? await tx.$executeRaw`UPDATE "BuildTrackedThread" SET app=${command.app},revision=gen_random_uuid()
            WHERE ${current} AND app='project' AND snapshot IS NOT NULL AND requested IS NULL`
        : command.kind==="remove"
        ? await tx.$executeRaw`DELETE FROM "BuildTrackedThread" WHERE ${current}`
        : command.kind==="update"
        ? await tx.$executeRaw`UPDATE "BuildTrackedThread" SET outcome=${command.outcome},note=${command.note},
            revision=gen_random_uuid() WHERE ${current} AND snapshot IS NOT NULL`
        : command.kind==="coverage"
        ? coverage && await tx.$executeRaw`UPDATE "BuildTrackedThread" SET requested=clock_timestamp(),analysis='queued',
            progress=CASE WHEN ${command.mode==="restart"} THEN NULL ELSE progress END,
            claim=NULL,"claimAt"=NULL,revision=gen_random_uuid() WHERE ${current} AND ${eligible}
            AND requested IS NULL AND (NOT historical OR ${historyConsent})
            AND ${command.mode==="continue"
              ? Prisma.sql`progress IS NOT NULL AND progress->>'updated'=snapshot->>'updated' AND progress->>'runs'=snapshot->>'runs'`
              : Prisma.sql`(progress IS NOT NULL OR knowledge->>'runs'=snapshot->>'runs')`}`
        : command.kind==="analyze"
        ? await tx.$executeRaw`UPDATE "BuildTrackedThread" SET requested=clock_timestamp(),analysis='queued',claim=NULL,"claimAt"=NULL,
            "accountVersion"=${o.accountVersion},revision=gen_random_uuid() WHERE ${current}
            AND progress IS NULL AND ((${ready}) OR (${historyConsent} AND ${legacy})) AND (NOT historical OR ${historyConsent})
            AND (requested IS NULL OR requested<clock_timestamp()-interval '3 minutes')`
        : await tx.$executeRaw`UPDATE "BuildTrackedThread" SET requested=clock_timestamp(),claim=NULL,"claimAt"=NULL,
            analysis=CASE WHEN analysis='queued' THEN 'failed' ELSE analysis END,
            "accountVersion"=${o.accountVersion},revision=gen_random_uuid() WHERE ${current}
            AND (requested IS NULL OR requested<clock_timestamp()-CASE WHEN analysis='queued' THEN interval '3 minutes' ELSE interval '1 minute' END)`;
      if(count!==1) return null;
    }
  }
  const rows=await tx.$queryRaw<Entry[]>`SELECT ${remoteKey} AS "threadId",revision,app,outcome,note,snapshot,requested,checked,knowledge,analysis,historical,progress,review,
      (analysis='queued' AND claim IS NOT NULL) IS TRUE AS processing
    FROM "BuildTrackedThread" WHERE ${scope(o)} AND ${unbound} AND (${roots} OR "launchId" IS NULL) ORDER BY coalesce(requested,checked) DESC,"threadId"`;
  const list=trackingList.parse(JSON.parse(JSON.stringify(rows.map(({progress,review,knowledge:k,...row})=>{
    if(coverage) return {...row,knowledge:k,progress,...(k && review?{review:statuses(k,review)}:{})};
    // Keep an older Work client usable without making a partial report current.
    if(!k || progress || (k.outcomes?.length??0)>8 || (k.messageDates?.length??0)>31) return {...row,knowledge:null};
    const legacy={...k};
    delete legacy.coverage;
    return {...row,knowledge:legacy};
  }))));
  if(!showHistoryFlag) for(const row of list) {delete row.historical;delete row.processing;}
  // Older Work clients reject unknown snapshot fields.
  if(!linkFeatures) for(const row of list) if(row.snapshot) delete row.snapshot.context;
  return list;
}

// A claim is valid only for this owner generation and a single read. Never automatically repeat a claimed model request.
export async function trackedPoll(tx:Tx,project:string,owner:(tx:Tx,p:string,u:string)=>Promise<Owner|undefined>,
  result?:z.infer<typeof trackResult>,canAnalyze=false,canBackfill=false,roots=false,coverage=false) {
  if(result?.archive) return pagePoll(tx,project,owner,result);
  if(result?.page) return null;
  if(!result && roots){
    const job=await pagePoll(tx,project,owner);
    if(job) return job;
  }
  if(!result && canAnalyze) {
    // A timed-out analysis needs explicit recovery, even when the reply was lost.
    await tx.$executeRaw`UPDATE "BuildTrackedThread" SET analysis='failed',requested=NULL,claim=NULL,"claimAt"=NULL,
      revision=gen_random_uuid() WHERE "projectId"=${project} AND analysis='queued'
      AND requested<clock_timestamp()-interval '3 minutes'`;
  }
  const match=result ? Prisma.sql`claim=${result.claim}::uuid AND ${remoteKey}=${result.inspect}
      AND "claimAt">clock_timestamp()-CASE WHEN analysis='queued' THEN interval '150 seconds' ELSE interval '60 seconds' END`
    : Prisma.sql`(${roots} OR "launchId" IS NULL) AND (NOT historical OR (${canBackfill} AND ${historyConsent})) AND
      ((requested IS NULL AND ${canAnalyze} AND analysis IS NULL AND
       (progress IS NULL OR progress->>'runs' IS DISTINCT FROM snapshot->>'runs') AND
       ("launchId" IS NULL OR ${launchConsent}) AND
       ((${ready}) OR (${canBackfill} AND ${historyConsent} AND ${legacy}))) OR (requested IS NOT NULL
      AND CASE WHEN analysis='queued' THEN ${canAnalyze}
        AND (${coverage} OR (progress IS NULL AND (knowledge IS NULL OR knowledge->>'runs'<>snapshot->>'runs' OR NOT knowledge ? 'outcomes')))
        AND claim IS NULL AND requested>clock_timestamp()-interval '3 minutes'
        ELSE claim IS NULL OR "claimAt"<clock_timestamp()-interval '60 seconds' END))`;
  const [row]=await tx.$queryRaw<Entry[]>`SELECT * FROM "BuildTrackedThread" WHERE "projectId"=${project} AND ${unbound} AND ${match}
    ORDER BY (analysis='queued') IS TRUE DESC,historical,requested NULLS LAST,knowledge IS NOT NULL,checked DESC,"threadId" LIMIT 1 FOR UPDATE SKIP LOCKED`;
  if(!row) return null;
  const who=await owner(tx,project,row.userId);
  const allowed=who && who.ownerVersion===row.ownerVersion && who.accountVersion===row.accountVersion;
  const key=Prisma.sql`${scope(row)} AND "threadId"=${row.threadId}::uuid`;
  const analyzing=row.analysis==="queued" || (!result && !row.requested);
  if(result?.snapshot && row.expectedEnvironment && row.expectedEnvironment!==result.snapshot.environment) return null;
  if(allowed && result?.snapshot && !analyzing && !result.analyze && !result.knowledge && row.snapshot &&
     Date.parse(result.snapshot.updated)<Date.parse(row.snapshot.updated)) {
    await tx.$executeRaw`UPDATE "BuildTrackedThread" SET requested=NULL,claim=NULL,"claimAt"=NULL WHERE ${key}`;
    return {ok:true};
  }
  if(result && (analyzing!==!!result.analyze || (analyzing && result.analyze!==row.snapshot?.updated) ||
    (result.knowledge && (!analyzing || result.knowledge.runs!==row.snapshot?.runs || result.knowledge.runs!==result.snapshot?.runs || result.knowledge.updated!==result.analyze || result.snapshot?.updated!==result.analyze)))) return null;
  const previous=row.progress?.updated===row.snapshot?.updated && row.progress?.runs===row.snapshot?.runs ? row.progress:null;
  if(result?.knowledge){
    const c=result.knowledge.coverage,before=previous?.coverage;
    if(before && (!c || before.fingerprint!==c.fingerprint || before.sections!==c.sections ||
      before.source!==c.source || before.included>c.included || c.section!==before.section+1)) return null;
    if(!before && c && c.section!==1) return null;
  }
  if(!allowed || result) {
    // A failed upgrade leaves the last good same-run summary readable. A
    // missing outcomes field must not repeatedly schedule a paid upgrade.
    const needsOutcomes=row.historical || row.knowledge?.outcomes!==undefined || (row.knowledge && result?.knowledge?.runs===row.knowledge.runs);
    const brief=allowed && result?.knowledge && (!needsOutcomes || result.knowledge.outcomes)
      ? JSON.stringify(result.knowledge) : null;
    const part=!!brief && unfinished(result?.knowledge);
    if(allowed && row.progress && result?.snapshot && row.progress.runs!==result.snapshot.runs)
      await preserveCorrections(tx,key);
    if(brief && !part && row.knowledge) await tx.$executeRaw`INSERT INTO "BuildThreadKnowledgeRevision"
      ("projectId","userId","ownerVersion","accountVersion","threadId",revision,knowledge)
      SELECT "projectId","userId","ownerVersion","accountVersion","threadId",revision,knowledge
      FROM "BuildTrackedThread" WHERE ${key}`;
    await tx.$executeRaw`UPDATE "BuildTrackedThread" SET requested=NULL,checked=clock_timestamp(),claim=NULL,"claimAt"=NULL,
        analysis=CASE WHEN snapshot->>'runs' IS DISTINCT FROM ${String(result?.snapshot?.runs)} THEN NULL
          WHEN ${analyzing} THEN CASE WHEN ${brief}::jsonb IS NULL THEN 'failed' ELSE NULL END ELSE analysis END,
        knowledge=CASE WHEN ${!!allowed} THEN coalesce(${part?null:brief}::jsonb,knowledge) ELSE NULL END,
        progress=CASE WHEN NOT ${!!allowed} THEN NULL WHEN ${part} THEN ${brief}::jsonb
          WHEN ${!!brief} OR (${!!result?.snapshot} AND progress->>'runs' IS DISTINCT FROM ${String(result?.snapshot?.runs)}) THEN NULL ELSE progress END,
        review=CASE WHEN ${!!allowed} THEN review ELSE NULL END,
        snapshot=${allowed && result?.snapshot ? JSON.stringify(retainRunLookups(row.snapshot,result.snapshot)) : null}::jsonb,
        revision=gen_random_uuid() WHERE ${key}`;
    return allowed ? {ok:true} : null;
  }
  const claim=randomUUID();
  await tx.$executeRaw`UPDATE "BuildTrackedThread" SET claim=${claim}::uuid,"claimAt"=clock_timestamp(),
    requested=CASE WHEN ${analyzing} THEN clock_timestamp() ELSE requested END,
    analysis=CASE WHEN ${analyzing} THEN 'queued' ELSE analysis END WHERE ${key}`;
  const ticket={inspect:row.launchId??row.threadId,claim,...(roots && row.expectedEnvironment?{environment:row.expectedEnvironment}:{})};
  if(!analyzing) return ticket;
  // Give later analyses a small, owner-scoped vocabulary. Never forward a
  // previous conclusion, a title, an identifier, or the private source text.
  const hints: {area:string;feature:string;topic:string}[]=[];
  if(canBackfill) {
    const rows=await tx.$queryRaw<{knowledge:unknown}[]>`SELECT knowledge FROM "BuildTrackedThread" WHERE ${scope(row)} AND ${unbound}
      AND app=${row.app} AND knowledge ? 'outcomes' AND snapshot->>'runs'=knowledge->>'runs'
      ORDER BY ("threadId"=${row.threadId}::uuid) DESC, checked DESC, "threadId" LIMIT 64`;
    const seen=new Set<string>();
    for(const entry of rows) {
      const known=threadKnowledge.safeParse(entry.knowledge).data?.outcomes??[];
      for(const {area,feature,topic} of known) {
        const key=JSON.stringify([area,feature,topic]);
        if(hints.length<32 && !seen.has(key) && ![area,feature,topic].some(withhold)) {
          seen.add(key);
          hints.push({area,feature,topic});
        }
      }
    }
  }
  return {...ticket,...(coverage && previous?{previous}:{}),analyze:row.snapshot!.updated,...(hints.length?{hints}:{})};
}
