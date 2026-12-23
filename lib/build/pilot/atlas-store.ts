import "server-only";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { isDeepStrictEqual } from "node:util";
import db from "../../db";
import { previewAtlasInventory } from "../atlas-preview";
import { adminProject, BuildForbidden, projectIdOf, type BuildAdmin } from "../project-access";
import { activeOwnerSession } from "../review-note-history";
import { lockBuildLedger, requireCondition } from "../store";
import { atlasReview, observation, type AtlasRequest, type AtlasReview } from "./atlas-api";
import { atlasEnabled } from "./setup-gate";
import { checkSetupOwner } from "./setup-store";

const digest=(bytes:string|Buffer)=>createHash("sha256").update(bytes).digest("hex");
const config=()=>({
  path:process.env.DEARBUILD_ATLAS_PACKAGE,hash:process.env.DEARBUILD_ATLAS_SHA256,
  head:process.env.DEARBUILD_ATLAS_REVISION,
});

// The operator pins the exact private artifact out of band. Browser data cannot
// select a path, supply a scan or change the project's repository binding.
async function batch({path,hash,head}:ReturnType<typeof config>) {
  if(!path && !hash && !head) return null;
  if(!path || !isAbsolute(path) || !hash || !/^[a-f0-9]{64}$/.test(hash) || !head) throw new Error();
  const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try {
    const stat=await file.stat();
    if(!stat.isFile() || stat.size>8*1024*1024 || stat.mode&0o022) throw new Error();
    const bytes=Buffer.alloc(stat.size);
    if((await file.read(bytes)).bytesRead!==stat.size || digest(bytes)!==hash) throw new Error();
    const data=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
    if(JSON.stringify(data)+"\n"!==bytes.toString("utf8")) throw new Error();
    const result=previewAtlasInventory(data);
    if(result.scanRevision!==head || Date.parse(result.asOf)>Date.now()) throw new Error();
    return {hash,result};
  } finally { await file.close(); }
}

export async function reviewAtlas(input:AtlasRequest,actor:BuildAdmin,check:()=>Promise<void>) {
  if(!atlasEnabled()) throw new BuildForbidden();
  const projectId=projectIdOf(adminProject(actor,"read"));
  const writing=input.action==="import-atlas";
  const pin=config();
  const available=await batch(pin);
  const {sessionId}=await activeOwnerSession();
  return db.$transaction(async tx=>{
    if(writing) await lockBuildLedger(tx);
    const owner=await checkSetupOwner(tx,actor,projectId,writing);
    const repo=await tx.$queryRaw<{id:string}[]>`SELECT id FROM public."BuildRepository" WHERE "projectId"=${projectId}
      AND id='estio-repository' AND identity='github.com/substo/estio' FOR SHARE`;
    requireCondition(repo.length===1,"Repository changed");
    const rows=await tx.buildAtlasObservation.findMany({where:{projectId},orderBy:{sourceId:"asc"},take:501});
    requireCondition(rows.length<=500,"Archive too large");
    const result:AtlasReview={pending:[],withheld:[],saved:[]};
    for(const row of rows) {
      const value=observation.parse(row.observation);
      requireCondition(row.sourceId===value.sourceId,"Invalid observation");
      result.saved.push({observation:value,recordedAt:row.recordedAt.toISOString()});
    }
    const previous=new Map(rows.map(row=>[row.sourceId,row]));
    let confirmed=false;
    if(available) for(const item of available.result.observations) {
      const {sourceId,status,confidence,scanDigest}=item;
      const [old]=item.evidence;
      if(status==="ambiguous" || item.evidence.length!==1 || item.candidates.length>1) {
        result.withheld.push({sourceId,reason:"ambiguous"});
        continue;
      }
      if(!old.revision || !old.analyzedAt || old.ageMs===null || (!old.route && !old.sourcePath)) {
        result.withheld.push({sourceId,reason:"incomplete"});
        continue;
      }
      const match=item.candidates[0];
      const {hash,result:{asOf,scanRevision}}=available;
      const value=observation.parse({
        repositoryId:"estio-repository",sourceId,scanRevision,asOf,status,confidence,scanDigest,
        analyzedAt:old.analyzedAt,sourceRevision:old.revision,ageMs:old.ageMs,route:old.route,
        sourcePath:old.sourcePath,freshness:old.freshness,
        issues:item.pendingReviewReasons.filter(reason=>reason!=="manual-review-required"),
        candidate:match?{sourcePath:match.sourcePath,route:match.route,uncertainImports:match.uncertainImports}:null,
      });
      const fingerprint=digest(JSON.stringify(["atlas-v1",projectId,owner,sessionId,hash,value]));
      const recorded=previous.get(sourceId);
      const same=recorded && recorded.batchDigest===hash && isDeepStrictEqual(recorded.observation,value);
      if(writing && sourceId===input.sourceId) {
        requireCondition(fingerprint===input.fingerprint,"Review changed");
        if(recorded) {
          requireCondition(same && recorded.ownerId===owner.userId,"Source already recorded");
        } else {
          requireCondition(rows.length<500,"Archive full");
          const row=await tx.buildAtlasObservation.create({data:{
            projectId,sourceId,ownerId:owner.userId,batchDigest:hash,observation:value,
          }});
          result.saved.push({observation:value,recordedAt:row.recordedAt.toISOString()});
        }
        confirmed=true;
      } else if(!recorded) result.pending.push({observation:value,fingerprint});
      else if(!same) result.withheld.push({sourceId,reason:"already-recorded"});
    }
    requireCondition(!writing || confirmed,"Unknown selection");
    result.saved.sort((a,b)=>a.observation.sourceId.localeCompare(b.observation.sourceId,"en"));
    await check();
    if(!atlasEnabled() || !isDeepStrictEqual(config(),pin) ||
      !isDeepStrictEqual(await checkSetupOwner(tx,actor,projectId,writing),owner)) throw new BuildForbidden();
    return atlasReview.parse(result);
  },{isolationLevel:"ReadCommitted",timeout:8000});
}
