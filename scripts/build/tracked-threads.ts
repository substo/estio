import { z } from "zod";
import { parseThreadLink, threadSnapshot } from "../../lib/build/tracked-threads";

const pageSchema=z.object({
  projectId:z.string(),nextCursor:z.number().int().nonnegative().nullable(),
  threads:z.array(z.object({threadId:z.string()}).passthrough()).max(100)
});
const metadata=z.object({
  projectId:z.string(),threadId:z.string(),link:z.string(),title:z.string(),
  createdBy:z.literal("user"),parentThreadId:z.null(),archived:z.literal(false),
  updatedAt:z.string(),runCount:z.number(),pendingRequestCount:z.number(),
  model:z.string(),branch:z.string().nullable(),status:z.string(),
  readOnly:z.literal(false).nullish(),activeRunId:z.string().nullish(),blockedOnThreadWait:z.boolean().nullish(),
  queuedMessageCount:z.number().int().nonnegative().nullish(),waitingForInput:z.boolean().nullish(),
  pendingBackgroundTasks:z.array(z.unknown()).nullish(),
  settled:z.boolean(),snoozed:z.boolean(),pinned:z.boolean().nullish()
});

// Check project membership before the minimum metadata read. Never forward messages.
export async function inspectTrackedThread(projectId:string,id:string,
  call:(name:string,args:Record<string,unknown>)=>Promise<unknown>) {
  let cursor:number|null=0;
  const deadline=Date.now()+40000;
  while(cursor!==null && Date.now()<deadline) {
    const data:z.infer<typeof pageSchema>=pageSchema.parse(await call("t3_thread_list",{projectId,limit:100,cursor}));
    if(data.projectId!==projectId) return null;
    const found=data.threads.find(t=>t.threadId===id);
    if(found) {
      if(found.projectId!==projectId || found.createdBy!=="user" || found.parentThreadId!==null || found.readOnly || found.archived) return null;
      const {thread:t,recentRuns}=z.object({thread:metadata,recentRuns:z.array(z.object({
        ordinal:z.number().int().positive(),status:z.string().max(40),requestedAt:z.string().datetime({offset:true})
      })).max(12).optional()}).parse(await call("t3_thread_read",{
        threadId:id,view:"messages",limit:1,runLimit:12,maxCharsPerItem:1
      }));
      const link=parseThreadLink(t.link);
      if(!link || link.threadId!==id || t.threadId!==id || t.projectId!==projectId) return null;
      const stable=t.updatedAt===found.updatedAt && t.status===found.status;
      return threadSnapshot.parse({environment:link.environment,title:t.title,model:t.model,branch:t.branch,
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
