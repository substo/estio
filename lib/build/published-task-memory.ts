import "server-only";
import {Prisma} from "@prisma/client";
import {confirmedProductSubject} from "./product-identity-store";
import {readPublicationStatus} from "./chat-task-server";
import {publishedTask, type PublishedTask} from "./thread-recall";

type Owner={projectId:string;userId:string;ownerVersion:string;accountVersion:string};
type Entry={id:string;spec:unknown;revision:number;app:"estio"|"substo";threadId:string;at:Date;
  commit:string;what:string;why:string;how:string};

// Rebuild from the edit ledger on each authorized read. No title matching,
// question, evidence block, private notes, model call or second stored copy.
export async function publishedTasks(tx:Prisma.TransactionClient,o:Owner,app?:"estio"|"substo"){
  const rows=await tx.$queryRaw<Entry[]>`
    SELECT n.id,n.spec,n.revision,t.app,t."threadId",t.created AS at,t.workflow->>'head' AS commit,
      t.workflow#>>'{result,what}' AS what,t.workflow#>>'{result,why}' AS why,t.workflow#>>'{result,how}' AS how
    FROM "BuildChatTurn" t JOIN "BuildNode" n ON n."projectId"=t."projectId"
      AND n.id=t."productId" AND n.revision=t.revision
    WHERE t."projectId"=${o.projectId} AND t."userId"=${o.userId} AND t."ownerVersion"=${o.ownerVersion}::uuid
      AND t."accountVersion"=${o.accountVersion} AND t.status='answered'
      AND t.workflow @> '{"stage":"implement","result":{"ok":true}}'::jsonb
      ${app?Prisma.sql`AND t.app=${app}`:Prisma.empty}
    ORDER BY t.created DESC,t.ordinal DESC,t.id LIMIT 128`;
  if(!rows.length) return [];
  const release=await readPublicationStatus();
  const results:PublishedTask[]=[];
  const seen=new Set<string>();
  for(const row of rows) {
    if(!release.wasPublished(row.commit) || release.included(row.commit)!=="yes") continue;
    const key=[row.app,row.threadId,row.id].join("/");
    if(seen.has(key)) continue;
    seen.add(key);
    let subject;
    try{subject=confirmedProductSubject(o.projectId,row);}catch{continue;}
    if(subject.app!=="both" && subject.app!==row.app) continue;
    const task=publishedTask.safeParse({app:row.app,feature:subject.name,area:subject.primaryArea,
      id:row.id,revision:row.revision,at:row.at.toISOString(),commit:row.commit.slice(0,12),
      what:row.what,why:row.why,how:row.how});
    if(task.success) results.push(task.data);
  }
  return results;
}
