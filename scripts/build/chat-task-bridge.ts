import { checkMode, supervised, taskMode, type TaskMode } from "./chat-access";
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { heldEditReport, report, unchangedTaskReport, validatePlan, revision, routes, taskBranch, taskLaunchTitle, verificationChecksLimit, type Route, type Workflow } from "../../lib/build/chat-task";
import { localGit } from "../../lib/build/worker-diagnostics";
import { readPrivateJson, writePrivateJson } from "../../lib/build/worker-storage";
import type { Assignment } from "../../lib/build/owner-chat-protocol";
import type { Connection } from "./owner-chat-bridge";

type Call = (tool: string, args: Record<string, unknown>) => Promise<unknown>;
const remote = z.string().regex(/^[^\s\x00-\x1f]{1,500}$/);
const base = "origin/release/studio-go-live";
function check(ok: unknown): asserts ok {
  if (!ok) throw Error("Unverified DearBuild task");
}
function selection(id: Route) {
  const [model, reasoningEffort] = routes[id];
  return { instanceId: "codex", model, options: { reasoningEffort } };
}
export async function verifySelection(call: Call, threadId: string, id: Route, change = false, runtimeMode: TaskMode = supervised) {
  const expected = selection(id);
  const request = change ? { threadId, modelSelection: expected } : { threadId };
  const receipt = await call("t3_thread_configure", request);
  // T3 can acknowledge a write with only a sequence number. That receipt
  // proves no settings. Read the same thread once, without another write.
  const acknowledged = change && z.object({sequence:z.number().int().nonnegative().safe()}).strict().safeParse(receipt).success;
  const settings = acknowledged ? await call("t3_thread_configure", {threadId}) : receipt;
  confirmSelection(settings,threadId,id,runtimeMode,"default");
}

// Ask-only runs keep supervised plan mode. This read cannot change a thread.
export async function verifyAskSelection(call: Call, threadId: string, id: Route) {
  confirmSelection(await call("t3_thread_configure",{threadId}),threadId,id,supervised,"plan");
}
function confirmSelection(settings:unknown, threadId:string, id:Route, runtimeMode:TaskMode, interaction:"plan"|"default") {
  const expected=selection(id);
  const response = z.object({ threadId: remote, interactionMode: z.literal(interaction), runtimeMode: z.literal(runtimeMode),
    modelSelection: z.object({ instanceId: z.literal("codex"), model: z.string(),
      options: z.union([z.array(z.object({ id: z.string(), value: z.unknown() })), z.object({ reasoningEffort: z.string() })]) })
  }).parse(settings);
  const { model, options } = response.modelSelection;
  if (Array.isArray(options)) check(options.filter(o => o.id === "reasoningEffort").length === 1);
  const effort = Array.isArray(options) ? options.find(o => o.id === "reasoningEffort")?.value : options.reasoningEffort;
  check(response.threadId === threadId && model === expected.model && effort === expected.options.reasoningEffort);
}
const saved = z.object({
  runtimeMode: taskMode.default(supervised), checkout: z.string(), binding: z.string(), thread: remote,
  run: remote, model: z.string(), count: z.number().int().positive(),
  // A settings write may succeed even if its acknowledgement never arrives.
  // Neither configuration changes the model recorded for the completed run.
  setup: z.object({before:remote, after:remote}).strict().optional(),
});

// T3 returns the thread before Git finishes creating the worktree. Only wait
// for the same empty reservation. Never repeat launch, release or send.
const reservation = z.object({
  threadId: remote, projectId: remote, status: z.enum(["preparing", "idle"]),
  runCount: z.literal(0), itemCount: z.literal(0), activeRunId: z.null(), latestRunId: z.null(),
  branch: z.string().nullable(), worktreePath: z.string().nullable(),
});
export async function waitForCheckout(call: Call, threadId: string, projectId: string, branch: string) {
  const deadline = performance.now() + 45_000;
  for (let attempt = 0; attempt < 46; attempt++) {
    const { thread } = z.object({ thread: reservation }).parse(
      await call("t3_thread_read", { threadId, limit: 1, maxCharsPerItem: 1, runLimit: 1 }));
    check(thread.threadId === threadId && thread.projectId === projectId && performance.now() < deadline);
    // Idle describes the absence of a run. Git can still be provisioning the checkout.
    if (thread.status === "idle" && thread.worktreePath !== null) {
      check(thread.branch === branch && path.isAbsolute(thread.worktreePath));
      return thread.worktreePath;
    }
    await sleep(Math.min(1000, 250 * (attempt + 1)));
  }
  throw Error("T3 checkout did not become ready");
}

export async function prepareTask(config: Connection, call: Call, task: Assignment) {
  const w = task.workflow;
  check(config.tasks && w && task.model === routes[w.route][0]);
  const branch = taskBranch(task.conversation);
  const file = path.join(config.directory, task.conversation + ".json");
  if (task.prior) {
    const receipt = saved.parse(readPrivateJson(file));
    checkMode(receipt, config.fullAccess, true);
    check((w.stage !== "plan" || w.revising) && receipt.thread === task.prior.thread && receipt.run === task.prior.run && receipt.checkout !== config.checkout);
    return { ...receipt, branch };
  }
  check(w.stage === "plan" && !w.revising);
  // Run the trusted project's budget check before asking T3 for a new checkout.
  execFileSync("python3", ["scripts/worktree-budget.py", "1"], {
    cwd: config.root, timeout: 10000, stdio: "ignore", env: { NODE_ENV: "production", PATH: process.env.PATH, HOME: process.env.HOME }
  });
  const runtimeMode: TaskMode = config.fullAccess ? "full-access" : supervised;
  writePrivateJson(file, { reserved: task.id, runtimeMode }, "create");
  const launch = z.object({ threadId: remote, projectId: remote, runId: z.null() }).parse(await call("t3_thread_launch", {
    clientRequestId: "dearbuild-open-" + task.conversation, title: taskLaunchTitle(task.conversation),
    projectId: config.projectId, modelSelection: selection(w.route), interactionMode: "default", runtimeMode,
    workspaceStrategy: { type: "worktree", branch, baseRef: base, startFromOrigin: true },
  }));
  check(launch.projectId === config.projectId);
  const checkout = await waitForCheckout(call, launch.threadId, config.projectId, branch);
  check(checkout !== config.checkout && checkout !== config.root);
  const start = localGit(config.root, "rev-parse", base + "^{commit}").trim();
  return { checkout, runtimeMode, thread: launch.threadId, run: null, model: task.model, count: 0, branch, start };
}

export class RemoteReadUnavailable extends Error {}

export function verifyRemote(checkout: string, branch: string, head: string) {
  // Read only the one task ref at the fixed Estio origin. Never push from the relay.
  const ref = "refs/heads/" + branch;
  const read = spawnSync("git", ["ls-remote", "--refs", "https://github.com/substo/estio.git", ref], {
    cwd: checkout, timeout: 15000, encoding: "utf8", stdio: ["ignore","pipe","ignore"],
    env: { NODE_ENV: "production", PATH: process.env.PATH, HOME: process.env.HOME, GIT_TERMINAL_PROMPT: "0", GIT_ALLOW_PROTOCOL: "https" }
  });
  // Only an unavailable read with no output is recoverable. A successful
  // empty response means the ref is missing. Never retry contradictory data.
  const timeout = (read.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT";
  if (read.stdout === "" && (timeout || (!read.error && read.status === 128)))
    throw new RemoteReadUnavailable("Task branch check unavailable");
  check(!read.error && read.status === 0 && read.stdout === head + "\t" + ref + "\n");
}

// Replans retain the first base. Compare the complete trees independently
// of the model's report, diff drivers, rename detection and ignored paths.
export function taskHasChanges(w: Workflow, checkout: string, head: string) {
  const start = revision.parse(w.base);
  check(revision.parse(w.head) === head);
  localGit(checkout, "merge-base", "--is-ancestor", start, head);
  const tree = (commit: string) => revision.parse(localGit(checkout, "rev-parse", "--verify", commit + "^{tree}").trim());
  return tree(start) !== tree(head);
}

function readTaskReport(text: string) {
  const source = text.trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
  let value: unknown;
  try { value = JSON.parse(source); }
  catch { return report.safeParse(undefined); }
  const parsed = report.safeParse(value);
  // A repeated verdict or finding can overwrite a failure in JSON.parse.
  // Count object fields outside quoted text, including escaped key spellings.
  // The strict report schema has bounded depth and no field defaults.
  const fields = (json: string) => json.replace(/"(?:[^"\\]|\\.)*"/g, "").split(":").length - 1;
  if (parsed.success && fields(source) !== fields(JSON.stringify(parsed.data))) return report.safeParse(undefined);
  return parsed;
}

export function taskResult(w: Workflow, checkout: string, branch: string, before: string, after: string, text: string) {
  const parsed = readTaskReport(text);
  // The caller has checked the completed run, binding, clean tree and model.
  // A new commit alone never proves that the approved edit succeeded.
  if (w.stage === "implement") {
    const head = revision.parse(after);
    check(w.head === before);
    if (head !== before) {
      localGit(checkout, "merge-base", "--is-ancestor", before, head);
      localGit(checkout, "diff", "--check", before, head);
      check(localGit(checkout, "diff", "--name-only", before, head).trim());
    }
    if (parsed.success && validatePlan(w, parsed.data) && parsed.data.ok === (head !== before))
      return {head,result:parsed.data};
    const result = heldEditReport(w,head);
    check(result);
    return {head,result};
  }
  // Never send rejected output to the server or infer success from prose.
  if (!parsed.success || !validatePlan(w, parsed.data)) {
    check(after === before);
    if (w.stage === "verify") {
      check(w.head === before);
      return {head:revision.parse(after),result:report.parse({ok:false,steps:[],
        what:"DearBuild could not read the verification report.",
        why:!parsed.success && parsed.error.issues.some(issue => issue.code === "too_big" && issue.path[0] === "checks")
          ? `The verification evidence exceeded ${verificationChecksLimit} characters.`
          : "T3 finished, but the reply did not contain a valid report.",
        how:"Choose Verify again to repeat the checks on this commit. Request a new plan only if the work needs to change.",
        checks:"The local commit did not change. Verification remains incomplete. Push is blocked."})};
    }
    check(w.stage === "plan");
    const unavailable = w.directOnly && parsed.data?.modelPlan?.steps.some(step => step.delegate);
    return {head:revision.parse(after),result:report.parse({ok:false,steps:[],
      what:"DearBuild could not verify the plan.",
      why: unavailable ? "The plan required a subagent that T3 could not confirm." :
        "The reply did not contain a valid set of steps and model choices.",
      how:"Request a new plan in this chat. Review it before any edits start.",
      checks:"The task commit did not change."})};
  }
  const result = parsed.data;
  const head = revision.parse(after);
  check(head === before);
  if (w.stage === "verify" && result.ok && !taskHasChanges(w, checkout, head))
    return { head, result: unchangedTaskReport };
  if (w.stage === "push" && result.ok) verifyRemote(checkout, branch, head);
  return { head, result };
}
