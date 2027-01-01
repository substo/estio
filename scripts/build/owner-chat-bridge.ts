import {readThreadPage} from "./thread-pages";
import { boundMode, checkMode, taskMode, type BoundMode, type TaskMode } from "./chat-access";
import { activeChat, exclusivePoll, maxBranchRechecks, type ActiveChat } from "./chat-active";
import { delegationBaseline, settledWork, watchDelegation } from "./chat-delegation";
import { inspectDelegatedInquiry, inspectInquiry, inspectRunningInput } from "./chat-inquiry";
import { settleClosedTask } from "./chat-settlement";
import { chatReceipt } from "./chat-receipt";
import { setTimeout as sleep } from "node:timers/promises";
import { lstatSync, realpathSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { completedText } from "./chat-result";
import { askLaunchTitle, chatModel, chatRunWindow } from "../../lib/build/owner-chat-api";
import {syncJob} from "../../lib/build/thread-sync";
import {workRelease} from "./work-release";
import {syncThreads} from "./thread-sync";
import {analyzeThread} from "./thread-knowledge";
import { trackTicket } from "../../lib/build/tracked-threads";
import { inspectTrackedThread } from "./tracked-threads";
import { chatAssignment, chatPrompt, receiptCheck, type Assignment, type RelayRequest } from "../../lib/build/owner-chat-protocol";
import { planningContext } from "./plan-context";
import { isPilotRepository, localGit } from "../../lib/build/worker-diagnostics";
import { privateDirectory, readPrivateJson, writePrivateJson } from "../../lib/build/worker-storage";

import { prepareTask, RemoteReadUnavailable, taskHasChanges, taskResult, verifyRemote, verifySelection, verifyAskSelection } from "./chat-task-bridge";
import type { InterruptRun } from "./t3-mcp";
import { taskBranch, mayInterrupt, needsChild, requiresSubagents, requiredRoutes, reportText, routeIds, routes } from "../../lib/build/chat-task";

type Call = (tool: string, args: Record<string, unknown>) => Promise<unknown>;
type Relay = (request: RelayRequest, access?: TaskMode) => Promise<unknown>;
export type Connection = { chatModels?:string[]; astraInput?:boolean; fullAccess?: boolean; interrupt?:InterruptRun; settle?:(thread:string)=>Promise<void>; reopen?:(thread:string)=>Promise<void>; directory: string; projectId: string; root: string; checkout: string; models: string[]; tasks?: boolean; taskModels?: string[] };
const provider = "codex";
const key = z.string().min(1).max(500).regex(/^[^\s\x00-\x1f]+$/);
const modes = { runtimeMode: "approval-required", interactionMode: "plan" } as const;

function verify(ok: unknown): asserts ok {
  if (!ok) throw new Error("Unverified DearBuild connection or result");
}
function identity(dir: string): [string,string] {
  const stat = lstatSync(dir, { bigint: true });
  verify(stat.isDirectory() && realpathSync(dir) === dir);
  return [String(stat.dev), String(stat.ino)];
}

// Bind a dedicated existing checkout. Never put prompts in the shared or deployment checkout.
export function checkoutBinding(config: Connection, taskBranch?: string) {
  const binding = readBinding(config,taskBranch);
  verify(!localGit(config.checkout, "status", "--porcelain", "--untracked-files=normal"));
  return binding;
}

function readBinding(config: Connection, taskBranch?: string) {
  const { root, checkout, projectId } = config;
  verify(root !== checkout && !checkout.startsWith(root + path.sep) && isPilotRepository(root) && isPilotRepository(checkout));
  const common = (dir: string) => localGit(dir, "rev-parse", "--path-format=absolute", "--git-common-dir").trim();
  verify(common(root) === common(checkout));
  verify(localGit(checkout, "rev-parse", "--show-toplevel").trim() === checkout);
  const branch = localGit(checkout, "symbolic-ref", "--short", "HEAD").trim();
  verify(branch !== "release/studio-go-live" && (taskBranch ? branch === taskBranch : branch.startsWith("build/ask-")));
  const head = localGit(checkout, "rev-parse", "HEAD^{commit}").trim();
  verify(/^[a-f0-9]{40}$/.test(head));
  return { root, checkout, projectId, branch, head, rootIdentity: identity(root), treeIdentity: identity(checkout), git: identity(common(root)) };
}

const projectPage = z.object({
  nextCursor: z.number().nullable(), projects: z.array(z.object({
    id: key, workspaceRoot: z.string(), archivedAt: z.string().nullish(), deletedAt: z.string().nullish(),
  })),
});
export async function inspectProject(config: Connection, call: Call) {
  let cursor: number | null = 0;
  for (let page = 0; page < 20 && cursor !== null; page++) {
    const result: z.infer<typeof projectPage> = projectPage.parse(await call("t3_project_list", { cursor, limit: 100 }));
    const project = result.projects.find(p => p.id === config.projectId);
    if (project) {
      verify(!project.archivedAt && !project.deletedAt && project.workspaceRoot === config.root);
      return;
    }
    cursor = result.nextCursor;
  }
  throw new Error("DearBuild project unavailable");
}

const catalog = z.object({
  features:z.object({appOwnedSubagents:z.boolean().nullish()}).nullish(),
  providers:z.array(z.object({
    providerInstanceId:z.string(),canRunChildTask:z.boolean().nullish(),models:z.array(z.object({
      id:z.string(),options:z.array(z.object({id:z.string(),values:z.array(z.unknown())})).nullish()
    }))
  }))
});

// T3 can omit a configured model from its initial short list. Preserve its
// exact search result, including effort choices, for this check only.
export async function approvedCatalog(config:Pick<Connection,"models"|"tasks"|"taskModels">, call:Call) {
  let subagents=true;
  async function codex(args:Record<string,string>) {
    const data=catalog.parse(await call("orchestrator_capabilities",args));
    const matches=data.providers.filter(p=>p.providerInstanceId===provider);
    verify(matches.length<=1);
    subagents &&= data.features?.appOwnedSubagents===true && matches[0]?.canRunChildTask===true;
    return matches[0]?.models??[];
  }
  const short=await codex({});
  const models:string[]=[];
  const efforts=new Map<string,unknown[]>();
  let highInput=false;
  for(const id of new Set(config.models)) {
    let matches=short.filter(model=>model.id===id);
    if(!matches.length) matches=(await codex({search:id})).filter(model=>model.id===id);
    if(matches.length!==1) continue;
    models.push(id);
    const options=matches[0].options?.filter(option=>option.id==="reasoningEffort");
    if(options?.length!==1) continue;
    if(id===routes["astra-high"][0]) highInput=options[0].values.includes(routes["astra-high"][1]);
    if(config.tasks && (!config.taskModels || config.taskModels.includes(id))) efforts.set(id,options[0].values);
  }
  const choices=config.tasks?routeIds.filter(route=>{
    const [model,effort]=routes[route];
    return efforts.get(model)?.includes(effort);
  }):undefined;
  return {models:z.array(chatModel).min(1).max(16).parse(models),choices,highInput,...(subagents && choices?.length ? {subagents:true as const} : {})};
}

const summary = z.object({
  ...settledWork,
  projectId: key, threadId: key, providerInstanceId: z.literal(provider), model: chatModel,
  runtimeMode: taskMode, interactionMode: z.enum(["plan","default"]),
  parentThreadId: z.null(), settled: z.literal(false), snoozed: z.literal(false),
  waitingForInput: z.literal(false).nullish(), readOnly: z.never().nullish(),
  latestRunId: key.nullable(), status: z.enum(["idle", "completed"]), itemCount: z.number().int().nonnegative(),
});
const settledDestination=summary.extend({settled:z.literal(true),status:z.literal("completed")});
class SettledDestination extends Error {
  constructor(readonly access:TaskMode) {
    super("The previous T3 thread was settled before delivery");
  }
}
const detail = summary.extend({
  archived: z.literal(false), activeRunId: z.null(), pendingRequestCount: z.literal(0),
  worktreePath: z.string(), branch: z.string(), runCount: z.number().int(),
});
const list = z.object({ threads: z.array(z.object({ threadId: key }).passthrough()), nextCursor: z.number().nullable() });
type Destination = BoundMode & { task?: boolean; priorModel?: string; thread: string; run: string | null; count: number; model: string; branch: string };

// Check scoped metadata first. Never use thread show or import arbitrary history.
async function inspect(config: Connection, call: Call, dest: Destination, answer = false,
  setup?: {before:string; after:string}, detectSettlement=false) {
  checkMode(dest, config.fullAccess, !!dest.task);
  const interaction = dest.task ? "default" : "plan";
  let cursor: number | null = 0, matched = false;
  let reported = true;
  for (let page = 0; page < 20 && cursor !== null; page++) {
    const result: z.infer<typeof list> = list.parse(await call("t3_thread_list", { projectId: config.projectId, limit: 100, cursor }));
    const found = result.threads.find(t => t.threadId === dest.thread);
    if (found) {
      if(detectSettlement && dest.task && dest.run && found.settled===true) {
        const prior=settledDestination.parse(found);
        verify(prior.runtimeMode===boundMode(dest) && prior.interactionMode===interaction &&
          prior.projectId===config.projectId && prior.latestRunId===dest.run && prior.model===dest.model);
        throw new SettledDestination(boundMode(dest));
      }
      const row = summary.parse(found);
      if (setup) {
        // Only the first inspection of an interrupted model change can
        // observe either setting. Pin it for all subsequent reads.
        verify(!answer && dest.task && dest.run && (row.model===setup.before || row.model===setup.after));
        dest.priorModel = dest.model;
        dest.model = row.model;
      }
      verify(row.runtimeMode === boundMode(dest) && row.interactionMode === interaction && row.projectId === config.projectId && row.latestRunId === dest.run && row.model === dest.model &&
        (dest.run ? row.status === "completed" : row.itemCount === 0 && row.status === "idle"));
      matched = true;
      break;
    }
    cursor = result.nextCursor;
  }
  verify(matched);
  async function read(part?:{itemId:string; textOffset:number}) {
    const result = z.object({thread:detail,items:z.array(z.unknown()),recentRuns:z.array(z.unknown())}).parse(
      await call("t3_thread_read",{ threadId:dest.thread, view:"messages", limit:answer && !part ? 12 : 1,
        runLimit:1,maxCharsPerItem:answer ? 20000 : 1,...part }));
    const t = result.thread;
    verify(t.runtimeMode === boundMode(dest) && t.interactionMode === interaction && t.projectId === config.projectId && t.threadId === dest.thread && t.latestRunId === dest.run &&
      t.branch === dest.branch && t.worktreePath === config.checkout && t.model === dest.model && t.runCount === dest.count &&
      (dest.run ? t.status === "completed" : t.status === "idle" && t.itemCount === 0));
    if (dest.run) {
      const last = z.object({
        runId:key,model:chatModel,providerInstanceId:z.literal(provider),
        executedModel:z.string().nullish(),status:z.literal("completed")
      }).parse(result.recentRuns[0]);
      const expected = dest.priorModel ?? dest.model;
      verify(last.runId===dest.run && last.model===expected && (last.executedModel==null || last.executedModel===expected));
      reported &&= last.executedModel===expected;
    }
    return result.items;
  }
  const items=await read();
  if (answer && dest.run) {
    const text=await completedText(dest.thread,dest.run,items,read);
    return {text,executedModel:reported ? dest.model : undefined};
  }
}

async function destination(config: Connection, call: Call, task: Assignment, binding: ReturnType<typeof checkoutBinding>, highInput:boolean) {
  const file = path.join(config.directory, task.conversation + ".json");
  const model = task.model;
  if (task.prior) {
    const local = z.object({ binding: z.string(), thread: key, run: key, count: z.number().int().positive(), model: chatModel }).parse(readPrivateJson(file));
    verify(local.binding === JSON.stringify(binding) && local.thread === task.prior.thread && local.run === task.prior.run && model === local.model);
    return { thread: local.thread, run: local.run, count: local.count, model, branch: binding.branch };
  }
  // An idle reservation carries no owner content. A prior local receipt blocks a restored database replay.
  writePrivateJson(file, { reserved: task.id }, "create");
  const launch = z.object({ projectId: key, threadId: key, runId: z.null(), modelSelection: z.object({ instanceId: z.literal(provider), model: chatModel }) })
    .parse(await call("t3_thread_launch", {
      ...modes, clientRequestId: "dearbuild-open-" + task.conversation, title: askLaunchTitle(task.conversation),
      projectId: config.projectId, modelSelection: { instanceId: provider, model,
        ...(highInput ? {options:{reasoningEffort:routes["astra-high"][1]}} : {}) },
      workspaceStrategy: { type: "existing_worktree", worktreePath: config.checkout },
    }));
  verify(launch.projectId === config.projectId && launch.modelSelection.model === model);
  return { thread: launch.threadId, run: null, count: 0, model, branch: binding.branch };
}

export async function runChatPoll(config: Connection, call: Call, relay: Relay, receiptKey?: string) {
  privateDirectory(config.directory, false);
  return exclusivePoll(config.directory,()=>poll(config,call,relay,receiptKey));
}

// Only a failed provider read can leave an acknowledged run pending.
// Malformed responses, changed authority and local verification errors
// still stop recovery. Never retry a send or an answer through this path.
function resultReader(call:Call, unavailable:()=>void):Call {
  return async (tool,args) => {
    verify(["t3_project_list","orchestrator_capabilities","t3_thread_list","t3_thread_read"].includes(tool) ||
      (tool==="t3_thread_configure" && Object.keys(args).length===1 && typeof args.threadId==="string"));
    try { return await call(tool,args); }
    catch (error) { unavailable(); throw error; }
  };
}

// A process exit can leave the authenticated start beside either the original
// reservation or the completed turn receipt. Never infer a run from a file
// name, a T3 listing, or a reservation alone.
function turnReceipt(directory:string, running:ActiveChat) {
  const {task,thread,run} = running;
  const file=path.join(directory,"turn-"+task.id+".json");
  const local=readPrivateJson(file);
  const started=z.object({threadId:z.literal(thread),runId:z.literal(run),delivery:z.literal("started")}).strict();
  if (started.safeParse(local).success) return;
  verify(running.recordingStart &&
    z.object({thread:z.literal(thread),turn:z.literal(task.id)}).strict().safeParse(local).success);
  return file;
}

function recordStart(directory:string, running:ActiveChat, active:ReturnType<typeof activeChat>) {
  const file=turnReceipt(directory,running);
  if (file) writePrivateJson(file,{threadId:running.thread,runId:running.run,delivery:"started"},"replace");
  delete running.recordingStart;
  active.save(running);
}

async function poll(config:Connection, call:Call, relay:Relay, receiptKey?:string) {
  if (!receiptKey) {
    for (const name of ["active-chat.json","pending-chat-finish.json"])
      verify(!lstatSync(path.join(config.directory,name),{throwIfNoEntry:false}));
  }
  const active = receiptKey ? activeChat(config.directory,config.projectId,receiptKey) : undefined;
  const store = receiptKey ? chatReceipt(config.directory, config.projectId, receiptKey) : undefined;
  const checkpoint = store?.read();
  const pending = active?.read();
  if (checkpoint) {
    const saved = checkpoint.finish;
    // A crash between saving the result and retiring the active run can
    // leave both checkpoints. Only the exact finish may take precedence.
    if (pending) {
      verify(!pending.recordingStart && pending.interrupt!=="observed" && pending.task.id===saved.id && pending.task.claim===saved.claim &&
        pending.thread===saved.thread && pending.run===saved.run);
      active!.clear();
    }
    if (checkpoint.late) {
      const {id,claim,thread,run} = saved;
      const {receipt} = receiptCheck.parse(await relay({action:"check-finish",id,claim,thread,run}));
      if (receipt === "wait") return false;
      if (receipt === "denied") {
        store!.clear();
        throw Error("DearBuild result no longer authorized");
      }
    }
    // Keep recovery passive even if the server clock changes after the check.
    const finish = checkpoint.late ? {...saved, receiptOnly:true as const} : saved;
    z.object({ok:z.literal(true)}).strict().parse(await relay(finish));
    store!.clear();
    return true;
  }
  if (pending) {
    const {task,thread,run,start,deadline} = pending;
    checkMode(pending, config.fullAccess, !!task.workflow);
    const ticket = {id:task.id,claim:task.claim};
    if (deadline <= Date.now()) {
      await relay({action:"stop",...ticket}).catch(()=>undefined);
      active!.clear();
      throw Error("Expired DearBuild run");
    }
    const eligible=task.workflow && mayInterrupt(task.workflow) && !pending.interrupt;
    const permit=z.discriminatedUnion("ok",[
      z.object({ok:z.literal(true)}).strict(),
      z.object({ok:z.literal(false),completedOnly:z.object({
        id:z.literal(task.id),thread:z.literal(thread),run:z.literal(run)
      }).strict().optional()}).strict()
    ]).parse(await relay({action:"resume",...ticket,thread,...(eligible ? {run} : {})}));
    if ((!permit.ok && !(eligible && permit.completedOnly)) || (pending.completedOnly && !eligible)) {
      active!.clear();
      throw Error("DearBuild run no longer authorized");
    }
    if (!permit.ok) {
      // A later clock adjustment or restart cannot restore normal monitoring.
      pending.completedOnly=true;
      active!.save(pending);
    }
    if (pending.interrupt==="observed") {
      // Only acknowledge the terminal status. Never call T3 on this path.
      verify(config.tasks && task.workflow && mayInterrupt(task.workflow) &&
        start.projectId===config.projectId && start.root===config.root && start.branch===taskBranch(task.conversation));
      await relay({action:"stop",...ticket,interrupted:{thread,run}});
      active!.clear();
      return true;
    }
    let interrupted=false;
    const inspectAgain=resultReader(call,()=>{ interrupted=true; });
    try {
      verify(start.projectId===config.projectId && start.root===config.root);
      const w=task.workflow;
      verify(w ? config.tasks && start.checkout!==config.checkout && start.branch===taskBranch(task.conversation)
        : start.checkout===config.checkout);
      const project={...config,checkout:start.checkout};
      // Edits can be in progress. This read only checks the physical
      // checkout. The final clean diff and head checks still run below.
      const current=readBinding(project,w ? start.branch : undefined);
      verify(JSON.stringify({...current,head:start.head})===JSON.stringify(start));
      verify(w?.stage==="implement" || current.head===start.head);
      turnReceipt(config.directory,pending);
      // The conversation can still point at its reservation or previous
      // turn. It can also name this exact run if the process died between
      // updating the conversation and writing the final acknowledgement.
      const binding=readPrivateJson(path.join(config.directory,task.conversation+".json"));
      const previous=z.object({runtimeMode:taskMode.optional(),thread:key,run:key,count:z.number().int(),binding:z.string()}).safeParse(binding);
      if (previous.success) {
        const last=previous.data;
        verify(boundMode(last)===boundMode(pending) && last.thread===thread && (
          (last.run===run && last.count===pending.count && last.binding===JSON.stringify(current)) ||
          (last.run===task.prior?.run && last.count===pending.count-1 && last.binding===JSON.stringify(start))
        ));
      } else {
        const reservation=z.object({reserved:z.literal(task.id),runtimeMode:taskMode.optional()}).strict().safeParse(binding);
        verify(!task.prior && pending.count===1 && reservation.success && boundMode(reservation.data)===boundMode(pending));
      }
      await inspectProject(config,inspectAgain);
      const catalog=await approvedCatalog(config,inspectAgain);
      verify(catalog.models.includes(task.model) && (!w || catalog.choices?.includes(w.route)));
    } catch (error) {
      if (interrupted) throw error;
      await relay({action:"stop",...ticket}).catch(()=>undefined);
      active!.clear();
      throw error;
    }
    if (pending.recordingStart) recordStart(config.directory,pending,active!);
    return followRun(config,call,relay,pending,store,active);
  }
  const binding = checkoutBinding(config);
  await inspectProject(config, call);
  const {models,choices,subagents,highInput}=await approvedCatalog(config,call);
  const astraInput = config.astraInput && highInput && choices?.includes("astra-high");
  // An older strict listener must reject this poll before claiming a task.
  const response = await relay({ action: "poll", models, ...(config.settle && choices?.length ? {settleTasks:true as const} : {}), ...(astraInput ? {astraInput:true} : {}), ...(choices ? { routes: choices, planner: true, taskProtocol: 2, modelCheck:true, ...(subagents ? {subagents} : {}) } : {}) },
    choices?.length ? (config.fullAccess ? "full-access" : modes.runtimeMode) : undefined);
  const sync=syncJob.safeParse(response);
  if(sync.success && choices?.length) {
    await syncThreads({...config,workRelease:config.fullAccess?workRelease:undefined},sync.data,call,relay);
    return true;
  }
  const inspection=trackTicket.safeParse(response);
  if (inspection.success && choices?.length) {
    const snapshot=await inspectTrackedThread(config.projectId,inspection.data.inspect,call,inspection.data.archive?.environment??inspection.data.environment).catch(()=>null);
    const {hints,previous,...ticket}=inspection.data;
    const {analyze,inspect}=ticket;
    if(ticket.archive){
      const page=snapshot && snapshot.updated===ticket.archive.updated && snapshot.runs===ticket.archive.runs
        ? await readThreadPage(config.projectId,inspect,ticket.archive,call).catch(()=>undefined) : undefined;
      await relay({action:"tracked-result",...ticket,snapshot:null,...(page?{page}:{})});
      return true;
    }
    const knowledge=snapshot && analyze && snapshot.updated===analyze && choices.includes("sol-low") &&
      (ticket.analysisRuns===undefined || snapshot.runs===ticket.analysisRuns)
      ? await analyzeThread(config.projectId,inspect,snapshot.environment,analyze,call,undefined,hints,previous,ticket.analysisRuns).catch(()=>undefined) : undefined;
    await relay({action:"tracked-result",...ticket,snapshot,...(knowledge?{knowledge}:{})});
    return true;
  }
  const task=chatAssignment.nullable().parse(response);
  if (!task) {
    if(config.settle && choices?.length)
      await settleClosedTask(config,call,relay,config.settle,config.reopen && {
        open:config.reopen,
        binding:(checkout,branch)=>JSON.stringify(checkoutBinding({...config,checkout},branch)),
      }).catch(()=>undefined);
    return false;
  }
  const ticket = { id: task.id, claim: task.claim };
  let running:ActiveChat;
  try {
    verify(models.includes(task.model));
    const w = task.workflow;
    if (!w && config.chatModels && !config.chatModels.includes(task.model))
      verify(astraInput && task.model === routes["astra-high"][0]);
    if (w) verify(requiredRoutes(w).every(r => choices?.includes(r)) && (!requiresSubagents(w) || subagents));
    const prepared = w ? await prepareTask(config, call, task) : undefined;
    const project = prepared ? { ...config, checkout: prepared.checkout } : config;
    const expectedBranch = prepared?.branch;
    const start = prepared ? checkoutBinding(project, expectedBranch) : binding;
    let dest: Destination;
    // An extension chat was created with high reasoning. Check every reply,
    // but do not change the settings of a legacy conversation.
    const highQuestion = !w && task.model===routes["astra-high"][0] && highInput && (!task.prior || config.astraInput===true);
    if (prepared && w) {
      verify("binding" in prepared ? prepared.binding === JSON.stringify(start) && start.head === w.head : start.head === prepared.start);
      dest = { thread: prepared.thread, branch: prepared.branch, run: prepared.run, count: prepared.count,
        model: prepared.model, runtimeMode: prepared.runtimeMode, task: true };
      await inspect(project, call, dest, false, "binding" in prepared ? prepared.setup : undefined,
        !!config.reopen && !!config.settle && "binding" in prepared && !prepared.setup);
      // Older relays accepted a successful model report even if the edits
      // cancelled each other. Check before releasing any publication prompt.
      if (w.stage === "push" || w.stage === "ship") verify(taskHasChanges(w, project.checkout, start.head));
      if (w.stage === "ship") verifyRemote(project.checkout, dest.branch, start.head);
    } else dest = await destination(config, call, task, binding, highQuestion);
    await inspect(project, call, dest);
    // Check access to the project inventory before starting any edit that
    // depends on a later child. Capture a fresh baseline for the actual child.
    const target={runtimeMode:dest.runtimeMode,projectId:project.projectId, thread:dest.thread, branch:dest.branch, checkout:project.checkout, model:task.model};
    if (w && (requiresSubagents(w) || w.stage==="plan")) {
      const inventory = subagents ? await delegationBaseline(target,call) : null;
      if (requiresSubagents(w)) verify(inventory !== null);
      if (inventory===null) w.directOnly=true;
      await inspect(project,call,dest);
    }
    // Keep the prompt on the server until model setup succeeds. An owner
    // can then replan a stopped step without replaying a released turn.
    if (w && dest.run) {
      verify(prepared && "binding" in prepared);
      z.object({route:z.literal(w.route)}).strict().parse(await relay({
        action:"check-model", ...ticket, thread:dest.thread, run:dest.run,
      },boundMode(dest)));
      await inspect(project, call, dest);
      verify(JSON.stringify(checkoutBinding(project, expectedBranch)) === JSON.stringify(start));
      writePrivateJson(path.join(config.directory, task.conversation + ".json"),
        {...prepared, setup:{before:dest.model,after:task.model}}, "replace");
      await verifySelection(call, dest.thread, w.route, true, dest.runtimeMode);
      dest = { ...dest, priorModel: dest.priorModel ?? dest.model, model: task.model };
      await inspect(project, call, dest);
    }
    if (w) await verifySelection(call, dest.thread, w.route, false, dest.runtimeMode);
    if (highQuestion) await verifyAskSelection(call,dest.thread,"astra-high");
    const { prompt } = chatPrompt.parse(await relay({ action: "release", ...ticket, thread: dest.thread,
      ...(w?.stage==="plan" && w.directOnly && subagents ? {directOnly:true} : {}) }, w ? boundMode(dest) : undefined));
    const current=await approvedCatalog(config,call);
    verify(current.models.includes(task.model));
    if (highQuestion) {
      verify(current.highInput);
      await verifyAskSelection(call,dest.thread,"astra-high");
    }
    await inspectProject(config, call);
    await inspect(project, call, dest);
    if (w) {
      verify(requiredRoutes(w).every(r => current.choices?.includes(r)) && (!requiresSubagents(w) || current.subagents));
      await verifySelection(call, dest.thread, w.route, false, dest.runtimeMode);
    }
    const children=w && needsChild(w) ? await delegationBaseline(target,call) : null;
    if (w && needsChild(w)) {
      verify(children !== null);
      await inspect(project,call,dest);
    }
    const message = w?.stage === "plan" ? planningContext(start, prompt) : prompt;
    // The branch can change during prompt release or model setup. Recheck
    // both heads before dispatch. The keeper must still pin the exact SHA.
    if (w?.stage === "ship") verifyRemote(project.checkout, dest.branch, start.head);
    verify(JSON.stringify(checkoutBinding(project, expectedBranch)) === JSON.stringify(start));
    const receipt = path.join(config.directory, "turn-" + task.id + ".json");
    writePrivateJson(receipt, { thread: dest.thread, turn: task.id }, "create");
    const sent = z.object({ threadId: key, runId: key, delivery: z.literal("started") }).parse(await call("t3_thread_send", {
      threadId: dest.thread, clientRequestId: "dearbuild-turn-" + task.id, mode: "queue", message,
    }));
    verify(sent.threadId === dest.thread && sent.runId !== dest.run);
    const deadline = Date.now() + chatRunWindow(!!w);
    running={task,start,runtimeMode:dest.runtimeMode,thread:dest.thread,run:sent.runId,count:dest.count+1,deadline,children,attempted:[]};
    if (active) {
      running.recordingStart=true;
      active.save(running);
    } else writePrivateJson(receipt,sent,"replace");
  } catch (error) {
    const settledPrior=error instanceof SettledDestination && task.prior ?
      {...task.prior,access:error.access} : undefined;
    if(settledPrior) {
      // A settled destination is an owner decision, not a relay failure.
      // Keep polling so the owner can reopen it from this dashboard.
      z.object({ok:z.literal(true)}).strict().parse(await relay({action:"stop",...ticket,settledPrior}));
      return true;
    }
    await relay({ action: "stop", ...ticket }).catch(() => undefined);
    throw error;
  }
  // Once the first checkpoint exists, a failed local write must leave the
  // accepted run available to the next poll. No prompt or stop is retried.
  if (active) recordStart(config.directory,running,active);
  return followRun(config,call,relay,running,store,active);
}

// Inspect only the active task. A newer run, different checkout or native
// child invalidates the grant. The sender must still pin the exact run ID.
async function interruptTask(config:Connection,call:Call,running:ActiveChat,receipt:unknown,until:number,beforeSend:()=>void) {
  const {thread,run,start,task,count}=running;
  const w=task.workflow;
  verify(config.interrupt && w && mayInterrupt(w) && config.tasks && start.branch===taskBranch(task.conversation));
  z.object({ok:z.literal(true),interrupt:z.object({
    id:z.literal(task.id),thread:z.literal(thread),run:z.literal(run),
  }).strict()}).strict().parse(receipt);
  await inspectProject(config,call);
  await verifySelection(call,thread,w.route,false,running.runtimeMode);
  z.object({thread:z.object({
    ...settledWork,threadId:z.literal(thread),projectId:z.literal(config.projectId),model:z.literal(task.model),
    parentThreadId:z.null(),providerInstanceId:z.literal(provider),interactionMode:z.literal("default"),
    runtimeMode:z.literal(boundMode(running)),readOnly:z.never().nullish(),settled:z.literal(false),
    archived:z.literal(false),snoozed:z.literal(false),activeRunId:z.literal(run),latestRunId:z.literal(run),
    branch:z.literal(start.branch),worktreePath:z.literal(start.checkout),runCount:z.literal(count),
    status:z.enum(["waiting","running"]),
  })}).parse(await call("t3_thread_read",{threadId:thread,view:"messages",limit:1,runLimit:1,maxCharsPerItem:1}));
  const current=readBinding({...config,checkout:start.checkout},start.branch);
  verify(JSON.stringify({...current,head:start.head})===JSON.stringify(start) &&
    (w.stage==="implement" || current.head===start.head) && Date.now()<Math.min(running.deadline,until));
  beforeSend();
  await config.interrupt(thread,run,task.id);
}

// No launch, prompt release, send or model change is available on restart.
async function followRun(config:Connection,call:Call,relay:Relay,running:ActiveChat,
  store?:ReturnType<typeof chatReceipt>,active?:ReturnType<typeof activeChat>) {
  const {task,start,deadline,thread,run,count}=running;
  const ticket={id:task.id,claim:task.claim};
  const w=task.workflow;
  const project={...config,checkout:start.checkout};
  const completed={runtimeMode:running.runtimeMode,thread,run,count,model:task.model,branch:start.branch,...(w ? {task:true} : {})};
  const attempted = new Set(running.attempted);
  let interruptCollected=!!running.interrupt;
  const interruptible=config.interrupt && w && mayInterrupt(w);
  let preserve=false;
  // When the transport fails, keep watching this acknowledged run on
  // restart. Validation errors and uncertain writes are never retried.
  async function observe(request:Promise<unknown>) {
    try { return await request; }
    catch (error) { preserve=!!active; throw error; }
  }
  try {
    while (true) {
      verify(Date.now() < deadline);
      const result = z.object({ timedOut: z.boolean(), runId: key.nullish(), status: z.string().nullish() }).parse(
        await observe(call("t3_thread_wait", { threadId: thread, runId: run, timeoutMs: 10000,
          untilDelegatedWorkSettled: true })));
      if (running.completedOnly) {
        // Only a terminal read is allowed. Never offer or answer questions,
        // interrupt the run, or refresh its expired heartbeat.
        verify(!result.timedOut && result.runId===run && result.status==="completed" && Date.now()<deadline);
        break;
      }
      if (result.timedOut || (result.runId === run && result.status === "waiting")) {
        const waiting=result.status==="waiting" && result.runId===run;
        if (waiting && !w) verify(JSON.stringify(checkoutBinding(project)) === JSON.stringify(start));
        const target={runtimeMode:running.runtimeMode,turn:ticket.id,thread,run,model:task.model,count,
          checkout:project.checkout,branch:start.branch,projectId:project.projectId};
        const owner=w?target:{...target,askOnly:true as const};
        const answerable=!w || ["plan","implement","verify"].includes(w.stage);
        const activeInput=result.timedOut && (result.runId==null || result.runId===run) &&
          (result.status==null || result.status==="running")
          ? await inspectRunningInput(owner,call,()=>result.runId===run && result.status==="running" && answerable &&
              (!!w || JSON.stringify(checkoutBinding(project))===JSON.stringify(start)))
          : undefined;
        const pending=!!activeInput;
        const direct=waiting && answerable ? await inspectInquiry(owner,call) : activeInput?.question;
        // A parent blocked on an awaited child may still report "running".
        // Only the approved delegated step can surface a child request.
        const child=!direct && !pending && result.runId===run && w && needsChild(w) && running.children &&
          (waiting || result.status==="running")
          ? await inspectDelegatedInquiry({...target,route:w.route},call,running.children,w.stage==="verify"?"verification":"implementation")
          : undefined;
        const question=direct ?? child?.question;
        // Include transport and metadata checks in the local grant lifetime.
        const until=Date.now()+45_000;
        const receipt=await observe(relay({ action: "heartbeat", ...ticket, ...(w || waiting || pending ? {waiting:waiting || pending || !!child} : {}),
          ...(interruptible && result.runId===run ? {active:{thread,run}} : {}),
          ...(question && !attempted.has(question.offer.ref) ? {inquiry:question.offer} : {}) }));
        if (receipt && typeof receipt==="object" && "interrupt" in receipt) {
          verify(interruptible && !interruptCollected);
          interruptCollected=true;
          // Even if T3 loses the reply, only the terminal wait can confirm
          // interruption. Never repeat the command. The server paused follow-up.
          await interruptTask(config,call,running,receipt,until,()=>{
            active?.save({...running,attempted:[...attempted],interrupt:"attempted"});
            running.interrupt="attempted";
          }).catch(()=>undefined);
          continue;
        }
        if (question && receipt && typeof receipt==="object" && "answers" in receipt &&
            !attempted.has(question.offer.ref)) {
          attempted.add(question.offer.ref);
          active?.save({...running,attempted:[...attempted]});
          // Never send a second response, even if the acknowledgement is lost.
          const matched=w ? await verifySelection(call,thread,w.route,false,running.runtimeMode).then(()=>true,()=>false)
            : JSON.stringify(checkoutBinding(project)) === JSON.stringify(start);
          if (matched && await question.respond(receipt,Math.min(until,deadline)).catch(()=>false)) continue;
        }
        if (!result.timedOut) await sleep(10000);
        continue;
      }
      if(running.interrupt==="attempted" && result.runId===run &&
          (result.status==="interrupted" || result.status==="cancelled")){
        active?.save({...running,attempted:[...attempted],interrupt:"observed"});
        if(config.settle && w) {
          try { writePrivateJson(path.join(config.directory,task.id+".stopped.json"),
            {...completed,checkout:project.checkout},"replace"); } catch { /* Missing receipt prevents cleanup only. */ }
        }
        await observe(relay({action:"stop",...ticket,interrupted:{thread,run}}));
        active?.clear();
        return true;
      }
      verify(result.runId === run && result.status === "completed");
      break;
    }
    const confirmChild=w && needsChild(w) ? await watchDelegation({
      runtimeMode:running.runtimeMode,projectId:project.projectId,thread,branch:start.branch,checkout:project.checkout,model:task.model,route:w.route,
    },call,running.children,config.settle ? child=>{
      try { writePrivateJson(path.join(config.directory,task.id+".child.json"),child,"replace"); }
      catch { /* Settlement is optional. Keep the verified task result. */ }
    } : undefined) : undefined;
    const delegation=await confirmChild?.(run);
    const finalRead=resultReader(call,()=>{ preserve=!!active; });
    const observed = await inspect(project, finalRead, completed, true);
    const end = checkoutBinding(project, w ? start.branch : undefined);
    verify(observed && JSON.stringify({ ...end, head: start.head }) === JSON.stringify(start));
    const {text,executedModel}=observed;
    if (w) await verifySelection(finalRead, thread, w.route, false, running.runtimeMode);
    else verify(end.head === start.head);
    const completion = w ? taskResult(w, project.checkout, start.branch, start.head, end.head, text) : undefined;
    if (running.completedOnly) verify(Date.now()<deadline);
    const answer = completion ? reportText(completion.result) : text;
    writePrivateJson(path.join(config.directory, task.conversation + ".json"), {
      ...completed, binding: JSON.stringify(end), ...(w ? { checkout: project.checkout } : {})
    }, "replace");
    const finish = { action: "finish", ...ticket, thread, run, answer,
      ...(running.completedOnly ? {receiptOnly:true as const} : {}),
      ...(completion ? { completion:{ ...completion, delegation, ...(executedModel ? {executedModel} : {}) } } : {}) } as const;
    // Only the exact result acknowledgement can be retried, never the T3 send.
    store?.save(finish);
    preserve = !!store;
    active?.clear();
    await relay(finish).catch(() => relay(finish));
    store?.clear();
    return true;
  } catch (error) {
    // Keep the original deadline and claim. The next poll reauthorizes
    // the same completed run and checks the branch without a second send.
    const failures = running.branchReadFailures ?? 0;
    if (error instanceof RemoteReadUnavailable && w?.stage === "push" && active &&
        failures < maxBranchRechecks && Date.now() < deadline) {
      active.save({...running, attempted:[...attempted], branchReadFailures:failures+1});
      throw error;
    }
    if (!preserve) {
      await relay({ action: "stop", ...ticket }).catch(() => undefined);
      active?.clear();
    }
    throw error;
  }
}
