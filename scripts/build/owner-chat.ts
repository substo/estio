/** Dedicated outbound Mac bridge. No Build worker credentials, operator commands or job polling. */
import {rootHeader} from "../../lib/build/thread-identity";
import path from "node:path";
import { workReleaseHeader } from "../../lib/build/work-release";
import { deploymentHeaders } from "./deployment-queue";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import {digest,readerHeader} from "../../lib/build/context-api";
import {summaryProvider} from "./thread-knowledge";
import {rootSettlementHeader,syncHeader} from "../../lib/build/thread-sync";
import { backgroundHeader, trackingHeader } from "../../lib/build/tracked-threads";
import { chatModel, reopenHeader, settlementDetailHeader, taskAccessHeader, type TaskAccess } from "../../lib/build/owner-chat-api";
import { checkRelay, PreflightError } from "./chat-preflight";
import { buildId, type RelayRequest, type PreflightRequest } from "../../lib/build/owner-chat-protocol";
import { privateDirectory, workerStorage } from "../../lib/build/worker-storage";
import { approvedCatalog, checkoutBinding, inspectProject, runChatPoll } from "./owner-chat-bridge";
import { connectT3, openT3, T3ConsentError } from "./t3-mcp";

// Keep the original errors for the recovery logic. The launch agent log must
// never include error text, request data, response bodies or credentials.
let phase = "configuration";
const failures = new WeakMap<Error, string>();
function failure(error: unknown, label: string): never {
  if (error instanceof Error) failures.set(error, label);
  throw error;
}

async function main() {
  const [mode, ...extra] = process.argv.slice(2);
  const grant = mode === "--connect" && extra.length === 1 && extra[0] === "--full-access";
  if (mode === "--preflight") {
    if (extra.length !== 1 || !buildId.safeParse(extra[0]).success)
      throw new PreflightError("Specify --preflight followed by the expected Next build ID.");
  } else if (!grant && (extra.length || !["--connect", "--check", "--once", "--run"].includes(mode))) {
    throw new Error("Specify --connect [--full-access], --check, --preflight BUILD_ID, --once or --run.");
  }
  const directory = path.join(workerStorage(process.env).checkpointDir, "ask-ai");
  privateDirectory(directory, mode !== "--preflight");
  if (mode === "--connect") {
    console.log("Review the DearBuild request on this Mac in the next three minutes.");
    if (grant) console.log("Choose Full access for new tasks. Agents can run Mac commands outside the checkout.");
    await connectT3(directory, grant ? z.string().min(1).parse(process.env.DEARBUILD_T3_PROJECT) : undefined);
    console.log("T3 Code approved this Mac connection. No question was sent.");
    return;
  }
  const tasks = process.env.DEARBUILD_CHAT_TASKS_ENABLED === "1";
  const allowed = process.env.DEARBUILD_CHAT_MODELS?.split(",") ?? [];
  const astraInput = process.env.DEARBUILD_CHAT_ASTRA_INPUT === "1";
  const taskModels = tasks ? process.env.DEARBUILD_CHAT_TASK_MODELS?.split(",") ?? allowed : [];
  if (astraInput && (!allowed.length || allowed.includes("gpt-6.3-astra") || !taskModels.includes("gpt-6.3-astra")))
    throw new PreflightError("Astra input requires a separate task grant in addition to the existing chat list.");
  const config = z.object({
    projectId: z.string().min(1), directory: z.string(), root: z.string().min(1), checkout: z.string().min(1),
    models: z.array(chatModel).min(1).max(16),
  }).parse({
    projectId: process.env.DEARBUILD_T3_PROJECT, root: process.env.DEARBUILD_T3_ROOT,
    directory, checkout: process.env.DEARBUILD_CHAT_CHECKOUT, models: [...new Set([...allowed, ...taskModels])]
  });
  phase = "checkout validation";
  checkoutBinding(config);
  const fullAccess = tasks && process.env.DEARBUILD_CHAT_FULL_ACCESS === "1";
  phase = "T3 authorization";
  const reader=fullAccess ? digest.optional().parse(process.env.DEARBUILD_MAC_CONTEXT_ID) : undefined;
  const local = await openT3(directory, fullAccess ? config.projectId : undefined);
  const call: typeof local.call = async (tool, args) => {
    try { return await local.call(tool, args); }
    catch (error) {
      const label = tool === "t3_project_list" ? "project lookup" :
        tool === "orchestrator_capabilities" ? "model lookup" :
        tool === "t3_thread_send" ? "prompt submission" :
        tool === "t3_thread_wait" ? "run monitoring" : "thread operation";
      failure(error, "T3 " + label);
    }
  };
  try {
    phase = "T3 project verification";
    await inspectProject(config, call);
    phase = "T3 model verification";
    const {models,choices,subagents}=await approvedCatalog({...config,tasks,taskModels}, call);
    if (tasks && (mode === "--check" || mode === "--preflight"))
      console.log("New task permissions:", fullAccess ? "Full access" : "Supervised");
    if (tasks && (mode === "--check" || mode === "--preflight")) console.log("T3 subagents:", subagents ? "available" : "unavailable");
    if (tasks && (mode==="--check" || mode==="--preflight")) {
      const ready=choices?.includes("sol-low") && (await summaryProvider.readiness()).ready;
      console.log("Thread analysis:",ready?"subscription ready":"unavailable");
    }
    if (mode === "--check") {
      console.log("T3 Code verified the project. Allowed models:", models.join(", "));
      if (choices) console.log("Task routes:", choices.join(", "));
      return;
    }
    phase = "relay configuration";
    const key = z.string().regex(/^[a-f0-9]{64}$/).parse(process.env.DEARBUILD_CHAT_RELAY_SECRET);
    // Older servers validate strict request bodies. Attach diagnostic codes
    // only for a claim that advertised support. Never retry a report.
    let detailClaim: string | undefined;
    let supportsReopen=false;
    const relay = async (input: RelayRequest | PreflightRequest, access?: TaskAccess) => {
      if (input.action === "poll") supportsReopen=false;
      if (input.action === "settle-next") {
        detailClaim = undefined;
        if(!supportsReopen) input={action:"settle-next"};
      }
      if (!supportsReopen && input.action==="stop" && input.settledPrior) input={...input,settledPrior:undefined};
      if (input.action === "settle-result" && input.claim !== detailClaim) input = {...input,hold:undefined};
      const signal = AbortSignal.timeout(15000);
      const stage = "web " + input.action;
      const response = await fetch("https://estio.co/api/build/chat-relay", {
        method: "POST", redirect: "error", cache: "no-store", signal,
        headers: { ...(input.action==="poll" || input.action==="heartbeat" ? deploymentHeaders() : {}),
          ...(tasks && fullAccess && (input.action==="poll" || input.action==="sync-check" || input.action==="sync-result") ? {[workReleaseHeader]:"v1"} : {}),
          ...((input.action==="poll" && settle || input.action==="sync-check" || input.action==="sync-result") ? {[rootSettlementHeader]:"v2"} : {}), ...(input.action==="poll" ? {...(reader ? {[readerHeader]:reader} : {}),[rootHeader]:"v1",[trackingHeader]:"v1",[backgroundHeader]:"v1","x-dearbuild-coverage":"v1","x-dearbuild-analysis":"v1","x-dearbuild-backfill":"v1",[syncHeader]:"v1"} : {}), ...(access ? {[taskAccessHeader]:access} : {}), Authorization: "Bearer " + key, "Content-Type": "application/json" }, body: JSON.stringify(input),
      }).catch(error => failure(error, stage + (signal.aborted ? " (timeout)" : " (connection failed)")));
      if (response.status !== 200) failure(new Error("Relay rejected the request"), stage + " (HTTP " + response.status + ")");
      try {
        const data: unknown = await response.json();
        if (input.action === "poll") supportsReopen=response.headers.get(reopenHeader)==="v1";
        if (input.action === "settle-next" && data && response.headers.get(settlementDetailHeader)==="v1")
          detailClaim = z.object({claim:z.string().uuid()}).parse(data).claim;
        if (input.action === "stop" || input.action === "finish") z.object({ ok: z.literal(true) }).strict().parse(data);
        return data;
      } catch (error) {
        failure(error, stage + (signal.aborted ? " (timeout)" : " (invalid response)"));
      }
    };
    if (mode === "--preflight") {
      const result = await checkRelay(extra[0], directory, allowed, taskModels, { models, choices, astraInput }, async () => {
        const response = await fetch("https://estio.co/api/version", {
          redirect: "error", cache: "no-store", signal: AbortSignal.timeout(15000),
        });
        if (response.status !== 200) throw new PreflightError("Cannot check the public version.");
        return z.object({buildId}).parse(await response.json()).buildId;
      }, relay);
      console.log("Build", result.buildId, "matches. No active or queued work at this check.");
      console.log("Chat models", result.models.join(", "), "Task routes", result.routes.join(", "));
      if (result.expired) console.warn("Expired entries require separate review. Count", result.expired);
      return;
    }
    phase = "T3 permission check";
    const interrupt=tasks ? await local.interruptCapability() : undefined;
    const settle=tasks ? await local.settleCapability() : undefined;
    phase = "local task processing";
    do {
      const handled = await runChatPoll({ ...config, chatModels:allowed, astraInput, tasks, taskModels, fullAccess, interrupt, settle, reopen:settle?.reopen }, call, relay, key);
      if (mode === "--once") return;
      await sleep(handled ? 1000 : 12000);
    } while (true);
  } finally { await local.close(); }
}

main().catch(error => {
  if (process.argv[2] === "--preflight") {
    console.error(error instanceof PreflightError ? error.message :
      "Cannot verify the Mac, T3 connection and private relay. Check the build, credentials and installed versions.");
  } else if (process.argv[2] === "--connect") {
    if (error instanceof T3ConsentError) console.error(error.message);
    else console.error("T3 Code did not confirm the connection. Check that T3 Code is running and repeat --connect when ready.");
  } else if (process.argv[2] === "--run" || process.argv[2] === "--once") {
    const reason = error instanceof Error ? failures.get(error) : undefined;
    console.error(new Date().toISOString(), "Ask AI stopped during " + (reason ?? phase) + ". Check the original chat before sending again.");
  } else console.error("Ask AI stopped. Check local authorization, the dedicated checkout, model access and relay settings. Verify any outstanding turn before sending again.");
  process.exitCode = 1;
});
