import { boundMode, taskMode, type BoundMode } from "./chat-access";
import { verifySelection } from "./chat-task-bridge";
import { routes, type Route } from "../../lib/build/chat-task";
import { z } from "zod";

type Call = (tool:string, args:Record<string,unknown>)=>Promise<unknown>;
type Target = BoundMode & {projectId:string; thread:string; branch:string; checkout:string; model:string};

// Use only after binding a single child to this project, task and checkout.
// Check the selected settings without changing them. The run separately
// reports the executed model, but cannot prove actual reasoning effort.
export async function verifyChildSelection(target:Target, call:Call, thread:string, route:Route) {
  if (routes[route][0]!==target.model || thread===target.thread) throw Error("Unexpected delegated model or thread");
  await verifySelection(call,thread,route,false,boundMode(target));
}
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
  providerInstanceId:z.literal("codex"),runtimeMode:taskMode,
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
// as evidence that the reviewer was fresh. A nested thread may appear on
// an earlier page than its parent. Never fetch its messages.
export { children as taskChildren };
async function children(target:Target, call:Call) {
  let cursor:number|null=0;
  let total:number|undefined;
  const found=new Map<string,unknown>();
  let parent:unknown;
  const parents=new Set<string>();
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
      if(row.threadId===target.thread) parent=row;
      if(row.parentThreadId) parents.add(row.parentThreadId);
      if(row.parentThreadId===target.thread) found.set(row.threadId,row);
    }
    if(data.nextCursor!==null && data.nextCursor<=cursor) throw Error();
    cursor=data.nextCursor;
  }
  if(cursor!==null || (total!==undefined && seen.size!==total) || !seen.has(target.thread)) throw Error();
  return {found,parents,parent};
}

export async function delegationBaseline(target:Target,call:Call) {
  return children(target,call).then(({found})=>[...found.keys()],()=>null);
}

// A waiting child is not completion evidence. Only inspect a child the
// current parent is explicitly awaiting, with no competing parent request.
const supervisor=z.object({
  thread:z.object({
    projectId:id,threadId:id,parentThreadId:z.null(),activeRunId:id,latestRunId:id,runCount:z.number().int(),
    providerInstanceId:z.literal("codex"),runtimeMode:taskMode,interactionMode:z.literal("default"),
    model:id,branch:z.string(),worktreePath:z.string(),status:z.enum(["waiting","running"]),
    archived:z.literal(false),settled:z.literal(false),snoozed:z.literal(false),readOnly:z.never().nullish(),
    pendingRequestCount:z.literal(0),pendingQuestionRequestIds:z.tuple([]).nullish(),
    pendingBackgroundTasks:z.tuple([z.object({kind:z.literal("subagent"),childThreadId:id,taskId:id,awaited:z.literal(true)})]),
  }),
  recentRuns:z.tuple([z.object({runId:id,model:id,providerInstanceId:z.literal("codex"),
    status:z.enum(["running","waiting"]),requestedAt:stamp,completedAt:z.null()})]),
});
const waitingChild=assigned.extend({
  status:z.literal("waiting"),waitingForInput:z.literal(true).nullish(),interactionMode:z.literal("default"),
  settled:z.literal(false),snoozed:z.literal(false),readOnly:z.literal(true).nullish(),
});
const runningChild=waitingChild.extend({status:z.literal("running"),waitingForInput:z.boolean().nullish()});
const childWithInput=z.union([waitingChild,runningChild]);
const activeChildInput=z.object({
  thread:runningChild.extend({
    worktreePath:z.string(),branch:z.string(),runCount:z.literal(1),activeRunId:id,
    pendingRequestCount:z.number().int().positive(),archived:z.literal(false),
    pendingQuestionRequestIds:z.unknown(),
  }),
  recentRuns:z.tuple([executed.extend({status:z.literal("running"),completedAt:z.null(),executedModel:id.nullish()})]),
});

export async function waitingDelegate(target:Target & {run:string;count:number},call:Call,baseline:string[]) {
  const {thread:p,recentRuns:[span]}=supervisor.parse(await call("t3_thread_read",{
    threadId:target.thread,view:"messages",limit:1,runLimit:1,maxCharsPerItem:1,
  }));
  if(p.runtimeMode!==boundMode(target) || p.threadId!==target.thread || p.projectId!==target.projectId || p.activeRunId!==target.run ||
      p.latestRunId!==target.run || p.runCount!==target.count || p.branch!==target.branch ||
      p.worktreePath!==target.checkout || p.model!==target.model || span.runId!==target.run ||
      span.model!==target.model) return;
  const [{childThreadId,taskId}]=p.pendingBackgroundTasks;
  if(childThreadId===target.thread || baseline.includes(childThreadId)) return;
  const {found:current,parents}=await children(target,call);
  if(parents.has(childThreadId) || current.size!==baseline.length+1 || new Set(baseline).size!==baseline.length ||
    !baseline.every(key=>current.has(key))) return;
  const row=childWithInput.parse(current.get(childThreadId));
  if(row.runtimeMode!==boundMode(target) || row.model!==target.model || row.createdAt<span.requestedAt || row.latestRunId===target.run) return;
  let noticeOnly=false;
  if(row.status==="running") {
    // The list alone cannot prove that a running child needs input.
    const {thread:c,recentRuns:[r]}=activeChildInput.parse(await call("t3_thread_read",{
      threadId:childThreadId,view:"messages",limit:1,runLimit:1,maxCharsPerItem:1,
    }));
    if(c.runtimeMode!==boundMode(target) || c.projectId!==target.projectId || c.threadId!==childThreadId || c.parentThreadId!==target.thread ||
      c.createdAt!==row.createdAt || c.worktreePath!==target.checkout || c.branch!==target.branch ||
      c.activeRunId!==row.latestRunId || c.latestRunId!==row.latestRunId || r.runId!==row.latestRunId ||
      r.requestedAt<c.createdAt || c.model!==target.model || r.model!==target.model ||
      (r.executedModel!=null && r.executedModel!==target.model)) return;
    const ids=z.array(id).max(256).safeParse(c.pendingQuestionRequestIds);
    noticeOnly=c.readOnly===true || !ids.success || ids.data.length!==c.pendingRequestCount ||
      new Set(ids.data).size!==ids.data.length;
  }
  return {thread:childThreadId,run:row.latestRunId,taskId,createdAt:row.createdAt,readOnly:row.readOnly===true,
    ...(noticeOnly?{noticeOnly:true}:{})};
}

export async function watchDelegation(target:Target & {route:Route},call:Call,baseline?:string[]|null,
  record?:(child:{thread:string;run:string;model:string;parent:string})=>void) {
  const ids = baseline === undefined ? await delegationBaseline(target,call) : baseline;
  const prior = ids && new Set(ids);
  return async (run:string):Promise<"confirmed"|"unconfirmed">=>{
    if(!prior) return "unconfirmed";
    try {
      const {found:current,parents}=await children(target,call);
      const added=[...current].filter(([key])=>!prior.has(key));
      if(added.length!==1 || prior.size+1!==current.size || parents.has(added[0][0])) return "unconfirmed";
      const listed=assigned.parse(added[0][1]);
      if(listed.runtimeMode!==boundMode(target) || listed.model!==target.model || listed.threadId===target.thread || listed.latestRunId===run) return "unconfirmed";
      // Do not request a child result until its exact project and parent are
      // confirmed. Discard all message contents and never copy any IDs to web.
      const read=(threadId:string)=>call("t3_thread_read",{threadId,view:"messages",limit:1,runLimit:1,maxCharsPerItem:1});
      const result=child.parse(await read(listed.threadId));
      const t=result.thread, r=result.recentRuns[0];
      if(t.runtimeMode!==boundMode(target) || t.threadId!==listed.threadId || t.projectId!==target.projectId || t.parentThreadId!==target.thread ||
        t.createdAt!==listed.createdAt || t.latestRunId!==listed.latestRunId || t.model!==target.model ||
        t.branch!==target.branch || t.worktreePath!==target.checkout || r.runId!==t.latestRunId ||
        r.model!==target.model || r.executedModel!==target.model) return "unconfirmed";
      await verifyChildSelection(target,call,t.threadId,target.route);
      const parent=z.object({
        thread:z.object({...settledWork,threadId:id,projectId:id,latestRunId:id,activeRunId:z.null(),status:z.literal("completed")}),
        recentRuns:z.tuple([executed.omit({executedModel:true})])
      }).parse(await read(target.thread));
      const p=parent.thread, span=parent.recentRuns[0];
      if(p.threadId!==target.thread || p.projectId!==target.projectId || p.latestRunId!==run ||
        span.runId!==run || span.model!==target.model ||
        !(span.requestedAt<=t.createdAt && t.createdAt<=r.requestedAt &&
          r.requestedAt<=r.completedAt && r.completedAt<=span.completedAt)) return "unconfirmed";
      record?.({thread:t.threadId,run:r.runId,model:t.model,parent:target.thread});
      return "confirmed";
    } catch { return "unconfirmed"; }
  };
}
