import path from "node:path";
import { z } from "zod";
import { isDeepStrictEqual } from "node:util";
import { readPrivateJson } from "../../lib/build/worker-storage";
import { taskBranch } from "../../lib/build/chat-task";
import { settlementJob, type RelayRequest } from "../../lib/build/owner-chat-protocol";
import { taskMode } from "./chat-access";
import { settledWork, taskChildren } from "./chat-delegation";

type Call=(tool:string,args:Record<string,unknown>)=>Promise<unknown>;
type Relay=(request:RelayRequest)=>Promise<unknown>;
type Config={directory:string;projectId:string;checkout:string;root:string;fullAccess?:boolean};
const id=z.string().min(1).max(500).regex(/^[^\s\x00-\x1f]+$/);
const binding=z.object({
  runtimeMode:taskMode.default("approval-required"),task:z.literal(true),thread:id,run:id,branch:id,
  checkout:z.string(),count:z.number().int().positive(),model:id,setup:z.never().optional(),
});
const child=z.object({thread:id,run:id,parent:id,model:id});
const idle=z.object({
  thread:z.object({
    ...settledWork,threadId:id,projectId:id,branch:id,worktreePath:z.string(),parentThreadId:id.nullable(),
    latestRunId:id,activeRunId:z.null(),runCount:z.number().int(),model:id,runtimeMode:taskMode,
    providerInstanceId:z.literal("codex"),interactionMode:z.literal("default"),settled:z.boolean(),
    status:z.enum(["completed","interrupted","cancelled"]),archived:z.literal(false),snoozed:z.literal(false),
    pinned:z.literal(false).nullish(),readOnly:z.never().nullish(),waitingForInput:z.literal(false).nullish(),
    pendingRequestCount:z.literal(0),pendingQuestionRequestIds:z.tuple([]).nullish(),queuedMessageCount:z.literal(0).nullish(),
    relationshipToParent:z.literal("subagent").nullish(),createdBy:z.string().optional(),
  }),
  recentRuns:z.tuple([z.object({runId:id,model:id,providerInstanceId:z.literal("codex"),
    status:z.enum(["completed","interrupted","cancelled"]),executedModel:id.nullish()})]),
});
function check(value:unknown):asserts value {
  if(!value) throw Error("T3 task settlement needs review");
}

// Only an idle poll can collect this separate one-use instruction. Every
// destination also needs an independent receipt on this Mac. Never infer
// ownership from a title, an open tab or the project alone.
export async function settleClosedTask(config:Config,call:Call,relay:Relay,settle:(threadId:string)=>Promise<void>) {
  const started=Date.now();
  const job=settlementJob.nullable().parse(await relay({action:"settle-next"}));
  if(!job) return;
  const {access,stopped}=job;
  const {conversation,id,claim}=job;
  const ticket={conversation,id,claim};
  let settled=false;
  try {
    const local=binding.parse(readPrivateJson(path.join(config.directory,
      job.stopped ? id+".stopped.json" : conversation+".json")));
    const branch=taskBranch(conversation);
    check(local.thread===job.thread && local.run===job.run && local.model===job.model && local.count===job.count &&
      local.runtimeMode===job.access && (config.fullAccess || job.access!=="full-access") && local.branch===branch &&
      path.isAbsolute(local.checkout) && local.checkout!==config.root && local.checkout!==config.checkout);
    const target={projectId:config.projectId,branch,checkout:local.checkout,runtimeMode:local.runtimeMode,
      thread:local.thread,model:local.model};
    const children=job.children.map(turn=>child.parse(readPrivateJson(path.join(config.directory,turn+".child.json"))));
    check(new Set(children.map(c=>c.thread)).size===children.length);
    async function family() {
      const {found,parents}=await taskChildren(target,call);
      check(found.size===children.length && children.every(c=>c.parent===local.thread && c.thread!==local.thread &&
        found.has(c.thread) && !parents.has(c.thread)));
    }
    async function state(item:typeof local|typeof children[number]) {
      const {thread:t,recentRuns:[r]}=idle.parse(await call("t3_thread_read",{
        threadId:item.thread,view:"messages",limit:1,runLimit:1,maxCharsPerItem:1,
      }));
      const root=item===local;
      check(t.threadId===item.thread && t.latestRunId===item.run && r.runId===item.run && t.status===r.status &&
        t.projectId===config.projectId && t.branch===branch && t.worktreePath===local.checkout &&
        t.runtimeMode===access && t.model===item.model && r.model===item.model &&
        (r.executedModel==null || r.executedModel===item.model) &&
        t.runCount===(root?local.count:1) && (root && stopped?t.status!=="completed":t.status==="completed") &&
        (root?t.parentThreadId===null && !t.relationshipToParent:
          t.parentThreadId===local.thread && t.relationshipToParent==="subagent" && t.createdBy==="agent"));
      return t.settled;
    }
    await family();
    await state(local);
    for(const c of children) await state(c);
    // T3 organization takes a thread ID only. Minimize the race and detect
    // intervening work afterwards. Never send an inverse operation or retry.
    for(const item of [...children,local]) {
      if(item===local && children.length) await family();
      check(isDeepStrictEqual(job,settlementJob.parse(await relay({action:"settle-check",...ticket}))));
      if(item!==local) await state(local);
      if(!await state(item)) {
        check(Date.now()-started<90_000);
        await settle(item.thread).catch(()=>undefined);
        check(await state(item));
      }
    }
    await family();
    for(const c of children) check(await state(c));
    check(await state(local));
    settled=true;
  } catch { /* Leave the task result alone and surface a separate review. */ }
  await relay({action:"settle-result",...ticket,settled});
}
