import { z } from "zod";

type Call = (tool:string, args:Record<string,unknown>)=>Promise<unknown>;
type Target = {projectId:string; thread:string; branch:string; checkout:string; model:string};
const id=z.string().min(1).max(500).regex(/^[^\s\x00-\x1f]+$/);
const stamp=z.string().datetime({offset:true}).transform(s=>Date.parse(s));
const page=z.object({
  threads:z.array(z.object({threadId:id,parentThreadId:id.nullable()}).passthrough()).max(100),
  total:z.number().int().nonnegative().optional(),
  nextCursor:z.number().int().positive().nullable()
});
// T3 omits these fields on older linked environments. Never accept a
// completed status over an explicit wait or outstanding background work.
export const settledWork = {
  pendingBackgroundTasks: z.tuple([]).optional(),
  blockedOnThreadWait: z.literal(false).optional(),
};
const assigned=z.object({
  ...settledWork,
  projectId:id,threadId:id,parentThreadId:id,relationshipToParent:z.literal("subagent"),
  providerInstanceId:z.literal("codex"),runtimeMode:z.literal("approval-required"),
  createdBy:z.literal("agent"),createdAt:stamp, model:id, status:z.literal("completed"),
  latestRunId:id,waitingForInput:z.literal(false).nullish(),
});
const executed=z.object({
  runId:id,model:id,executedModel:id,providerInstanceId:z.literal("codex"),
  status:z.literal("completed"),requestedAt:stamp,completedAt:stamp,
});
const child=z.object({
  thread:assigned.extend({
    worktreePath:z.string(),branch:z.string(),runCount:z.literal(1),activeRunId:z.null(),
    pendingRequestCount:z.literal(0),archived:z.literal(false)
  }),
  recentRuns:z.tuple([executed]),
});

// Use an exhaustive project list. Never interpret a partial or unstable page
// as evidence that the reviewer was fresh. Retain only direct child metadata.
async function children(target:Target, call:Call) {
  let cursor:number|null=0;
  let total:number|undefined;
  const found=new Map<string,unknown>();
  const seen=new Set<string>();
  for (let i=0; i<20 && cursor!==null; i++) {
    const data:z.infer<typeof page>=page.parse(await call("t3_thread_list",{
      projectId:target.projectId, includeSubagents:true, limit:100, cursor,
    }));
    if (i===0) total=data.total;
    if (data.total!==total) throw Error();
    for (const row of data.threads) {
      if(seen.has(row.threadId) || row.projectId!==target.projectId) throw Error();
      seen.add(row.threadId);
      if(row.parentThreadId===target.thread) found.set(row.threadId,row);
    }
    if(data.nextCursor!==null && data.nextCursor<=cursor) throw Error();
    cursor=data.nextCursor;
  }
  if(cursor!==null || (total!==undefined && seen.size!==total) || !seen.has(target.thread)) throw Error();
  return found;
}

export async function delegationBaseline(target:Target,call:Call) {
  return children(target,call).then(rows=>[...rows.keys()],()=>null);
}

export async function watchDelegation(target:Target,call:Call,baseline?:string[]|null) {
  const ids = baseline === undefined ? await delegationBaseline(target,call) : baseline;
  const prior = ids && new Set(ids);
  return async (run:string):Promise<"confirmed"|"unconfirmed">=>{
    if(!prior) return "unconfirmed";
    try {
      const current=await children(target,call);
      const added=[...current].filter(([key])=>!prior.has(key));
      if(added.length!==1 || prior.size+1!==current.size) return "unconfirmed";
      const listed=assigned.parse(added[0][1]);
      if(listed.model!==target.model || listed.threadId===target.thread || listed.latestRunId===run) return "unconfirmed";
      // Do not request a child result until its exact project and parent are
      // confirmed. Discard all message contents and never copy any IDs to web.
      const read=(threadId:string)=>call("t3_thread_read",{threadId,view:"messages",limit:1,runLimit:1,maxCharsPerItem:1});
      const result=child.parse(await read(listed.threadId));
      const t=result.thread, r=result.recentRuns[0];
      if(t.threadId!==listed.threadId || t.projectId!==target.projectId || t.parentThreadId!==target.thread ||
        t.createdAt!==listed.createdAt || t.latestRunId!==listed.latestRunId || t.model!==target.model ||
        t.branch!==target.branch || t.worktreePath!==target.checkout || r.runId!==t.latestRunId ||
        r.model!==target.model || r.executedModel!==target.model) return "unconfirmed";
      const parent=z.object({
        thread:z.object({...settledWork,threadId:id,projectId:id,latestRunId:id,activeRunId:z.null(),status:z.literal("completed")}),
        recentRuns:z.tuple([executed.omit({executedModel:true})])
      }).parse(await read(target.thread));
      const p=parent.thread, span=parent.recentRuns[0];
      if(p.threadId!==target.thread || p.projectId!==target.projectId || p.latestRunId!==run ||
        span.runId!==run || span.model!==target.model ||
        !(span.requestedAt<=t.createdAt && t.createdAt<=r.requestedAt &&
          r.requestedAt<=r.completedAt && r.completedAt<=span.completedAt)) return "unconfirmed";
      return "confirmed";
    } catch { return "unconfirmed"; }
  };
}
