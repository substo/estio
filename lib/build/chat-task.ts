import { inquiryView } from "./chat-inquiry";
import { z } from "zod";

// The server and Mac must also admit every selected route. Never substitute a model.
export const routes = {
  "sol-low": ["gpt-6.2-sol", "low"], "sol-medium": ["gpt-6.2-sol", "medium"], "sol-high": ["gpt-6.2-sol", "high"],
  "astra-low": ["gpt-6.3-astra", "low"], "astra-medium": ["gpt-6.3-astra", "medium"], "astra-high": ["gpt-6.3-astra", "high"],
} as const;
export type Route = keyof typeof routes;
export const routeIds = Object.keys(routes) as [Route, ...Route[]];
export const route = z.enum(routeIds);
export const routeLabel = (id: Route) => routes[id][0].slice(4).split("-").reverse().join(" ").replace(/^./, c => c.toUpperCase()) + " · " + routes[id][1];
export const preferences = z.object({
  plan: route, easy: route, standard: route, hard: route, verify: route,
}).strict();
export type Preferences = z.infer<typeof preferences>;
export const defaults: Preferences = { plan: "astra-high", easy: "sol-low", standard: "sol-medium", hard: "astra-low", verify: "sol-high" };
export const taskOptions = z.object({
  models: preferences, mode: z.enum(["review", "auto"]), push: z.boolean(),
  execution: z.enum(["single", "steps", "agents", "adaptive"]),
  maxSteps: z.number().int().min(1).max(6).optional(),
  independent: z.literal(true).optional(),
}).strict();
export type TaskOptions = z.infer<typeof taskOptions>;
export const revision = z.string().regex(/^[a-f0-9]{40}$/);
const stage = z.enum(["plan", "implement", "verify", "push", "ship"]);
export type Stage = z.infer<typeof stage>;
const briefLimit = 500;
// Escaped lone surrogates can survive JSON.parse but cannot reach chat history.
const reportTextField = (limit: number) => z.string().trim().min(1).max(limit).regex(/^[^\0\uD800-\uDFFF]+$/u);
const brief = reportTextField(briefLimit);
// Keep the full verification evidence, including any finding at the end.
export const verificationChecksLimit = 1200;
const step = z.object({ title: brief, difficulty: z.enum(["easy", "standard", "hard"]) }).strict();
const modelChoice = z.object({ route, reason: brief }).strict();
const modelPlan = z.object({
  steps: z.array(modelChoice.extend({ delegate: z.boolean() })).min(1).max(6), verify: modelChoice,
}).strict();
export type ModelPlan = z.infer<typeof modelPlan>;
export function plannedRoutes(plan: ModelPlan) {
  return [...plan.steps.map(s => s.route), plan.verify.route];
}
export const report = z.object({
  question: brief.optional(), ok: z.boolean(), what: brief, why: brief, how: brief,
  checks: reportTextField(verificationChecksLimit),
  steps: z.array(step).max(6), modelPlan: modelPlan.optional(),
}).strict();
export type Report = z.infer<typeof report>;
export const taskCommand = z.discriminatedUnion("stage", [
  z.object({ stage: z.literal("plan"), planner: z.literal(true), options: taskOptions, reviseFrom: revision.optional(),
    savedModelsVersion: z.string().regex(/^[0-9a-f]{64}$/).optional(), scopeReview: z.string().regex(/^[0-9a-f]{64}$/).optional() }).strict(),
  z.object({ stage: z.literal("implement"), head: revision, route, approve: modelPlan.optional(),
    useRoutes: z.array(route).min(2).max(7).optional() }).strict(),
  z.object({ stage: z.literal("verify"), head: revision, route, recheck:z.literal(true).optional(),
    secondReview:z.literal(true).optional() }).strict(),
  z.object({ stage: z.literal("push"), head: revision, reapprove:z.literal(true).optional() }).strict(),
  z.object({ stage: z.literal("ship"), head: revision, reapprove:z.literal(true).optional() }).strict(),
]);
export type Command = z.infer<typeof taskCommand>;
export const delegation = z.enum(["confirmed","unconfirmed"]);
export const workflow = z.object({
  interrupt: z.enum(["available","requested","released","stopped","expired","finished"]).optional(),
  directOnly: z.literal(true).optional(),
  modelReported: z.literal(true).optional(),
  stage, options: taskOptions, route, index: z.number().int().min(0).max(5), steps: z.array(step).max(6),
  // Absent on existing tasks. Never expand an earlier step-only approval.
  declined: z.literal(true).optional(), cancelled: z.literal(true).optional(),
  guidance: z.object({
    version: z.string().regex(/^[a-f0-9]{64}$/), label: z.string().max(512).optional(),
    match: z.enum(["explicit","advisory","none"]), count: z.number().int().nonnegative(),
    review: z.boolean(), difference:z.literal(true).optional(), requestedAutomaticPush:z.boolean().optional()
  }).strict().optional(),
  inquiry: inquiryView.optional(), delegation:delegation.optional(),
  guidanceChanged: z.literal(true).optional(),
  revising: z.literal(true).optional(), waiting: z.literal(true).optional(), paused: z.literal(true).optional(),
  candidates: z.array(route).min(1).max(6).optional(), modelPlan: modelPlan.optional(),
  base: revision.optional(), head: revision.optional(), result: report.optional(), automatic: z.boolean(),
}).strict();
export type Workflow = z.infer<typeof workflow>;
export const labels = {
  plan: "Plan", implement: "Implement", verify: "Verify", push: "Push branch", ship: "Request deployment",
};
export function validatePlan(w: Workflow, result: Report) {
  const plan = result.modelPlan;
  if (w.stage !== "verify" && result.checks.length > briefLimit) return false;
  if (result.question && (result.ok || w.stage === "ship" || w.stage === "push")) return false;
  if (result.steps.length > (w.options.maxSteps ?? 6)) return false;
  if (w.stage !== "plan") return !plan && !result.steps.length;
  if (!result.ok) return !plan && !result.steps.length;
  if (!result.steps.length || (w.options.execution === "single" && result.steps.length !== 1)) return false;
  if (w.directOnly && (w.options.independent || plan?.steps.some(step => step.delegate))) return false;
  const candidates = w.candidates;
  if (!candidates) return !plan && w.options.execution !== "adaptive";
  return !!plan && plan.steps.length === result.steps.length &&
    plannedRoutes(plan).every(r => candidates.includes(r));
}

export function delegatedStep(w: Workflow) {
  return w.stage === "implement" && (w.modelPlan ? w.modelPlan.steps[w.index].delegate : w.options.execution === "agents");
}

// Only fixed plans bind later model choices. Earlier steps already have receipts.
export function requiredRoutes(w: Workflow): Route[] {
  return w.stage === "implement" && w.modelPlan
    ? [w.route, ...w.modelPlan.steps.slice(w.index + 1).map(step => step.route), w.modelPlan.verify.route]
    : [w.route];
}

// Check the remaining approved work, including verification, before editing.
export function requiresSubagents(w: Workflow) {
  if (w.stage === "push" || w.stage === "ship") return false;
  if (w.options.independent) return true;
  return w.stage === "implement" && (w.modelPlan
    ? w.modelPlan.steps.slice(w.index).some(step => step.delegate)
    : w.options.execution === "agents");
}

export function needsChild(w: Workflow) {
  return delegatedStep(w) || (w.stage === "verify" && w.options.independent === true);
}

// Only an observed direct run on an approved step can use this receipt.
// The Mac verifies Git ancestry and the tree before reporting a new head.
export function heldEditReport(w: Workflow, head: string): Report | undefined {
  const step = w.modelPlan?.steps[w.index];
  if (w.stage !== "implement" || !w.head || !w.base || !step || step.delegate ||
      step.route !== w.route || w.modelPlan?.steps.length !== w.steps.length) return;
  const changed = head !== w.head;
  return {
    ok:false, steps:[],
    what:changed ? "A local commit needs review." : "No new commit was recorded.",
    why:"T3 finished, but DearBuild could not confirm the edit from its report.",
    how:"Request a new plan to check the work before any more edits.",
    checks:(changed ? "Local change from " + w.head + " to " + head + "." : "The commit stayed at " + head + ".") +
      " Verification and push are blocked.",
  };
}

// Stopping a parent does not establish that its delegated work stopped.
export function mayInterrupt(w:Workflow) {
  return ["plan","implement","verify"].includes(w.stage) && !needsChild(w) && !w.result;
}

export function missingChildEvidence(w: Workflow) {
  return !!w.result?.ok && needsChild(w) && w.delegation!=="confirmed";
}

// A correction preserves the checkout and original comparison base. It grants no
// permission to repeat a push, a deployment or any previously approved edits.
export function revisionRequest(w: Workflow, stopped = false, saved?: {version:string; models:Preferences}): Extract<Command,{stage:"plan"}> | undefined {
  if (!w.head || (!w.result && !(stopped && w.base)) || w.cancelled || w.declined || w.stage === "ship" || w.stage === "push") return;
  return { stage: "plan", planner: true, reviseFrom: w.head,
    ...(saved ? {savedModelsVersion:saved.version} : {}),
    options: { ...w.options, models:saved?.models ?? w.options.models, mode: "review", execution: "adaptive", push: false } };
}

// The relay records this instead of a passing model report when all the edits
// together leave the original Git tree intact. More tests on the same pair of
// immutable commits cannot recover a missing change.
export const unchangedTaskReport: Report = {
  ok:false, steps:[],
  what:"The final files match the start of this task.",
  why:"The edits left no change to publish.",
  how:"Explain the missing change and request a revised plan in this chat.",
  checks:"The Mac compared the original and final Git trees. Push is blocked.",
};

// A retry is an explicit owner action, never a continuation of automatic work.
// A stopped check requires separate proof that the server released no prompt.
export function verificationRequest(w: Workflow, stopped = false) {
  if (w.stage !== "verify" || !w.head || !w.base || !w.modelPlan || !w.steps.length ||
      w.index !== w.steps.length - 1 || w.modelPlan.steps.length !== w.steps.length ||
      w.route !== w.modelPlan.verify.route || w.guidanceChanged || w.guidance?.review || w.paused ||
      w.cancelled || w.declined || w.waiting || w.inquiry || w.interrupt) return;
  if (stopped) {
    if (w.result || w.modelReported || w.delegation) return;
  } else if (w.result?.ok !== false || w.result.question || !validatePlan(w,w.result) ||
      (w.result.what === unchangedTaskReport.what && w.result.checks === unchangedTaskReport.checks) ||
      (needsChild(w) && w.delegation !== "confirmed")) return;
  return {stage:"verify", recheck:true, head:w.head, route:w.route} as const;
}

// An extra review can only follow a completed check. It never grants another
// edit, permission to push, or the right to continue without a fresh reviewer.
export function secondReviewRequest(w: Workflow, selected: Route) {
  if (w.stage !== "verify" || !w.head || !w.base || !w.modelPlan || !w.steps.length ||
      w.index !== w.steps.length - 1 || w.modelPlan.steps.length !== w.steps.length ||
      w.route !== w.modelPlan.verify.route || !w.candidates?.includes(selected) ||
      w.options.push || w.options.execution !== "adaptive" || w.waiting || w.inquiry || w.interrupt ||
      !w.result?.ok || !validatePlan(w,w.result) || nextCommand(w)?.stage !== "push") return;
  return {stage:"verify",secondReview:true,head:w.head,route:selected} as const;
}

function freshReview(w: Workflow, selected: Route): Workflow {
  return {...w,route:selected,automatic:false,result:undefined,modelReported:undefined,delegation:undefined,
    options:{...w.options,mode:"review",push:false,independent:true},
    modelPlan:{steps:w.modelPlan!.steps,verify:{route:selected,reason:"Owner requested a second review."}}};
}

function secondReviewText(w: Workflow) {
  return "Request a fresh review with " + routeLabel(w.route) + " on " + w.head + ". No edits or push.";
}

export function canAutomate(w: Workflow, command: Command) {
  if ("reapprove" in command && command.reapprove) return false;
  if (command.stage === "verify" && (command.recheck || command.secondReview)) return false;
  if (w.paused || missingChildEvidence(w)) return false;
  if (command.stage === "ship" || command.stage === "plan") return false;
  if (command.stage === "push") return w.options.mode === "auto" && w.options.push;
  // The only way into a new reviewed implementation is the owner's full plan approval.
  return w.options.mode === "auto" || (!!w.modelPlan && w.stage === "implement");
}

export function nextCommand(w: Workflow): Command | undefined {
  if (missingChildEvidence(w) || w.cancelled || w.declined || w.paused || w.guidanceChanged || w.guidance?.review || !w.result?.ok || !w.head) return;
  const { head, options: { models }, steps, index, modelPlan } = w;
  if (w.candidates && (!modelPlan || modelPlan.steps.length !== steps.length)) return;
  if (w.stage === "plan" || w.stage === "implement" && index + 1 < steps.length) {
    const i = w.stage === "plan" ? 0 : index + 1;
    if (steps[i]) return { stage: "implement", head, route: modelPlan ? modelPlan.steps[i].route : models[steps[i].difficulty],
      ...(modelPlan && w.stage === "plan" && w.options.mode === "review" ? { approve: modelPlan } : {}) };
  }
  if (w.stage === "implement") return { stage: "verify", head, route: modelPlan?.verify.route ?? models.verify };
  if (w.stage === "verify") return { stage: "push", head };
  if (w.stage === "push") return { stage: "ship", head };
}
// Include verification, an optional push and a guarded release request. The
// database bounds the conversation. Never start a plan we cannot finish.
export const conversationLimit = 50;
export function turnsNeeded(next: Workflow) {
  switch (next.stage) {
    case "plan": return 1 + (next.options.maxSteps ?? 6) + 3;
    case "implement": return next.steps.length - next.index + 3;
    case "verify": return 3;
    case "push": return 2;
    case "ship": return 1;
  }
}
// The owner can change only the model for each existing step and the final check.
// The original plan, reasons, delegation and saved preferences remain in the plan turn.
function reviewedModels(w: Workflow, selected: Route[]): ModelPlan | undefined {
  const proposal = w.modelPlan;
  if (w.stage !== "plan" || w.options.mode !== "review" || w.options.execution !== "adaptive" ||
      w.options.push || !proposal || !w.result?.ok || !validatePlan(w,w.result) ||
      JSON.stringify(w.result.modelPlan) !== JSON.stringify(proposal) ||
      JSON.stringify(w.result.steps) !== JSON.stringify(w.steps) ||
      selected.length !== proposal.steps.length + 1 || !selected.every(r => w.candidates?.includes(r)) ||
      plannedRoutes(proposal).every((r,i) => r === selected[i])) return;
  const choose = (choice: ModelPlan["verify"], route: Route) => route === choice.route ? choice :
    { route, reason: "Owner selected for this plan instead of " + routeLabel(choice.route) + "." };
  return {
    steps: proposal.steps.map((step,i) => ({...choose(step,selected[i]), delegate:step.delegate})),
    verify: choose(proposal.verify,selected[proposal.steps.length]),
  };
}

// This text is also the stored owner receipt. Keep it stable for history replay.
const approvalPrefix = "Approve this plan with these models only for this task. ";
function modelApprovalText(plan: ModelPlan) {
  return approvalPrefix +
    plan.steps.map((s,i) => "Step " + (i+1) + " · " + routeLabel(s.route)).join(". ") +
    ". Verification · " + routeLabel(plan.verify.route) + ".";
}

export function advance(command: Command, prior?: Workflow, automatic = false, stopped = false): Workflow {
  if (command.stage === "plan" && command.savedModelsVersion && !command.reviseFrom)
    throw Error("Saved model changes require a revision");
  if (command.stage === "plan" && command.scopeReview && (!command.reviseFrom || !prior?.guidance?.review ||
      prior.stage !== "plan" || prior.guidance.match !== "explicit" || prior.guidanceChanged || stopped))
    throw Error("Scope confirmation needs the current plan");
  if (command.stage === "plan" && !automatic && command.reviseFrom) {
    const expected = prior && revisionRequest(prior, stopped);
    if (!prior || !expected || expected.stage !== "plan" || command.reviseFrom !== expected.reviseFrom ||
        command.options.independent !== prior.options.independent || command.options.maxSteps !== prior.options.maxSteps ||
        command.options.mode !== "review" || command.options.push || command.options.execution !== "adaptive" ||
        (!command.savedModelsVersion && Object.keys(defaults).some(k =>
          command.options.models[k as keyof Preferences] !== prior.options.models[k as keyof Preferences])))
      throw Error("Revision needs the current task and a new review");
    return { stage: "plan", revising: true, base: prior.base, head: prior.head, route: command.options.models.plan,
      index: 0, steps: [], options: command.options, automatic: false };
  }
  if (!prior && command.stage === "plan" && !automatic) {
    if (command.options.execution !== "adaptive") throw Error("The planner selects the steps");
    if (command.options.mode === "review" && command.options.push) throw Error("Push needs separate approval");
    return { stage: "plan", route: command.options.models.plan, index: 0, steps: [], options: command.options, automatic };
  }
  if (!prior || command.stage === "plan") throw Error("A task needs its own plan");
  if ("reapprove" in command && command.reapprove) {
    const expected=stopped && handoffRequest(prior);
    if (automatic || !expected || expected.stage!==command.stage || expected.head!==command.head)
      throw Error("Only the owner can approve an undelivered handoff again");
    return {...prior,automatic:false};
  }
  if (command.stage === "verify" && command.secondReview) {
    if (automatic || stopped || command.recheck || command.head !== prior.head || !secondReviewRequest(prior,command.route))
      throw Error("A second review needs the verified commit and an explicit owner request");
    return freshReview(prior,command.route);
  }
  if (command.stage === "verify" && command.recheck) {
    const retry = verificationRequest(prior, stopped);
    if (!retry || automatic || retry.head !== command.head || retry.route !== command.route)
      throw Error("Verification needs a failed or undelivered check");
    return {...prior, result:undefined, delegation:undefined, modelReported:undefined,
      options:{...prior.options,mode:"review",push:false},automatic:false};
  }
  const expected = nextCommand(prior);
  if (!expected || expected.stage !== command.stage || command.head !== prior.head ||
      automatic && !canAutomate(prior, command))
    throw Error("Invalid task transition");
  if (command.stage === "implement" && expected.stage === "implement" &&
      JSON.stringify(command.approve) !== JSON.stringify(expected.approve)) throw Error("Plan approval mismatch");
  let approved: ModelPlan | undefined;
  if (command.stage === "implement" && command.useRoutes) {
    approved = reviewedModels(prior,command.useRoutes);
    if (automatic || stopped || !command.approve || !approved) throw Error("Invalid model selection");
  }
  if (prior.modelPlan && "route" in command && "route" in expected && command.route !== (approved?.steps[0].route ?? expected.route))
    throw Error("Model differs from the plan");
  return { ...prior, interrupt:undefined, modelReported:undefined, directOnly:undefined, delegation:undefined, revising: undefined, waiting: undefined, stage: command.stage, index: prior.index + Number(prior.stage === "implement" && command.stage === "implement"),
    ...(approved && {modelPlan:approved}), route: "route" in command ? command.route : prior.route, result: undefined, automatic };
}
export function taskText(w: Workflow, command?: Command) {
  if (command?.stage === "verify" && command.secondReview) return secondReviewText(w);
  if (command?.stage === "implement" && command.useRoutes && w.modelPlan) return modelApprovalText(w.modelPlan);
  if (w.stage === "implement" && w.modelPlan && w.index === 0 && !w.automatic)
    return "Approve the plan and models for implementation and verification";
  return w.stage === "implement" ? "Implement step " + (w.index + 1) + " · " + w.steps[w.index].title :
    labels[w.stage] + " · " + w.head?.slice(0, 9);
}
export const delayedTaskLabel = "Waiting for a Mac update";

// The owner can find a native-only request without exposing a remote thread ID.
export function taskLaunchTitle(conversation: string) { return "DearBuild task · " + conversation.slice(0, 8); }
export function taskBranch(conversation: string) { return "t3/dearbuild-" + conversation; }
// Use the last uninterrupted implementation sequence. A revision or another
// attempt must never borrow a previous verification or push receipt.
type Receipt = { status: string; question?: string; workflow?: Workflow | null };

export function matchesVerificationRetry(w:Workflow,current:Workflow,stopped=false,question?:string) {
  if (JSON.stringify(current.candidates) !== JSON.stringify(w.candidates)) return false;
  if (w.result?.ok) {
    if (stopped || !secondReviewRequest(w,current.route) || question !== secondReviewText(current)) return false;
    const expected = freshReview(w,current.route);
    return current.stage === "verify" && !current.automatic && current.head === expected.head &&
      current.base === expected.base && current.index === expected.index &&
      current.guidance?.version === expected.guidance?.version &&
      JSON.stringify(current.steps) === JSON.stringify(expected.steps) &&
      JSON.stringify(current.modelPlan) === JSON.stringify(expected.modelPlan) &&
      JSON.stringify(current.options) === JSON.stringify(expected.options);
  }
  return !!verificationRequest(w,stopped) && !current.automatic &&
    current.stage === "verify" && current.head === w.head && current.base === w.base &&
    current.route === w.route && current.index === w.index &&
    current.guidance?.version === w.guidance?.version &&
    JSON.stringify(current.modelPlan) === JSON.stringify(w.modelPlan) &&
    JSON.stringify(current.steps) === JSON.stringify(w.steps) &&
    JSON.stringify(current.options) === JSON.stringify({...w.options,mode:"review",push:false});
}

// Follow consecutive checks of one commit. A pass requires explicit consent
// for a fresh reviewer. An unsent or failed check keeps its approved model.
function verificationHistory(previous: readonly Receipt[], current: Workflow, question?:string) {
  let end = previous.length;
  const failures: Report[] = [];
  const reviews: {route:Route; checks:string}[] = [];
  while (end && previous[end-1].workflow?.stage === "verify") {
    const prior = previous[--end];
    const w = prior.workflow;
    const stopped=prior.status==="blocked";
    if ((!stopped && prior.status !== "answered") || !w || !matchesVerificationRetry(w,current,stopped,question)) return;
    if (w.result?.ok) reviews.push({route:w.route,checks:w.result.checks});
    else if (!stopped) failures.push(w.result!);
    question = prior.question;
    current = w;
  }
  return {end, failures:failures.reverse(), reviews:reviews.reverse(), first:current};
}

// Only the uninterrupted plan and its own edits describe the checks for
// this step. A revised plan can reuse a checkout and a comparison base.
export function executionChecks(previous: readonly Receipt[], task: Workflow, question?: string) {
  if (task.stage !== "implement" && task.stage !== "verify") return;
  let additionalReview = false;
  if (task.stage === "verify") {
    const history=verificationHistory(previous,task,question);
    if (!history) return;
    previous=previous.slice(0,history.end);
    additionalReview = history.reviews.length > 0;
    task=history.first;
  }
  const edits = task.stage === "verify" ? task.steps.length : task.index;
  if (!task.base || !task.head || !task.steps.length || previous.length < edits + 1 ||
      task.index !== (task.stage === "verify" ? edits - 1 : edits) || task.index >= task.steps.length) return;
  const sequence = previous.slice(-edits - 1);
  const plan = sequence[0].workflow;
  if (plan?.stage !== "plan" || !plan.result?.ok || !validatePlan(plan, plan.result) ||
      (additionalReview && JSON.stringify(task.candidates) !== JSON.stringify(plan.candidates)) ||
      JSON.stringify(plan.result.steps) !== JSON.stringify(plan.steps) ||
      JSON.stringify(plan.result.modelPlan) !== JSON.stringify(plan.modelPlan)) return;
  // Only an explicit first-edit receipt may replace proposed routes. Rebuild
  // the approved plan from that proposal before checking every later turn.
  let approvedPlan = plan;
  const first = sequence[1] ?? {workflow:task,question};
  if (first.question?.startsWith(approvalPrefix) || JSON.stringify(plan.modelPlan) !== JSON.stringify(task.modelPlan)) {
    const approved = task.modelPlan && reviewedModels(plan,plannedRoutes(task.modelPlan));
    if (!approved || first.workflow?.automatic !== false || first.question !== modelApprovalText(approved)) return;
    approvedPlan = {...plan,modelPlan:approved};
  }
  for (const [i, receipt] of sequence.entries()) {
    const w = i === 0 ? approvedPlan : receipt.workflow;
    if (receipt.status !== "answered" || !w || !w.head || w.base !== task.base ||
        w.guidance?.version !== task.guidance?.version ||
        JSON.stringify(w.steps) !== JSON.stringify(task.steps) ||
        JSON.stringify(w.modelPlan) !== JSON.stringify(task.modelPlan) ||
        JSON.stringify(w.options) !== JSON.stringify(task.options) ||
        (i > 0 && (w.stage !== "implement" || w.index !== i - 1))) return;
    const command = nextCommand(w);
    const next = sequence[i + 1]?.workflow ?? task;
    if (!command || command.stage !== next.stage || !("route" in command) ||
        (w.modelPlan && command.route !== next.route)) return;
  }
  if (sequence.at(-1)?.workflow?.head !== task.head) return;
  return plan.result.checks;
}

// A closed failure stays failed. Resolve the incoming edit head from the
// previous receipt because a held direct edit can leave a new local commit.
export function failedExecutionChecks(previous: readonly Receipt[], task: Workflow, question?: string) {
  if ((task.stage !== "implement" && task.stage !== "verify") || !task.modelPlan || !task.head ||
      task.result?.ok !== false || !validatePlan(task,task.result) || task.cancelled || task.inquiry || task.waiting ||
      (task.interrupt && task.interrupt !== "finished") ||
      (needsChild(task) ? task.delegation !== "confirmed" : !!task.delegation)) return;
  if (task.stage === "verify") return executionChecks(previous,task,question);
  const head = previous.at(-1)?.workflow?.head;
  if (!head) return;
  const incoming = {...task,head};
  if (head !== task.head) {
    const held = heldEditReport(incoming,task.head);
    if (!held || task.result.what !== held.what || task.result.why !== held.why ||
        task.result.how !== held.how || task.result.checks !== held.checks || task.result.question) return;
  }
  return executionChecks(previous,incoming,question);
}

function checkedSequence(turns: readonly Receipt[], stage: "push" | "ship") {
  const last = turns.at(-1)?.workflow;
  const afterEdits = stage === "ship" ? 2 : 1;
  const verified = turns.at(-afterEdits)?.workflow;
  if (!last?.head || !last.base || !last.steps.length || verified?.stage !== "verify" ||
      last.stage !== (stage === "ship" ? "push" : "verify") || turns.length < last.steps.length + afterEdits ||
      nextCommand(last)?.stage !== stage || nextCommand(verified)?.stage !== "push") return;
  const previous = turns.slice(0,-afterEdits);
  const question = turns.at(-afterEdits)?.question;
  const history = verificationHistory(previous,verified,question);
  if (!history || history.end < last.steps.length) return;
  const tail = [...previous.slice(history.end-last.steps.length,history.end),...turns.slice(-afterEdits)];
  if (tail.some(({ status, workflow: w }) => status !== "answered" || !w?.result?.ok ||
      w.base !== last.base || w.guidance?.version !== last.guidance?.version ||
      JSON.stringify(w.modelPlan) !== JSON.stringify(w.stage === "implement" ? history.first.modelPlan : last.modelPlan) ||
      w.steps.length !== last.steps.length || w.steps.some((step,i) =>
        step.title !== last.steps[i].title || step.difficulty !== last.steps[i].difficulty))) return;
  const edits = tail.slice(0, -afterEdits).map(t => t.workflow!);
  if (verified.head !== last.head || edits.at(-1)?.head !== last.head ||
      (history.reviews.length && last.route !== verified.route) ||
      (last.modelPlan && (last.modelPlan.steps.length !== edits.length || verified.route !== last.modelPlan.verify.route)) ||
      edits.some((w,i) => w.stage !== "implement" || w.index !== i || !w.head ||
        (last.modelPlan && w.route !== last.modelPlan.steps[i].route) ||
        nextCommand(w)?.stage !== (i === edits.length - 1 ? "verify" : "implement"))) return;
  const planned = executionChecks(previous, verified,question);
  const retries=previous.length-history.end;
  if (retries && (!planned || last.automatic || last.options.push ||
      JSON.stringify(last.options)!==JSON.stringify(verified.options))) return;
  return { head: last.head, base: last.base, edits: edits.map(w => w.result!), ...(planned && {planned}),
    ...(history.reviews.length && {reviews:history.reviews}),
    ...(retries && {retries}), ...(history.failures.length && {failures:history.failures}),
    route: verified.route, fresh: verified.delegation === "confirmed", checks: verified.result!.checks };
}
export function handoffRequest(w:Workflow) {
  if ((w.stage!=="push" && w.stage!=="ship") || !w.head || !w.base || !w.modelPlan ||
      w.result || w.modelReported || w.delegation || w.cancelled || w.declined || w.paused ||
      w.guidanceChanged || w.guidance?.review || w.inquiry || w.interrupt || w.waiting) return;
  return {stage:w.stage,head:w.head,reapprove:true} as const;
}

// Only skip consecutive, identical requests after their actual prerequisite.
// The store independently proves the absence of a prompt release under lock.
function beforeUnsent(turns: readonly Receipt[], stage:"push"|"ship") {
  let end=turns.length;
  while (end && turns[end-1].status==="blocked" && turns[end-1].workflow?.stage===stage) end--;
  if (end===turns.length) return turns;
  const parent=turns[end-1]?.workflow;
  const next=parent && nextCommand(parent);
  if (!parent || !next || next.stage!==stage || turns[end-1].status!=="answered") return;
  const expected=advance(next,parent);
  for (let i=end;i<turns.length;i++) {
    const w=turns[i].workflow!;
    if (!handoffRequest(w) || (w.automatic && (i!==end || !canAutomate(parent,next))) ||
        JSON.stringify(workflow.parse({...w,automatic:false}))!==JSON.stringify(workflow.parse(expected))) return;
  }
  return turns.slice(0,end);
}

function handoffCheck(turns: readonly Receipt[],stage:"push"|"ship") {
  const prior=beforeUnsent(turns,stage);
  if (!prior) return;
  let chain=prior;
  if (stage==="ship") {
    const pushed=prior.at(-1);
    const verified=beforeUnsent(prior.slice(0,-1),"push");
    if (!pushed || !verified || (verified.length<prior.length-1 && pushed.workflow?.automatic)) return;
    chain=[...verified,pushed];
  }
  const proof=checkedSequence(chain,stage);
  if (!proof || chain.length===turns.length) return proof;
  if (!proof.planned) return;
  return {...proof,retries:(proof.retries ?? 0)+turns.length-chain.length};
}

export function pushCheck(turns: readonly Receipt[]) {
  return handoffCheck(turns, "push");
}

// The display can link a verified edit to a release. Authorizing a release
// still requires a successful push receipt through releaseCheck.
export function unconfirmedPushHead(turns: readonly Receipt[]) {
  const latest = turns.at(-1);
  const push = latest?.workflow;
  const prior=beforeUnsent(turns.slice(0,-1),"push");
  const verified = prior?.at(-1)?.workflow;
  if (latest?.status !== "uncertain" || push?.stage !== "push" || !push.head ||
      push.result || push.cancelled || push.declined || !verified ||
      push.base !== verified.base || push.route !== verified.route || push.index !== verified.index ||
      push.guidance?.version !== verified.guidance?.version ||
      JSON.stringify(push.options) !== JSON.stringify(verified.options) ||
      JSON.stringify(push.modelPlan) !== JSON.stringify(verified.modelPlan) ||
      JSON.stringify(push.steps) !== JSON.stringify(verified.steps) ||
      (push.automatic && (prior?.length!==turns.length-1 || !canAutomate(verified,{stage:"push",head:push.head})))) return;
  if (pushCheck(turns.slice(0,-1))?.head === push.head) return push.head;
}

export function releaseCheck(turns: readonly Receipt[]) {
  return handoffCheck(turns, "ship");
}

// Only for displaying history and closing a task. A later guidance change
// or closure cannot erase a push. Never use this to authorize deployment.
export function completedPush(turns: readonly Receipt[]) {
  const latest = turns.at(-1);
  const w = latest?.workflow;
  if (!latest || w?.stage !== "push" || !w.result?.ok || !validatePlan(w,w.result)) return;
  if (!w.declined && !w.guidanceChanged) return releaseCheck(turns);
  return releaseCheck([...turns.slice(0,-1), {...latest,workflow:{...w,declined:undefined,guidanceChanged:undefined}}]);
}

// A release keeper can publish a pushed branch independently. Use the same
// verified edit sequence, without inventing a deployment request or receipt.
export function separatePublicationHead(turns: readonly Receipt[]) {
  const latest = turns.at(-1);
  if (latest?.status==="blocked" && latest.workflow?.stage==="push") return pushCheck(turns)?.head;
  if (latest?.workflow?.stage === "push") return completedPush(turns)?.head;
  if (latest?.status === "blocked") return deliveryHead(turns);
}

// Only display publication for the exact release the owner approved. The
// existence of that commit in a release cannot acknowledge a lost T3 reply.
export function unconfirmedReleaseHead(turns: readonly Receipt[]) {
  if (turns.at(-1)?.status === "uncertain") return deliveryHead(turns);
}

// A failed handoff and a publication can both be true. Never treat a
// publication as a successful response from T3.
export function failedReleaseHead(turns: readonly Receipt[]) {
  const turn = turns.at(-1);
  const w = turn?.workflow;
  if (turn?.status === "answered" && w?.stage === "ship" && w.result?.ok === false &&
      validatePlan(w, w.result)) return deliveryHead(turns, true);
}

function deliveryHead(turns: readonly Receipt[], failed = false) {
  const latest = turns.at(-1);
  const w = latest?.workflow;
  if (w?.stage !== "ship" || !w.head || (!failed && w.result) || w.automatic ||
      w.cancelled || w.declined) return;
  const proof = releaseCheck(turns.slice(0, -1));
  if (proof?.head === w.head && proof.base === w.base) return w.head;
}

export function reportText(result: Report) {
  return [result.what, result.why, result.how, result.checks, ...(result.question ? [result.question] : []), ...result.steps.map((s, i) => (i + 1) + ". " + s.title)].join("\n");
}
