import "server-only";
import db from "../../db";
import {nodeSpec} from "../contract";
import {readArchitecture} from "../architecture";
import {adminProject, BuildForbidden, projectIdOf, type BuildAdmin} from "../project-access";
import {activeOwnerSession} from "../review-note-history";
import {json,lockBuildLedger,requireCondition} from "../store";
import {maxCandidates} from "../subject-briefing";
import {featureOutcomes,identityLabel} from "../thread-recall";
import {readRecall} from "../tracked-store";
import {pageIdentity,type PageFeatureInput} from "./page-feature-api";
import {fingerprint,pageFeatureNode} from "./page-feature-node";
import {pageFeaturesEnabled} from "./setup-gate";
import {checkSetupOwner,setupState} from "./setup-store";

const conflict="Feature evidence changed. Review the current Product page.";
export async function runPageFeature(input:PageFeatureInput,actor:BuildAdmin,check:()=>Promise<void>){
  const projectId=projectIdOf(adminProject(actor,"read"));
  const writing=input.action==="confirm-page-feature";
  const {sessionId}=await activeOwnerSession();
  return db.$transaction(async tx=>{
    if(!pageFeaturesEnabled()) throw new BuildForbidden();
    if(writing) await lockBuildLedger(tx);
    await check();
    const owner=await checkSetupOwner(tx,actor,projectId,writing);
    requireCondition(await setupState(tx,actor,projectId,writing)==="confirmed",conflict);
    // A summary may change between opening the review and confirming it.
    // Pin the owner's evidence until the node and its confirmation commit.
    if(writing) await tx.$queryRaw`SELECT "threadId" FROM "BuildTrackedThread"
      WHERE "projectId"=${projectId} AND "userId"=${owner.userId} AND "ownerVersion"=${owner.membership}::uuid
      AND "accountVersion"=${owner.account} ORDER BY "threadId" FOR SHARE`;
    const sources=await readRecall(tx,{projectId,userId:owner.userId,ownerVersion:owner.membership,accountVersion:owner.account});
    const outcomes=featureOutcomes(sources,undefined,"");
    const outcome=outcomes.find(o=>o.key===input.key);
    const identity=outcome && pageIdentity(outcome);
    requireCondition(identity && outcome,conflict);
    const {app,name,area,page}=identity;
    const overlaps=(other:string)=>app==="both" || other==="both" || other===app;
    // Confirming a label also binds its other topics. Do not silently link
    // the same name to conflicting pages or overlapping confirmed aliases.
    requireCondition(!outcomes.some(o=>o.area===area && identityLabel(o.feature)===identityLabel(name)
      && overlaps(o.app==="project"?o.edition:o.app) && !!o.featurePage && o.featurePage!==page),conflict);
    const rows=await tx.$queryRaw<{spec:unknown}[]>`SELECT spec FROM "BuildNode"
      WHERE "projectId"=${projectId} AND spec ? 'productIdentity' LIMIT ${maxCandidates}`;
    requireCondition(rows.length<maxCandidates,conflict);
    for(const row of rows){
      const spec=nodeSpec.parse(row.spec);
      if(!overlaps(spec.app)) continue;
      const labels=[spec.name,...spec.productIdentity!.confirmations.flatMap(c=>[c.previousName,...c.aliases])];
      requireCondition(!labels.some(label=>label && identityLabel(label)===identityLabel(name)),conflict);
    }
    const graph=readArchitecture(actor);
    const evidence=outcome.citations.map(c=>[c.source.threadId,c.source.analyzed,c.position,c.messageAt,c.text]);
    const digest=fingerprint(["page-feature-v1",projectId,owner,sessionId,graph.digest,input.key,identity,evidence]);
    const node=pageFeatureNode(projectId,identity,owner.userId,new Date().toISOString(),graph.digest);
    if(writing){
      requireCondition(input.digest===digest,conflict);
      await tx.buildNode.create({data:{id:node.id,projectId,revision:1,spec:json(node.spec)}});
    }
    await check();
    if(!pageFeaturesEnabled()) throw new BuildForbidden();
    return {...identity,digest,id:node.id};
  },{isolationLevel:writing?"ReadCommitted":"RepeatableRead",timeout:8000});
}
