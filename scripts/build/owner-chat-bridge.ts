import { settledWork, watchDelegation } from "./chat-delegation";
import { inspectInquiry } from "./chat-inquiry";
import { chatReceipt } from "./chat-receipt";
import { setTimeout as sleep } from "node:timers/promises";
import { lstatSync, realpathSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { chatAnswer, chatModel } from "../../lib/build/owner-chat-api";
import { chatAssignment, chatPrompt, type Assignment, type RelayRequest } from "../../lib/build/owner-chat-protocol";
import { planningContext } from "./plan-context";
import { isPilotRepository, localGit } from "../../lib/build/worker-diagnostics";
import { privateDirectory, readPrivateJson, writePrivateJson } from "../../lib/build/worker-storage";

import { prepareTask, taskResult, verifyRemote, verifySelection } from "./chat-task-bridge";
import { needsChild, reportText, routeIds, routes } from "../../lib/build/chat-task";

type Call = (tool: string, args: Record<string, unknown>) => Promise<unknown>;
type Relay = (request: RelayRequest) => Promise<unknown>;
export type Connection = { directory: string; projectId: string; root: string; checkout: string; models: string[]; tasks?: boolean; taskModels?: string[] };
const provider = "codex";
const key = z.string().min(1).max(500).regex(/^[^\s\x00-\x1f]+$/);
const modes = { runtimeMode: "approval-required", interactionMode: "plan" } as const;

function verify(ok: unknown): asserts ok {
  if (!ok) throw new Error("Unverified DearBuild connection or result");
}
function identity(dir: string) {
  const stat = lstatSync(dir, { bigint: true });
  verify(stat.isDirectory() && realpathSync(dir) === dir);
  return [String(stat.dev), String(stat.ino)];
}

// Bind a dedicated existing checkout. Never put prompts in the shared or deployment checkout.
export function checkoutBinding(config: Connection, taskBranch?: string) {
  const { root, checkout, projectId } = config;
  verify(root !== checkout && !checkout.startsWith(root + path.sep) && isPilotRepository(root) && isPilotRepository(checkout));
  const common = (dir: string) => localGit(dir, "rev-parse", "--path-format=absolute", "--git-common-dir").trim();
  verify(common(root) === common(checkout));
  verify(localGit(checkout, "rev-parse", "--show-toplevel").trim() === checkout);
  const branch = localGit(checkout, "symbolic-ref", "--short", "HEAD").trim();
  verify(branch !== "release/studio-go-live" && (taskBranch ? branch === taskBranch : branch.startsWith("build/ask-")));
  const head = localGit(checkout, "rev-parse", "HEAD^{commit}").trim();
  verify(/^[a-f0-9]{40}$/.test(head));
  verify(!localGit(checkout, "status", "--porcelain", "--untracked-files=normal"));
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
  providers:z.array(z.object({
    providerInstanceId:z.string(),models:z.array(z.object({
      id:z.string(),options:z.array(z.object({id:z.string(),values:z.array(z.unknown())})).nullish()
    }))
  }))
});

// T3 can omit a configured model from its initial short list. Preserve its
// exact search result, including effort choices, for this check only.
export async function approvedCatalog(config:Pick<Connection,"models"|"tasks"|"taskModels">, call:Call) {
  async function codex(args:Record<string,string>) {
    const data=catalog.parse(await call("orchestrator_capabilities",args));
    const matches=data.providers.filter(p=>p.providerInstanceId===provider);
    verify(matches.length<=1);
    return matches[0]?.models??[];
  }
  const short=await codex({});
  const models:string[]=[];
  const efforts=new Map<string,unknown[]>();
  for(const id of new Set(config.models)) {
    let matches=short.filter(model=>model.id===id);
    if(!matches.length) matches=(await codex({search:id})).filter(model=>model.id===id);
    if(matches.length!==1) continue;
    models.push(id);
    if(!config.tasks || (config.taskModels && !config.taskModels.includes(id))) continue;
    const options=matches[0].options?.filter(option=>option.id==="reasoningEffort");
    if(options?.length===1) efforts.set(id,options[0].values);
  }
  const choices=config.tasks?routeIds.filter(route=>{
    const [model,effort]=routes[route];
    return efforts.get(model)?.includes(effort);
  }):undefined;
  return {models:z.array(chatModel).min(1).max(16).parse(models),choices};
}

const summary = z.object({
  ...settledWork,
  projectId: key, threadId: key, providerInstanceId: z.literal(provider), model: chatModel,
  runtimeMode: z.literal(modes.runtimeMode), interactionMode: z.enum(["plan","default"]),
  parentThreadId: z.null(), settled: z.literal(false), snoozed: z.literal(false),
  waitingForInput: z.literal(false).nullish(), readOnly: z.never().nullish(),
  latestRunId: key.nullable(), status: z.enum(["idle", "completed"]), itemCount: z.number().int().nonnegative(),
});
const detail = summary.extend({
  archived: z.literal(false), activeRunId: z.null(), pendingRequestCount: z.literal(0),
  worktreePath: z.string(), branch: z.string(), runCount: z.number().int(),
});
const list = z.object({ threads: z.array(z.object({ threadId: key }).passthrough()), nextCursor: z.number().nullable() });
type Destination = { task?: boolean; priorModel?: string; thread: string; run: string | null; count: number; model: string; branch: string };

// Check scoped metadata first. Never use thread show or import arbitrary history.
async function inspect(config: Connection, call: Call, dest: Destination, answer = false) {
  const interaction = dest.task ? "default" : "plan";
  let cursor: number | null = 0, matched = false;
  for (let page = 0; page < 20 && cursor !== null; page++) {
    const result: z.infer<typeof list> = list.parse(await call("t3_thread_list", { projectId: config.projectId, limit: 100, cursor }));
    const found = result.threads.find(t => t.threadId === dest.thread);
    if (found) {
      const row = summary.parse(found);
      verify(row.interactionMode === interaction && row.projectId === config.projectId && row.latestRunId === dest.run && row.model === dest.model &&
        (dest.run ? row.status === "completed" : row.itemCount === 0 && row.status === "idle"));
      matched = true;
      break;
    }
    cursor = result.nextCursor;
  }
  verify(matched);
  const result = z.object({ thread: detail, items: z.array(z.unknown()), recentRuns: z.array(z.unknown()) }).parse(
    await call("t3_thread_read", { threadId: dest.thread, view: "messages", limit: answer ? 12 : 1, runLimit: 1, maxCharsPerItem: answer ? 20000 : 1 }));
  const t = result.thread;
  verify(t.interactionMode === interaction && t.projectId === config.projectId && t.threadId === dest.thread && t.latestRunId === dest.run &&
    t.branch === dest.branch && t.worktreePath === config.checkout && t.model === dest.model && t.runCount === dest.count &&
    (dest.run ? t.status === "completed" : t.status === "idle" && t.itemCount === 0));
  if (!dest.run) return;
  const last = z.object({
    runId: key, model: chatModel, providerInstanceId: z.literal(provider),
    executedModel: z.string().nullish(), status: z.literal("completed")
  }).parse(result.recentRuns[0]);
  const expected = dest.priorModel ?? dest.model;
  verify(last.runId === dest.run && last.model === expected && (!last.executedModel || last.executedModel === expected));
  if (!answer) return;
  const messages = z.array(z.object({
    type: z.string(), runId: z.string().nullable(), position: z.number(), sourceThreadId: key,
    status: z.string(), visibility: z.string(), text: z.string().nullable(), textTruncated: z.boolean()
  })).parse(result.items);
  // Plan mode can finish with a proposed_plan after an assistant progress message.
  // Validate the newest result before accepting it. Never fall back to progress if it was truncated.
  const final = messages.filter(m => (m.type === "assistant_message" || m.type === "proposed_plan") && m.runId === dest.run &&
    m.visibility === "local" && m.sourceThreadId === dest.thread).sort((a, b) => b.position - a.position)[0];
  verify(final && final.status === "completed" && !final.textTruncated);
  return chatAnswer.parse(final.text);
}

async function destination(config: Connection, call: Call, task: Assignment, binding: ReturnType<typeof checkoutBinding>) {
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
      ...modes, clientRequestId: "dearbuild-open-" + task.conversation, title: "DearBuild · " + task.conversation.slice(0, 8),
      projectId: config.projectId, modelSelection: { instanceId: provider, model },
      workspaceStrategy: { type: "existing_worktree", worktreePath: config.checkout },
    }));
  verify(launch.projectId === config.projectId && launch.modelSelection.model === model);
  return { thread: launch.threadId, run: null, count: 0, model, branch: binding.branch };
}

export async function runChatPoll(config: Connection, call: Call, relay: Relay, receiptKey?: string) {
  privateDirectory(config.directory, false);
  const store = receiptKey ? chatReceipt(config.directory, config.projectId, receiptKey) : undefined;
  const saved = store?.read();
  if (saved) {
    await relay(saved);
    store!.clear();
    return true;
  }
  const binding = checkoutBinding(config);
  await inspectProject(config, call);
  const {models,choices}=await approvedCatalog(config,call);
  const task = chatAssignment.nullable().parse(await relay({ action: "poll", models, ...(choices ? { routes: choices, planner: true, taskProtocol: 2 } : {}) }));
  if (!task) return false;
  const ticket = { id: task.id, claim: task.claim };
  let checkpointed = false;
  try {
    verify(models.includes(task.model));
    const w = task.workflow;
    if (w) verify(choices?.includes(w.route));
    const prepared = w ? await prepareTask(config, call, task) : undefined;
    const project = prepared ? { ...config, checkout: prepared.checkout } : config;
    const expectedBranch = prepared?.branch;
    const start = prepared ? checkoutBinding(project, expectedBranch) : binding;
    let dest: Destination;
    if (prepared && w) {
      verify("binding" in prepared ? prepared.binding === JSON.stringify(start) && start.head === w.head : start.head === prepared.start);
      dest = { thread: prepared.thread, branch: prepared.branch, run: prepared.run, count: prepared.count,
        model: prepared.model, task: true };
      await inspect(project, call, dest);
      if (w.stage === "ship") verifyRemote(project.checkout, dest.branch, start.head);
    } else dest = await destination(config, call, task, binding);
    await inspect(project, call, dest);
    const { prompt } = chatPrompt.parse(await relay({ action: "release", ...ticket, thread: dest.thread }));
    const current=await approvedCatalog(config,call);
    verify(current.models.includes(task.model));
    await inspectProject(config, call);
    await inspect(project, call, dest);
    if (w) {
      verify(current.choices?.includes(w.route));
      await verifySelection(call, dest.thread, w.route, !!dest.run);
      dest = { ...dest, priorModel: dest.model, model: task.model };
      await inspect(project, call, dest);
      await verifySelection(call, dest.thread, w.route);
    }
    const confirmChild=w && needsChild(w) ? await watchDelegation({
      projectId:project.projectId, thread:dest.thread, branch:dest.branch, checkout:project.checkout, model:task.model,
    },call) : undefined;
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
    writePrivateJson(receipt, sent, "replace");
    const deadline = Date.now() + (w ? 90 : 12) * 60_000;
    const attempted = new Set<string>();
    while (true) {
      verify(Date.now() < deadline);
      const result = z.object({ timedOut: z.boolean(), runId: key.nullish(), status: z.string().nullish() }).parse(
        await call("t3_thread_wait", { threadId: dest.thread, runId: sent.runId, timeoutMs: 10000,
          untilDelegatedWorkSettled: true }));
      if (result.timedOut || (w && result.runId === sent.runId && result.status === "waiting")) {
        const waiting=result.status==="waiting" && result.runId===sent.runId;
        const question=waiting && w && ["plan","implement","verify"].includes(w.stage)
          ? await inspectInquiry({turn:ticket.id,thread:dest.thread,run:sent.runId,model:task.model,count:dest.count+1,
              checkout:project.checkout,branch:dest.branch,projectId:project.projectId},call) : undefined;
        const receipt=await relay({ action: "heartbeat", ...ticket, ...(w ? {waiting} : {}),
          ...(question && !attempted.has(question.offer.ref) ? {inquiry:question.offer} : {}) });
        if (question && receipt && typeof receipt==="object" && "answers" in receipt &&
            !attempted.has(question.offer.ref)) {
          attempted.add(question.offer.ref);
          // Never send a second response, even if the acknowledgement is lost.
          const matched=await verifySelection(call,dest.thread,w!.route).then(()=>true,()=>false);
          if (matched && await question.respond(receipt).catch(()=>false)) continue;
        }
        if (!result.timedOut) await sleep(10000);
        continue;
      }
      verify(result.runId === sent.runId && result.status === "completed");
      break;
    }
    const delegation=await confirmChild?.(sent.runId);
    const completed = { ...dest, priorModel: undefined, run: sent.runId, count: dest.count + 1 };
    const text = await inspect(project, call, completed, true);
    const end = checkoutBinding(project, expectedBranch);
    verify(text && JSON.stringify({ ...end, head: start.head }) === JSON.stringify(start));
    if (w) await verifySelection(call, dest.thread, w.route);
    else verify(end.head === start.head);
    const completion = w ? taskResult(w, project.checkout, dest.branch, start.head, end.head, text) : undefined;
    const answer = completion ? reportText(completion.result) : text;
    writePrivateJson(path.join(config.directory, task.conversation + ".json"), {
      ...completed, binding: JSON.stringify(end), ...(w ? { checkout: project.checkout } : {})
    }, "replace");
    const finish = { action: "finish", ...ticket, thread: dest.thread, run: completed.run, answer,
      ...(completion ? { completion:{ ...completion, delegation } } : {}) } as const;
    // Only the exact result acknowledgement can be retried, never the T3 send.
    store?.save(finish);
    checkpointed = !!store;
    await relay(finish).catch(() => relay(finish));
    store?.clear();
    return true;
  } catch (error) {
    if (!checkpointed) await relay({ action: "stop", ...ticket }).catch(() => undefined);
    throw error;
  }
}
