import "server-only";
import type {Prisma} from "@prisma/client";
import {nodeSpec} from "./contract";
import {maxCandidates} from "./subject-briefing";
import {binding,identityLabel} from "./thread-recall";
import type {ExtractedOutcome} from "./thread-knowledge";

type Report=Pick<ExtractedOutcome,"featureId"|"area"|"feature"|"edition">;
type Scope="project"|"estio"|"substo";
type Row={id:string;spec:unknown;revision:number};
type RecordLink=NonNullable<ReturnType<typeof binding.parse>>;

// Read once with the same project and owner snapshot as the evidence. Never
// change raw analysis or approve an identity. A current name, an owner alias
// and an earlier confirmed name must all resolve to one eligible ID.
export async function recallProducts(tx:Prisma.TransactionClient,projectId:string,edition?:"estio"|"substo"){
  const rows=await tx.$queryRaw<Row[]>`
    SELECT id, spec, revision FROM "BuildNode"
    WHERE "projectId"=${projectId} AND spec->>'kind'='feature' AND spec ? 'productIdentity'
    LIMIT ${maxCandidates+1}`;
  if(rows.length>maxCandidates) throw Error("Product identity limit exceeded");
  const byId=new Map<string,RecordLink>();
  const byLabel=new Map<string,RecordLink[]>();
  const key=(area:string,label:string)=>JSON.stringify([identityLabel(area),identityLabel(label)]);
  for(const row of rows){
    const spec=nodeSpec.parse(row.spec);
    const confirmed=spec.productIdentity;
    if(!confirmed || confirmed.confirmations.at(-1)!.revision>row.revision) throw Error("Invalid product revision");
    const link=binding.parse({id:row.id,area:confirmed.primaryArea,name:spec.name,app:spec.app})!;
    byId.set(link.id,link);
    const names=[link.name,...confirmed.confirmations.flatMap((c,i)=>[...c.aliases,...(i>0 && c.previousName?[c.previousName]:[])])];
    for(const label of new Set(names.map(n=>key(link.area,n)))){
      const matches=byLabel.get(label)??[];
      matches.push(link);
      byLabel.set(label,matches);
    }
  }
  return <T extends Report>(item:T,source:Scope)=>{
    const scope=source!=="project"?source:item.edition;
    const eligible=(record:RecordLink)=>record.app==="both" ||
      (record.app===scope && (!edition || edition===scope));
    const exact=item.featureId && byId.get(item.featureId);
    const matches=exact?[exact]:(item.featureId?[]:byLabel.get(key(item.area,item.feature))??[]);
    const candidates=matches.filter(eligible);
    const record=candidates.length===1?candidates[0]:undefined;
    // Authorized owners can see every product name. Prompt safety is applied
    // separately to the complete outcome, including the resolved display name.
    return {...item,binding:record??null};
  };
}
