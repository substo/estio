import {queueClear} from "./deployment-queue";
import path from "node:path";
import { z } from "zod";
import { isDeepStrictEqual } from "node:util";
import { readPrivateJson } from "../../lib/build/worker-storage";
import { taskBranch } from "../../lib/build/chat-task";
import { reopenJob, settlementJob, type RelayRequest } from "../../lib/build/owner-chat-protocol";
import type { SettlementHold } from "../../lib/build/owner-chat-api";
import { taskMode } from "./chat-access";
import { settledWork, taskChildren } from "./chat-delegation";

type Call=(tool:string,args:Record<string,unknown>)=>Promise<unknown>;
type Relay=(request:RelayRequest)=>Promise<unknown>;
type Config={directory:string;projectId:string;checkout:string;root:string;fullAccess?:boolean};
const id=z.string().min(1).max(500).regex(/^[^\s\x00-\x1f]+$/);
const binding=z.object({
  runtimeMode:taskMode.default("approval-required"),task:z.literal(true),thread:id,run:id,branch:id,
  checkout:z.string(),binding:z.string().optional(),count:z.number().int().positive(),model:id,setup:z.never().optional(),
});
const child=z.object({thread:id,run:id,parent:id,model:id});
// T3 can omit pins, waits and background activity from t3_thread_read.
// The exhaustive inventory must positively establish all four signals.
const listed=z.object({
  threadId:id,parentThreadId:id.nullable(),latestRunId:id,settled:z.boolean(),
  status:z.enum(["completed","interrupted","cancelled"]),snoozed:z.literal(false),
  pinned:z.literal(false),waitingForInput:z.literal(false),blockedOnThreadWait:z.literal(false),
  pendingBackgroundTasks:z.tuple([]),
});
// This schema can only explain a refusal. It must never authorize a write.
// Attribute a hold only to an exact thread, parent and recorded run.
const protectedRow = z.object({
  threadId:id,parentThreadId:id.nullable(),latestRunId:id,settled:z.literal(false),
  pinned:z.boolean(),snoozed:z.boolean(),waitingForInput:z.boolean(),
  blockedOnThreadWait:z.boolean(),pendingBackgroundTasks:z.array(z.unknown()),
});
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
type Reopen={open:(threadId:string)=>Promise<void>; binding:(checkout:string,branch:string)=>string};
export async function settleClosedTask(config:Config,call:Call,relay:Relay,settle:(threadId:string)=>Promise<void>,reopen?:Reopen) {
  const started=Date.now();
  const job=z.union([settlementJob,reopenJob]).nullable().parse(
    await relay({action:"settle-next",...(reopen?{allowReopen:true}:{})}));
  if(!job) return;
  const {access,stopped}=job;
  const {conversation,id,claim}=job;
  const ticket={conversation,id,claim};
  let settled=false;
  const opening="reopen" in job;
  let open=false;
  let hold: SettlementHold | undefined;
  try {
    check(opening || queueClear(job.thread));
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
    const members=[...children,local];
    const done=new Set<string>();
    async function family() {
      const {found,parents,parent}=await taskChildren(target,call);
      check(found.size===children.length && children.every(c=>c.parent===local.thread && c.thread!==local.thread &&
        found.has(c.thread) && !parents.has(c.thread)));
      const inventory=new Map<string,z.infer<typeof listed>>();
      for (const item of members) {
        const root=item===local;
        const source = root ? parent : found.get(item.thread);
        const parsed = listed.safeParse(source);
        if (!parsed.success) {
          const protectedThread = protectedRow.safeParse(source);
          if (protectedThread.success) {
            const row = protectedThread.data;
            if (row.threadId===item.thread && row.latestRunId===item.run &&
                row.parentThreadId===(root?null:local.thread) && !done.has(item.thread)) {
              if (row.pinned) hold="pinned";
              else if (row.snoozed) hold="snoozed";
              else if (row.waitingForInput) hold="waiting";
              else if (row.blockedOnThreadWait || row.pendingBackgroundTasks.length) hold="busy";
            }
          }
          throw Error("T3 task settlement needs review");
        }
        const row=parsed.data;
        check(row.threadId===item.thread && row.latestRunId===item.run &&
          row.parentThreadId===(root?null:local.thread) &&
          (root && stopped?row.status!=="completed":row.status==="completed") &&
          (!done.has(item.thread) || row.settled));
        inventory.set(item.thread,row);
      }
      return inventory;
    }
    async function state(item:typeof local|typeof children[number],inventory?:Awaited<ReturnType<typeof family>>) {
      const {thread:t,recentRuns:[r]}=idle.parse(await call("t3_thread_read",{
        threadId:item.thread,view:"messages",limit:1,runLimit:1,maxCharsPerItem:1,
      }));
      const root=item===local;
      if(inventory) {
        const row=inventory.get(item.thread);
        check(row && row.status===t.status && row.settled===t.settled);
      }
      check(t.threadId===item.thread && t.latestRunId===item.run && r.runId===item.run && t.status===r.status &&
        t.projectId===config.projectId && t.branch===branch && t.worktreePath===local.checkout &&
        t.runtimeMode===access && t.model===item.model && r.model===item.model &&
        (r.executedModel==null || r.executedModel===item.model) &&
        t.runCount===(root?local.count:1) && (root && stopped?t.status!=="completed":t.status==="completed") &&
        (root?t.parentThreadId===null && !t.relationshipToParent:
          t.parentThreadId===local.thread && t.relationshipToParent==="subagent" && t.createdBy==="agent"));
      return t.settled;
    }
    const initial=await family();
    for(const item of members) await state(item,initial);
    if(opening) {
      // Only a new, explicit owner request may reopen the original parent.
      // Never undo a child settlement, start a run or resend a stopped prompt.
      check(reopen && local.binding && local.binding===reopen.binding(local.checkout,branch));
      const inventory=await family();
      check(isDeepStrictEqual(job,reopenJob.parse(await relay({action:"reopen-check",...ticket}))));
      if(await state(local,inventory)) {
        check(Date.now()-started<90_000 && local.binding===reopen.binding(local.checkout,branch));
        await reopen.open(local.thread).catch(()=>undefined);
      }
      const final=await family();
      for(const item of members) {
        const current=await state(item,final);
        check(item===local ? !current : current===initial.get(item.thread)?.settled);
      }
      open=true;
    } else {
      // T3 organization takes a thread ID only. Minimize the race and detect
      // intervening work afterwards. Never send an inverse operation or retry.
      for(const item of members) {
        const inventory=await family();
        check(isDeepStrictEqual(job,settlementJob.parse(await relay({action:"settle-check",...ticket}))));
        if(item!==local) await state(local,inventory);
        if(!await state(item,inventory)) {
          check(Date.now()-started<90_000 && queueClear(job.thread));
          await settle(item.thread).catch(()=>undefined);
          check(await state(item));
        }
        done.add(item.thread);
      }
      const final=await family();
      for(const item of members) check(await state(item,final));
      settled=true;
    }
  } catch { /* Leave the task result alone and surface a separate review. */ }
  if(opening) {
    await relay({action:"reopen-result",...ticket,open});
    return;
  }
  await relay({action:"settle-result",...ticket,settled,...(hold && !settled ? {hold} : {})});
}
