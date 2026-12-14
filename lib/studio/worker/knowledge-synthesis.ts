import { Prisma } from "@prisma/client";
import type { CrmRoutePlan } from "../../ai/crm-routing";
import { loadCrmRoutePlan, runLocationCrmRoute } from "../../ai/crm-route-loader";
import { executeCrmRouteStep } from "../../ai/llm";
import { AiRouteUnavailableError } from "../../ai/route-errors";
import { securelyRecordAiUsage } from "../../ai/usage-metering";
import { withAiWorkflowInstructions, type AiConnectionKind } from "../../ai/workflow-capabilities";
import type { StudioDb } from "../db";
import {
  KNOWLEDGE_SYNTHESIS_PROMPT, LEGACY_KNOWLEDGE_SYNTHESIS_PROMPT, synthesisHasEvidence,
  synthesisInstructions, legacySynthesisInstructions, synthesisSchema, validateSynthesisOutput, validateLegacySynthesisOutput,
} from "../knowledge-synthesis-policy";
import { StudioJobError, type StudioJobHandler } from "./handlers";

const operation = "knowledge_synthesis";
const maxOutputTokens = 4500;
const synthesisBudget = { timeMs: 120_000, tokens: 96_000, paidMicros: 50_000 };

export function createKnowledgeSynthesisHandler(db: StudioDb): StudioJobHandler {
  return async (job, { signal, workerId }) => {
    const { topicId, briefVersion, briefUpdatedAt, promptVersion } = job.payload;
    const legacy = promptVersion === LEGACY_KNOWLEDGE_SYNTHESIS_PROMPT;
    const snapshot = job.payload.snapshot as Parameters<typeof synthesisHasEvidence>[0];
    if ((!legacy && promptVersion !== KNOWLEDGE_SYNTHESIS_PROMPT) || snapshot?.mode !== operation) {
      throw new StudioJobError("invalid_job_payload", "Unsupported Knowledge synthesis snapshot.", false);
    }
    // Skip before any model call when the brief moved on, or a Statement revision or child generation changed.
    const current = await db.call<boolean>("studio_knowledge_synthesis_current", {
      p_location: job.location_id, p_topic: topicId, p_version: briefVersion, p_updated_at: briefUpdatedAt,
      p_children: job.payload.overviewChildren ?? null,
    });
    if (!current) return { skippedStale: true };
    if (!synthesisHasEvidence(snapshot, legacy)) {
      return { output: { headline: "", summary: "", brief: "", cited_insight_ids: [] }, model: null };
    }

    const previous = await db.one<{ status: string }>(Prisma.sql`
      select status from studio.studio_ai_usage where location_id=${job.location_id} and operation='crm.knowledge_synthesis'
      and dispatch_key=${job.id}::uuid and status in ('reserved','settled')
    `);
    if (previous) throw new StudioJobError("ai_outcome_uncertain",
      "This synthesis already has a paid attempt. Check its recorded or pending usage before starting another run.", false);

    const admitted = job.route as {
      candidates?: Array<{ kind: AiConnectionKind; model: string | null }>;
      requested?: CrmRoutePlan["requested"];
      reason?: string;
    };
    const plan = await loadCrmRoutePlan({ locationId: job.location_id, operation, interactive: false });
    // Recheck admission immediately before execution. Preserve the job's resolved summary models and order.
    plan.steps = (admitted?.candidates ?? []).flatMap(candidate => {
      const step = plan.steps.find(step => step.kind === candidate.kind);
      return step ? [{ ...step, model: candidate.model ?? step.model }] : [];
    });
    plan.requested = admitted?.requested ?? plan.requested;
    plan.switchReason = admitted?.reason ?? plan.switchReason;
    const system = withAiWorkflowInstructions(legacy ? legacySynthesisInstructions : synthesisInstructions, operation);
    const input = JSON.stringify(snapshot);
    const inputBytes = Buffer.byteLength(system) + Buffer.byteLength(input) + Buffer.byteLength(JSON.stringify(synthesisSchema)) + 1024;
    if (inputBytes + maxOutputTokens > synthesisBudget.tokens) {
      throw new StudioJobError("knowledge_context_limit", "The complete Knowledge synthesis input exceeds its context allowance. Refresh a smaller topic.", false);
    }
    const deadline = AbortSignal.timeout(synthesisBudget.timeMs);
    const runSignal = AbortSignal.any([signal, deadline]);
    const started = performance.now();
    try {
      const completed = await runLocationCrmRoute(plan, job.location_id,
        { inputChars: inputBytes, outputTokens: maxOutputTokens, dispatch: { jobId: job.id, workerId, leaseToken: job.lease_token }, maxPaidMicros: synthesisBudget.paidMicros },
        step => {
          runSignal.throwIfAborted();
          return executeCrmRouteStep(step, system, input, {
            jsonMode: true, jsonSchema: synthesisSchema, signal: runSignal, store: false, jsonSchemaName: "studio_knowledge_synthesis", maxOutputTokens,
            locationId: job.location_id, executionMode: "background", operation,
          });
        }, value => ({ model: value.model, reported: value.usage.reported, inputTokens: value.usage.promptTokens, outputTokens: value.usage.completionTokens }));
      const value = completed.value;
      const route = { ...completed.route, actual: { kind: completed.step.kind, model: value.model } };
      await securelyRecordAiUsage({
        locationId: job.location_id, resourceType: "knowledge_topic", resourceId: String(topicId),
        featureArea: "studio_knowledge", action: operation, provider: value.provider, model: value.model,
        inputTokens: value.usage.promptTokens, outputTokens: value.usage.completionTokens,
        fundingScope: value.fundingScope, executionMode: "background", metadata: { route },
      });
      runSignal.throwIfAborted();
      const output = legacy
        ? validateLegacySynthesisOutput(JSON.parse(value.text), snapshot as Parameters<typeof validateLegacySynthesisOutput>[1])
        : validateSynthesisOutput(JSON.parse(value.text), snapshot as Parameters<typeof validateSynthesisOutput>[1]);
      return { output, model: value.model, provider: value.provider, route,
        executionUsage: { model: value.model, provider: value.provider, fundingScope: value.fundingScope,
          elapsedMs: Math.round(performance.now() - started), tokens: value.usage.reported === true ? value.usage.totalTokens : null } };
    } catch (error) {
      if (deadline.aborted) throw new StudioJobError("knowledge_time_limit", "Knowledge synthesis reached its time limit. Check Jobs before retrying.", false);
      if (error instanceof StudioJobError) throw error;
      if (error instanceof AiRouteUnavailableError) {
        throw new StudioJobError("ai_route_unavailable", error.message, false);
      }
      throw new StudioJobError("synthesis_execution_stopped", "Knowledge synthesis stopped without a validated result. Use Refresh summary to retry.", false);
    }
  };
}
