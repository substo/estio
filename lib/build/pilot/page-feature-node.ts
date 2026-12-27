import {createHash} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import {nodeSpec} from "../contract";
import type {PageIdentity} from "./page-feature-api";
import type {Architecture} from "../architecture-api";
import {featureScreen} from "../outcome-architecture";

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
export type PageRow={id:string;projectId:string;revision:number;spec:unknown};
function confirmedPage(row:PageRow,actorId:string):PageIdentity|undefined {
  if(row.revision!==1 || !row.id.startsWith("page-feature-")) return;
  const data=nodeSpec.safeParse(row.spec);
  if(!data.success) return;
  const {productIdentity:identity,route,name,app,sourceRevision}=data.data;
  if(!identity || !route || !/^[a-f0-9]{64}$/.test(sourceRevision)) return;
  const page={area:identity.primaryArea,page:route,app,name};
  const expected=pageFeatureNode(row.projectId,page,actorId,identity.confirmations[0].at,sourceRevision);
  if(row.id===expected.id && isDeepStrictEqual(row.spec,expected.spec)) return page;
}

export function isPageFeature(row:PageRow,actorId:string){
  return !!confirmedPage(row,actorId);
}

// Recheck the exact heading and route against this build. A rename, move
// or duplicate heading must not silently redirect the owner's feature.
export function withPageFeatures(graph:Architecture,projectId:string,userId:string,rows:PageRow[]):Architecture {
  const extra:Architecture["entries"]=[];
  for(const row of rows){
    if(row.projectId!==projectId) continue;
    const identity=confirmedPage(row,userId);
    if(!identity) continue;
    const {app,name,area,page}=identity;
    const screen=featureScreen(graph,app==="both"?undefined:app,name,[page],[]);
    if(screen) extra.push({id:row.id,app,name,area,files:[screen.file]});
  }
  return extra.length?{...graph,entries:[...graph.entries,...extra]}:graph;
}
