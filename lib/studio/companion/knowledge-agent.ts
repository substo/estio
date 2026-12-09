import { readFile } from "node:fs/promises";
import { z } from "zod";
import { withKnowledgeAgentMcp } from "../knowledge-agent/broker";
import { knowledgeAgentPrompt, knowledgeAgentToolsFor, knowledgeAgentVersion } from "../knowledge-agent/tools";
import { StudioJobError, type StudioJobHandler } from "../worker/handlers";
import type { DeviceCredentials } from "./config";
import { allowedRepositories, readCode } from "./knowledge-read-code";
import { deviceCall } from "./http-queue";
import { localRoute, runLocalRoute, type LocalRouteDeps } from "./route";

const payload = z.object({
  subjectId: z.string().uuid(), topicId: z.string().uuid(),
  sourceKind: z.enum(["thread", "topic", "watch"]).optional(), discussUpdateId: z.string().uuid().optional(), answerOnly: z.boolean().optional(), setup: z.boolean().optional(),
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
    const { subjectId, topicId, sourceRevisionId, capability, sourceKind, discussUpdateId, answerOnly, setup } = input.data;
    let reply = "";
    const tools = knowledgeAgentToolsFor(Boolean(sourceKind), Boolean(setup));
    const skill = knowledgeAgentPrompt(await readFile(new URL("../knowledge-agent/skill.md", import.meta.url), "utf8"), tools);
    const request = { jobId: job.id, workerId: context.workerId, leaseToken: job.lease_token, capability };
    let completed = false;
    const calls: Array<{ tool: string; operation?: string; error?: string }> = [];
    const started = Date.now();
    let result;
    try { result = await runLocalRoute(route.steps, deps, context.signal, async (adapter, step) => {
      const usage = { input: 0, cached: 0, output: 0 };
      reply = await withKnowledgeAgentMcp(async (tool, args) => {
        context.signal.throwIfAborted();
        if (tool === "read_code") {
          const local = await readCode(args as { query?: string; path?: string; from?: number; to?: number }, await allowedRepositories());
          calls.push({ tool, ...(typeof local.error === "string" ? { error: local.error } : {}) });
          return local;
        }
        const response = await deviceCall(deps.credentials.origin, deps.credentials.token, "knowledge_agent_tool",
          { ...request, tool, input: args }, z.record(z.unknown()), { fetcher: deps.fetcher });
        if (tool === "complete_intake" && response.completeRequested === true) completed = true;
        calls.push({ tool, ...(typeof args.operation === "string" ? { operation: args.operation } : {}), ...(typeof response.error === "string" ? { error: response.error } : {}) });
        return response;
      }, connection => adapter.generate({
        model: step.model, signal: context.signal, timeoutMs: 300_000, maxResultBytes: 4000,
        prompt: JSON.stringify({ goal: setup ? "Set up this subject from the source: follow the Set up a subject steps, propose its goal and lenses, starting topics and sources, then finish with a short plain answer saying what you proposed."
          : answerOnly ? "Handle the owner's chat message in the source: answer a question from approved Knowledge and the code with section ids, or propose changes from pasted text. Finish with a short plain answer."
          : discussUpdateId ? "Answer the owner's message about the pending update described in the source. Finish with a short plain answer."
          : sourceKind === "topic" ? "Learn only durable information about the focused topic from its selected new conversation material."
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
      usage: result.value, wallMs: Date.now() - started,
      ...(discussUpdateId || answerOnly) && reply.trim() ? { reply: reply.trim().slice(0, 3000) } : {} };
  };
}
