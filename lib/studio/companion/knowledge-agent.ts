import { readFile } from "node:fs/promises";
import { z } from "zod";
import { withKnowledgeAgentMcp } from "../knowledge-agent/broker";
import { knowledgeAgentPrompt, knowledgeAgentToolsFor, knowledgeAgentVersion } from "../knowledge-agent/tools";
import { StudioJobError, type StudioJobHandler } from "../worker/handlers";
import type { DeviceCredentials } from "./config";
import { deviceCall } from "./http-queue";
import { localRoute, runLocalRoute, type LocalRouteDeps } from "./route";

const payload = z.object({
  subjectId: z.string().uuid(), topicId: z.string().uuid(),
  sourceKind: z.enum(["thread", "topic", "watch"]).optional(),
  sourceRevisionId: z.string().uuid(), capability: z.string().uuid(), promptVersion: z.literal(knowledgeAgentVersion),
});

export function createKnowledgeAgentHandler(deps: LocalRouteDeps & {
  credentials: DeviceCredentials;
  deviceId: string;
  enabled: () => boolean;
  fetcher?: typeof fetch;
  /** Content-free call summary (tool, operation, error code) so a run can be diagnosed without storing source text. */
  trace?: (summary: { jobId: string; calls: Array<{ tool: string; operation?: string; error?: string }> }) => void;
}): StudioJobHandler {
  return async (job, context) => {
    const input = payload.safeParse(job.payload);
    const route = localRoute(job, { deviceId: deps.deviceId });
    if (!input.success || !route) throw new StudioJobError("invalid_job_payload", "Invalid Knowledge comparison job.", false);
    if (!deps.enabled()) throw new StudioJobError("processing_paused", "Knowledge comparison is paused on the paired Mac.", false);
    const { subjectId, topicId, sourceRevisionId, capability, sourceKind } = input.data;
    const tools = knowledgeAgentToolsFor(Boolean(sourceKind));
    const skill = knowledgeAgentPrompt(await readFile(new URL("../knowledge-agent/skill.md", import.meta.url), "utf8"), tools);
    const request = { jobId: job.id, workerId: context.workerId, leaseToken: job.lease_token, capability };
    let completed = false;
    const calls: Array<{ tool: string; operation?: string; error?: string }> = [];
    const started = Date.now();
    let result;
    try { result = await runLocalRoute(route.steps, deps, context.signal, async (adapter, step) => {
      const usage = { input: 0, cached: 0, output: 0 };
      await withKnowledgeAgentMcp(async (tool, args) => {
        context.signal.throwIfAborted();
        const response = await deviceCall(deps.credentials.origin, deps.credentials.token, "knowledge_agent_tool",
          { ...request, tool, input: args }, z.record(z.unknown()), { fetcher: deps.fetcher });
        if (tool === "complete_intake" && response.completeRequested === true) completed = true;
        calls.push({ tool, ...(typeof args.operation === "string" ? { operation: args.operation } : {}), ...(typeof response.error === "string" ? { error: response.error } : {}) });
        return response;
      }, connection => adapter.generate({
        model: step.model, signal: context.signal, timeoutMs: 300_000, maxResultBytes: 4000,
        prompt: JSON.stringify({ goal: sourceKind === "topic" ? "Learn only durable information about the focused topic from its selected new conversation material."
          : sourceKind ? "Learn durable changes from the selected new conversation material."
            : "Compare this pasted source with approved Knowledge and propose the smallest durable changes.",
          sourceKind: sourceKind ?? "pasted_text", subjectId, focusTopicId: topicId, sourceRevisionId, review: "Owner review required" }),
        knowledgeAgent: { ...connection, tools, skill },
        jsonSchema: {},
        validate: value => z.string().parse(value),
        onUsage: value => Object.assign(usage, value),
      }), tools);
      return usage;
    }, () => { throw new StudioJobError("knowledge_comparison_failed", "The paired Mac stopped before finishing Knowledge comparison.", false); });
    } finally { deps.trace?.({ jobId: job.id, calls }); }
    if (!result) throw new StudioJobError("subscription_capacity", "No admitted subscription was ready for Knowledge comparison.", false);
    if (!completed) throw new StudioJobError("knowledge_comparison_incomplete", "The pilot did not complete source coverage.", false);
    return { knowledgeAgent: true, capability, provider: result.provider, model: result.model ?? "native-default",
      usage: result.value, wallMs: Date.now() - started };
  };
}
