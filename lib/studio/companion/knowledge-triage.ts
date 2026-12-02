import { z } from "zod";
import { buildTriagePrompt, KNOWLEDGE_TRIAGE_PROMPT, readTriageDecisions, triageInstructions, triageSchema } from "../knowledge-triage-policy";
import { StudioJobError, type StudioJobHandler } from "../worker/handlers";
import { localRoute, runLocalRoute, type LocalRouteDeps } from "./route";

const payload = z.object({
  promptVersion: z.literal(KNOWLEDGE_TRIAGE_PROMPT),
  items: z.array(z.object({ id: z.string().regex(/^t[0-9]{1,2}$/), statement: z.string().max(400) }).passthrough()).min(1).max(30),
  rules: z.array(z.object({ text: z.string().max(300) }).passthrough().or(z.string().max(300))).min(1).max(40),
}).passthrough();

/** Sorts takeaways or proposed updates by the owner's review preferences on the paired Mac subscription. Recommendation only: no tools. */
export function createKnowledgeTriageHandler(deps: LocalRouteDeps & { deviceId: string; enabled: () => boolean }): StudioJobHandler {
  return async (job, { signal }) => {
    if (!deps.enabled()) throw new StudioJobError("local_policy", "Review sorting needs processing on your Mac.", false);
    const parsed = payload.safeParse(job.payload);
    const route = localRoute(job, { deviceId: deps.deviceId });
    if (!parsed.success || !route?.steps.length) throw new StudioJobError("invalid_job_payload", "Unsupported review sorting request.", false);
    const ids = parsed.data.items.map(item => item.id);
    const rules = parsed.data.rules.map(rule => typeof rule === "string" ? rule : rule.text);
    const prompt = triageInstructions + "\n\n" + buildTriagePrompt(rules, parsed.data.items.map(item => ({ id: item.id, statement: item.statement, topic: "" })));
    const result = await runLocalRoute(route.steps, deps, signal, (adapter, { model }) => adapter.generate({
      workflowContext: "knowledge_triage", model, signal, timeoutMs: 180_000, maxResultBytes: 12000, prompt, jsonSchema: triageSchema,
      validate: value => ({ decisions: readTriageDecisions(value, ids) }),
    }), () => {
      throw new StudioJobError("triage_execution_stopped", "Sorting stopped without a validated result. Try again from the review.", false);
    });
    if (!result) throw new StudioJobError("subscription_capacity", "No admitted Mac subscription was available.", false);
    return { triageDecisions: readTriageDecisions(result.value, ids), provider: result.provider, model: result.model ?? "native-default" };
  };
}
