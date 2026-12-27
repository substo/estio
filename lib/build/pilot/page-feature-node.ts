import {createHash} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import {nodeSpec} from "../contract";
import type {PageIdentity} from "./page-feature-api";

export const fingerprint=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function pageFeatureNode(project:string,identity:PageIdentity,actorId:string,at:string,revision:string){
  const {name,app,area,page}=identity;
  const purpose=name+" on "+page;
  const observed="Page listed in App architecture. Behavior unverified.";
  const spec=nodeSpec.parse({
    name,app,route:page,product:area==="CRM"?"crm":area==="Studio"?"studio":"shared",
    kind:"feature",purpose,intent:purpose,observed,journey:observed,
    sourceRefs:[page],sourceRevision:revision,freshness:"unknown",checks:[],
    naming:"owner",coverage:"confirmed",
    productIdentity:{version:1,primaryArea:area,confirmations:[{revision:1,actorId,at,aliases:[],priorKeys:[]}]},
  });
  // Keep the public subject ID distinct from 64-character credential shapes.
  return {id:"page-feature-"+app+"-"+fingerprint([project,area,name,page]).slice(0,32),spec};
}

// Keep the catalog integrity check strict for unrelated extra rows.
export function isPageFeature(row:{id:string;projectId:string;revision:number;spec:unknown},actorId:string){
  if(row.revision!==1 || !row.id.startsWith("page-feature-")) return false;
  const data=nodeSpec.safeParse(row.spec);
  if(!data.success) return false;
  const {productIdentity:identity,route,name,app,sourceRevision}=data.data;
  if(!identity || !route || !/^[a-f0-9]{64}$/.test(sourceRevision)) return false;
  const expected=pageFeatureNode(row.projectId,{area:identity.primaryArea,page:route,app,name},
    actorId,identity.confirmations[0].at,sourceRevision);
  return row.id===expected.id && isDeepStrictEqual(row.spec,expected.spec);
}
