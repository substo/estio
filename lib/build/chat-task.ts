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
export const defaults: Preferences = { plan: "sol-medium", easy: "sol-low", standard: "astra-low", hard: "astra-high", verify: "sol-high" };
export const taskOptions = z.object({
  models: preferences, mode: z.enum(["review", "auto"]), push: z.boolean(),
  execution: z.enum(["single", "steps", "agents"]),
}).strict();
export type TaskOptions = z.infer<typeof taskOptions>;
export const revision = z.string().regex(/^[a-f0-9]{40}$/);
const stage = z.enum(["plan", "implement", "verify", "push", "ship"]);
export type Stage = z.infer<typeof stage>;
const brief = z.string().trim().min(1).max(500).regex(/^[^\0]+$/);
const step = z.object({ title: brief, difficulty: z.enum(["easy", "standard", "hard"]) }).strict();
export const report = z.object({
  ok: z.boolean(), what: brief, why: brief, how: brief, checks: brief, steps: z.array(step).max(6),
}).strict();
export type Report = z.infer<typeof report>;
export const taskCommand = z.discriminatedUnion("stage", [
  z.object({ stage: z.literal("plan"), options: taskOptions }).strict(),
  z.object({ stage: z.literal("implement"), head: revision, route: route }).strict(),
  z.object({ stage: z.literal("verify"), head: revision, route: route }).strict(),
  z.object({ stage: z.literal("push"), head: revision }).strict(),
  z.object({ stage: z.literal("ship"), head: revision }).strict(),
]);
export type Command = z.infer<typeof taskCommand>;
export const workflow = z.object({
  stage, options: taskOptions, route, index: z.number().int().min(0).max(5), steps: z.array(step).max(6),
  base: revision.optional(), head: revision.optional(), result: report.optional(), automatic: z.boolean(),
}).strict();
export type Workflow = z.infer<typeof workflow>;
export const labels = {
  plan: "Plan", implement: "Implement", verify: "Verify", push: "Push branch", ship: "Request deployment",
};
export function nextCommand(w: Workflow): Command | undefined {
  if (!w.result?.ok || !w.head) return;
  const { head, options: { models }, steps, index } = w;
  if (w.stage === "plan" || w.stage === "implement" && index + 1 < steps.length) {
    const next = steps[w.stage === "plan" ? 0 : index + 1];
    if (next) return { stage: "implement", head, route: models[next.difficulty] };
  }
  if (w.stage === "implement") return { stage: "verify", head, route: models.verify };
  if (w.stage === "verify") return { stage: "push", head };
  if (w.stage === "push") return { stage: "ship", head };
}
export function advance(command: Command, prior?: Workflow, automatic = false): Workflow {
  if (!prior && command.stage === "plan" && !automatic) {
    return { stage: "plan", route: command.options.models.plan, index: 0, steps: [], options: command.options, automatic };
  }
  if (!prior || command.stage === "plan") throw Error("A task needs its own plan");
  const expected = nextCommand(prior);
  if (!expected || expected.stage !== command.stage || command.head !== prior.head ||
      automatic && (command.stage === "ship" || prior.options.mode !== "auto" || command.stage === "push" && !prior.options.push))
    throw Error("Invalid task transition");
  return { ...prior, stage: command.stage, index: prior.index + Number(prior.stage === "implement" && command.stage === "implement"),
    route: "route" in command ? command.route : prior.route, result: undefined, automatic };
}
export function taskText(w: Workflow) {
  return w.stage === "implement" ? "Implement step " + (w.index + 1) + " · " + w.steps[w.index].title :
    labels[w.stage] + " · " + w.head?.slice(0, 9);
}
export function taskBranch(conversation: string) { return "t3/dearbuild-" + conversation; }
export function reportText(result: Report) {
  return [result.what, result.why, result.how, result.checks, ...result.steps.map((s, i) => (i + 1) + ". " + s.title)].join("\n");
}
