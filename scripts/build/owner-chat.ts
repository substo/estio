/** Dedicated outbound Mac bridge. No Build worker credentials, operator commands or job polling. */
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { chatModel, taskAccessHeader, type TaskAccess } from "../../lib/build/owner-chat-api";
import { checkRelay, PreflightError } from "./chat-preflight";
import { buildId, type RelayRequest, type PreflightRequest } from "../../lib/build/owner-chat-protocol";
import { privateDirectory, workerStorage } from "../../lib/build/worker-storage";
import { approvedCatalog, checkoutBinding, inspectProject, runChatPoll } from "./owner-chat-bridge";
import { connectT3, openT3, T3ConsentError } from "./t3-mcp";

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
  checkoutBinding(config);
  const fullAccess = tasks && process.env.DEARBUILD_CHAT_FULL_ACCESS === "1";
  const local = await openT3(directory, fullAccess ? config.projectId : undefined);
  try {
    await inspectProject(config, local.call);
    const {models,choices,subagents}=await approvedCatalog({...config,tasks,taskModels}, local.call);
    if (tasks && (mode === "--check" || mode === "--preflight"))
      console.log("New task permissions:", fullAccess ? "Full access" : "Supervised");
    if (tasks && (mode === "--check" || mode === "--preflight")) console.log("T3 subagents:", subagents ? "available" : "unavailable");
    if (mode === "--check") {
      console.log("T3 Code verified the project. Allowed models:", models.join(", "));
      if (choices) console.log("Task routes:", choices.join(", "));
      return;
    }
    const key = z.string().regex(/^[a-f0-9]{64}$/).parse(process.env.DEARBUILD_CHAT_RELAY_SECRET);
    const relay = async (input: RelayRequest | PreflightRequest, access?: TaskAccess) => {
      const response = await fetch("https://estio.co/api/build/chat-relay", {
        method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(15000),
        headers: { ...(access ? {[taskAccessHeader]:access} : {}), Authorization: "Bearer " + key, "Content-Type": "application/json" }, body: JSON.stringify(input),
      });
      if (response.status !== 200) throw new Error("Relay rejected the request");
      const data: unknown = await response.json();
      if (input.action === "stop" || input.action === "finish") z.object({ ok: z.literal(true) }).strict().parse(data);
      return data;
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
    const interrupt=tasks ? await local.interruptCapability() : undefined;
    do {
      const handled = await runChatPoll({ ...config, chatModels:allowed, astraInput, tasks, taskModels, fullAccess, interrupt }, local.call, relay, key);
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
  } else console.error("Ask AI stopped. Check local authorization, the dedicated checkout, model access and relay settings. Verify any outstanding turn before sending again.");
  process.exitCode = 1;
});
