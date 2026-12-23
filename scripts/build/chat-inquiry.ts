import { boundMode, taskMode, type BoundMode } from "./chat-access";
import { createHash } from "node:crypto";
import { z } from "zod";
import { inquiryAnswers, inquiryOffer, validAnswers } from "../../lib/build/chat-inquiry";
import type { Route } from "../../lib/build/chat-task";
import { settledWork, verifyChildSelection, waitingDelegate } from "./chat-delegation";

type Call = (tool:string, args:Record<string,unknown>)=>Promise<unknown>;
type Target = BoundMode & {
  thread:string; run:string; model:string; count:number; branch:string;
  checkout:string; projectId:string; turn:string; askOnly?:true;
};
type Delegated = {
  role:"implementation"|"verification"; baseline:string[]; route:Route;
  binding:NonNullable<Awaited<ReturnType<typeof waitingDelegate>>>;
};

const key = z.string().regex(/^[^\s\x00-\x1f]{1,500}$/);
const activeStatus=z.enum(["running","waiting"]);
const activeRun=z.object({
  runId:key,model:key,executedModel:key.nullish(),providerInstanceId:z.literal("codex"),
  status:activeStatus,completedAt:z.null(),
});
const detail = z.object({
  thread:z.object({
    threadId:key, projectId:key, activeRunId:key, latestRunId:key, model:key,
    runtimeMode:taskMode, interactionMode:z.enum(["default","plan"]),
    providerInstanceId:z.literal("codex"), parentThreadId:key.nullable(), status:activeStatus,
    archived:z.literal(false), settled:z.literal(false), snoozed:z.literal(false),
    worktreePath:z.string(), branch:z.string(), runCount:z.number().int(),
    pendingRequestCount:z.number().int().positive(), pendingQuestionRequestIds:z.array(key).min(1).max(256),
    readOnly:z.never().nullish(),
  }),
  recentRuns:z.tuple([activeRun]).optional(),
});
const childDetail=z.object({
  thread:detail.shape.thread.extend({
    ...settledWork,relationshipToParent:z.literal("subagent"),createdBy:z.literal("agent"),
    createdAt:z.string().datetime({offset:true}).transform(s=>Date.parse(s)),runCount:z.literal(1),
  }),
  recentRuns:z.tuple([activeRun.extend({
    requestedAt:z.string().datetime({offset:true}).transform(s=>Date.parse(s)),
  })]),
});
// A supervised run can keep running while commands wait for permission.
// The count alone is only a notice. A form requires a complete, separate
// set of ordinary question IDs in the very same observation.
const activeInput=z.object({
  thread:detail.shape.thread.omit({pendingQuestionRequestIds:true}).extend({
    parentThreadId:z.null(),
  }),
  recentRuns:z.tuple([activeRun]),
});

function activeParent(target:Target,result:unknown) {
  const {thread:t,recentRuns:[run]}=activeInput.parse(result);
  return t.runtimeMode===boundMode(target) && t.threadId===target.thread && t.projectId===target.projectId &&
    t.interactionMode===(target.askOnly?"plan":"default") && t.model===target.model &&
    t.runCount===target.count && t.worktreePath===target.checkout && t.branch===target.branch &&
    t.activeRunId===target.run && t.latestRunId===target.run && run.runId===target.run &&
    run.status===t.status && run.model===target.model && (run.executedModel==null || run.executedModel===target.model);
}

export async function inspectRunningInput(target:Target,call:Call,canAsk:()=>boolean) {
  try {
    const result=await call("t3_thread_read",{
      threadId:target.thread,view:"messages",limit:1,runLimit:1,maxCharsPerItem:1,
    });
    if (!activeParent(target,result)) return;
    return {question:detail.safeParse(result).success && canAsk() ? await inspect(target,call,undefined,result) : undefined};
  } catch {
    // A missed observation must not terminate or re-send an acknowledged run.
    return;
  }
}
const inquiry = z.object({
  requestId:key,
  questions:z.array(z.object({
    id:key.refine(id=>!["__proto__","constructor","prototype"].includes(id)),
    header:z.string(), question:z.string(), multiSelect:z.boolean().optional(),
    required:z.boolean().optional(), allowCustomAnswer:z.boolean().optional(),
    options:z.array(z.object({label:z.string(), description:z.string(), value:z.string().optional()}).strict()).max(8),
  }).strict()).min(1).max(5),
}).strict();
const answerReceipt = z.object({ok:z.literal(true),ref:z.string(),answers:inquiryAnswers}).strict();

// Only user_input is available through t3_pending_request. Never render
// native command permissions, private prompts, previews or credential forms.
async function observe(target:Target, call:Call, child?:Delegated, initial?:unknown) {
  const threadId=child?.binding.thread ?? target.thread;
  const result=initial ?? await call("t3_thread_read",{
    threadId, view:"messages", limit:1, runLimit:1, maxCharsPerItem:1,
  });
  const {thread:t,recentRuns}=detail.parse(result);
  const run=child?.binding.run ?? target.run;
  if (t.runtimeMode!==boundMode(target) || t.interactionMode!==(target.askOnly ? "plan" : "default") || t.threadId!==threadId || t.projectId!==target.projectId || t.activeRunId!==run ||
      t.latestRunId!==run || t.model!==target.model || t.parentThreadId!==(child?target.thread:null) || t.runCount!==(child?1:target.count) ||
      t.worktreePath!==target.checkout || t.branch!==target.branch) return;
  if(child) {
    const {thread,recentRuns:[span]}=childDetail.parse(result);
    if(target.askOnly || thread.createdAt!==child.binding.createdAt || span.status!==thread.status || span.requestedAt<thread.createdAt ||
      span.runId!==run || span.model!==target.model || (span.executedModel!=null && span.executedModel!==target.model)) return;
  } else if (t.status==="running" || recentRuns) {
    // Older waiting threads can omit run metadata. Never ignore a conflicting
    // run when the request moves from running to waiting between heartbeats.
    if (!activeParent(target,result)) return;
  }
  // The pending list can be reordered between heartbeats. Keep one stable
  // request until it clears. Do not mix in permissions or skip a form that
  // may already have received an answer. The receipt binds to this ID only.
  const ids=t.pendingQuestionRequestIds;
  if (ids.length!==t.pendingRequestCount || new Set(ids).size!==ids.length) return;
  if (child) await verifyChildSelection(target,call,threadId,child.route);
  const [requestId]=[...ids].sort();
  const entry=inquiry.parse(await call("t3_pending_request",{action:"read",threadId,requestId}));
  if(entry.requestId!==requestId || new Set(entry.questions.map(q=>q.id)).size!==entry.questions.length) return;
  for (const q of entry.questions) {
    const values=q.options.map(o=>o.value ?? o.label.trim());
    if (values.some(v=>!v.trim()) || new Set(values).size!==values.length) return;
  }
  const source=child ? (child.role==="implementation"?"Implementation subagent":"Independent reviewer")+" asks\n" : "";
  const fields=entry.questions.map(q=>({
    title:q.header, question:source+q.question, multiple:q.multiSelect===true, custom:q.allowCustomAnswer!==false,
    options:q.options.map(({label,description})=>({label,description})),
  }));
  const text=JSON.stringify(fields);
  if (Buffer.byteLength(text)>14000 ||
      /password|passphrase|api[ _-]?key|private[ _-]?key|secret|access token|one.time code|allow once|approve (?:this )?command|authorization:|bearer |\/Users\//i.test(text)) return;
  // Keep the exact pre-upgrade order used in the Mac's attempted-answer
  // ledger, even if a caller builds the same object in another order.
  const {turn,thread,model,count,askOnly,checkout,branch,projectId}=target;
  const identity={turn,thread,run:target.run,model,count,askOnly,checkout,branch,projectId,
    ...(target.runtimeMode==="full-access" ? {runtimeMode:target.runtimeMode} : {})};
  const ref=createHash("sha256").update(JSON.stringify(child?
    [identity,entry,child.role,child.binding]:[identity,entry])).digest("hex");
  return {entry,offer:inquiryOffer.parse({ref,fields})};
}

export async function inspectInquiry(target:Target,call:Call) {
  return inspect(target,call);
}

export async function inspectDelegatedInquiry(target:Target & {route:Route},call:Call,baseline:string[],role:Delegated["role"]) {
  if(target.askOnly) return;
  const binding=await waitingDelegate(target,call,baseline).catch(()=>undefined);
  if(!binding) return;
  // A native permission or unsupported question must stay in T3.
  return {question:binding.readOnly || binding.noticeOnly?undefined:await inspect(target,call,{role,baseline,binding,route:target.route})};
}

async function inspect(target:Target,call:Call,child?:Delegated,initial?:unknown) {
  const item=await observe(target,call,child,initial).catch(()=>undefined);
  if (!item) return;
  const {offer,entry}=item;
  let consumed=false;
  return {offer,async respond(receipt:unknown,until=Infinity) {
    if (consumed) return false;
    const released=answerReceipt.safeParse(receipt);
    if (!released.success || released.data.ref!==offer.ref || !validAnswers(offer.fields,released.data.answers)) return false;
    consumed=true;
    if(child) {
      const current=await waitingDelegate(target,call,child.baseline).catch(()=>undefined);
      if(!current || JSON.stringify(current)!==JSON.stringify(child.binding)) return false;
    }
    const fresh=await observe(target,call,child).catch(()=>undefined);
    if (fresh?.offer.ref!==offer.ref || Date.now()>=until) return false;
    const answers=Object.fromEntries(entry.questions.map((q,i)=>{
      const answer=released.data.answers[i];
      if (typeof answer==="string") return [q.id,answer.trim()];
      const selected=answer.map(index=>q.options[index].value ?? q.options[index].label.trim());
      return [q.id,q.multiSelect?selected:selected[0]];
    }));
    // A lost response is ambiguous. Never retry a write to T3.
    const result=await call("t3_pending_request",{threadId:child?.binding.thread ?? target.thread,requestId:entry.requestId,action:"respond",answers});
    z.object({sequence:z.number().int().nonnegative()}).parse(result);
    return true;
  }};
}
