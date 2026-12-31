import { z } from "zod";
import {externalRoot} from "../../lib/build/thread-identity";
import { threadSnapshot, type LookupCheck } from "../../lib/build/tracked-threads";

const pageSchema=z.object({
  projectId:z.string(),nextCursor:z.number().int().nonnegative().nullable(),
  threads:z.array(z.object({threadId:z.string()}).passthrough()).max(100)
});
const metadata=z.object({
  projectId:z.string(),threadId:z.string(),link:z.string(),title:z.string(),
  createdBy:z.enum(["user","agent"]),parentThreadId:z.null(),archived:z.literal(false),
  latestRunId:z.string().nullish(),updatedAt:z.string(),runCount:z.number(),pendingRequestCount:z.number(),
  model:z.string(),branch:z.string().nullable(),status:z.string(),
  readOnly:z.literal(false).nullish(),activeRunId:z.string().nullish(),blockedOnThreadWait:z.boolean().nullish(),
  queuedMessageCount:z.number().int().nonnegative().nullish(),waitingForInput:z.boolean().nullish(),
  pendingBackgroundTasks:z.array(z.unknown()).nullish(),
  settled:z.boolean(),snoozed:z.boolean(),pinned:z.boolean().nullish()
}).passthrough();

type Call=(name:string,args:Record<string,unknown>)=>Promise<unknown>;
const toolItem=z.object({
  itemId:z.string().min(1),sourceThreadId:z.string(),runId:z.string().min(1),
  visibility:z.literal("local"),type:z.literal("dynamic_tool"),title:z.literal("dearbuild context"),
  senderThreadId:z.never().nullish(),subagentId:z.never().nullish(),
  position:z.number().int().nonnegative(),status:z.string(),
});
const reply=toolItem.extend({status:z.literal("completed"),textTruncated:z.literal(false),text:z.string().max(20000)});
const toolData=z.object({
  isError:z.literal(false).optional(),toolName:z.literal("dearbuild.dearbuild_context"),input:z.object({app:z.enum(["estio","substo"])}),
  output:z.tuple([z.object({type:z.literal("text"),text:z.string().min(1)})])
});
const activity=z.object({items:z.array(z.unknown()).max(100),hasMore:z.boolean()});

// Inspect one bounded activity page. Request full text only for matching
// local tool items. A failed or unsupported check must not lose the snapshot.
async function contextCheck(call:Call,t:z.infer<typeof metadata>,page:unknown,deadline:number):Promise<LookupCheck|undefined>{
  if(!t.latestRunId || !t.runCount) return;
  const parsed=activity.safeParse(page);
  if(!parsed.success) return;
  const result:LookupCheck={run:t.runCount,partial:parsed.data.hasMore};
  const items=parsed.data.items.flatMap(raw=>{
    const item=toolItem.safeParse(raw).data;
    return item && item.sourceThreadId===t.threadId && item.runId===t.latestRunId?[item]:[];
  }).sort((a,b)=>b.position-a.position);
  if(items.length>3) result.partial=true;
  for(const item of items.slice(0,3)){
    if(item.status!=="completed"){result.partial=true;continue;}
    if(Date.now()>=deadline){result.partial=true;break;}
    try{
      const detail=z.object({thread:metadata,items:z.tuple([reply])}).parse(await call("t3_thread_read",{
        threadId:t.threadId,itemId:item.itemId,view:"activity",limit:1,runLimit:1,maxCharsPerItem:20000
      }));
      const {thread:now,items:[full]}=detail;
      if(now.projectId!==t.projectId || now.threadId!==t.threadId || now.link!==t.link ||
        now.latestRunId!==t.latestRunId || now.runCount!==t.runCount || now.updatedAt!==t.updatedAt ||
        full.sourceThreadId!==t.threadId || full.runId!==t.latestRunId ||
        full.itemId!==item.itemId || full.position!==item.position) return;
      const {input:{app},output:[{text}]}=toolData.parse(JSON.parse(full.text));
      const noSubject=text.startsWith("No confirmed subject match. Check approved rules before changing behavior. Match status: ");
      const block=/\n<dearbuild-evidence>\n([^\n]+)\n<\/dearbuild-evidence>/.exec(text);
      if(block) {
        const evidence=JSON.parse(block[1]);
        if(evidence?.subject?.app!==app || !evidence.subject.id) {result.partial=true;continue;}
      }
      const empty=text.endsWith("\nNo matching shareable thread outcomes. Keep existing constraints.");
      if(!block && !(noSubject && (empty || text.includes("\nPrivate feature outcomes.") ||
        text.includes("\nPrivate thread history.") || text.includes("\nEarlier DearBuild edits included in this release.")))){
        result.partial=true;
        continue;
      }
      result[app]??=noSubject && empty?"empty":"returned";
    }catch{result.partial=true;}
  }
  return result;
}

// Check project membership before the metadata read. Never forward messages.
export async function inspectTrackedThread(projectId:string,id:string,
  call:Call,expectedEnvironment?:string) {
  let cursor:number|null=0;
  const deadline=Date.now()+40000;
  while(cursor!==null && Date.now()<deadline) {
    const data:z.infer<typeof pageSchema>=pageSchema.parse(await call("t3_thread_list",{projectId,limit:100,cursor}));
    if(data.projectId!==projectId) return null;
    const found=data.threads.find(t=>t.threadId===id);
    if(found) {
      const membership=externalRoot(found,id);
      if(found.projectId!==projectId || !membership || (expectedEnvironment && membership.environment!==expectedEnvironment)) return null;
      const page=await call("t3_thread_read",{
        threadId:id,view:"activity",limit:100,runLimit:12,maxCharsPerItem:1
      });
      const {thread:t,recentRuns}=z.object({thread:metadata,recentRuns:z.array(z.object({
        ordinal:z.number().int().positive(),status:z.string().max(40),requestedAt:z.string().datetime({offset:true})
      })).max(12).optional()}).parse(page);
      const link=externalRoot(t,id);
      if(!link || link.environment!==membership.environment || t.threadId!==id || t.projectId!==projectId) return null;
      const stable=t.updatedAt===found.updatedAt && t.status===found.status;
      const context=stable?await contextCheck(call,t,page,deadline):undefined;
      return threadSnapshot.parse({...(context?{context}:{}),environment:link.environment,title:t.title,model:t.model,branch:t.branch,
        ...(recentRuns?{recent:recentRuns.map(r=>({ordinal:r.ordinal,status:r.status,at:r.requestedAt}))}:{}),
        status:t.status,pending:t.pendingRequestCount+(t.queuedMessageCount??0),runs:t.runCount,settled:t.settled,
        waiting:!!(t.waitingForInput || t.blockedOnThreadWait || t.activeRunId ||
          (stable && (found.waitingForInput || found.blockedOnThreadWait))),
        background:t.pendingBackgroundTasks?.length ??
          (stable && Array.isArray(found.pendingBackgroundTasks)?found.pendingBackgroundTasks.length:undefined),
        ...(stable ? {pinned:t.pinned ?? found.pinned ?? undefined,
          pullRequests:found.pullRequestCount ?? undefined} : {}),
        snoozed:t.snoozed,updated:t.updatedAt});
    }
    if(data.nextCursor!==null && data.nextCursor<=cursor) return null;
    cursor=data.nextCursor;
  }
  return null;
}
