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
const synthesisOutputCeiling = 4500;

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

    const previous = await db.one<{ blocked: boolean }>(Prisma.sql`
      select true as blocked where studio.studio_synthesis_needs_review(${job.location_id},${String(topicId)},${job.id}::uuid)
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
      if (candidate.model && (!step || candidate.model.replace(/^openai:/, "") !== step.model))
        throw new StudioJobError("ai_route_unavailable", "The selected summary model changed. Review AI settings and start a new run.", false);
      return step ? [step] : [];
    });
    plan.requested = admitted?.requested ?? plan.requested;
    plan.switchReason = admitted?.reason ?? plan.switchReason;
    const system = withAiWorkflowInstructions(legacy ? legacySynthesisInstructions : synthesisInstructions, operation);
    const input = JSON.stringify(snapshot);
    const inputBytes = Buffer.byteLength(system) + Buffer.byteLength(input) + Buffer.byteLength(JSON.stringify(synthesisSchema)) + 1024;
    const allowance = () => db.call<{ tokens: number; paidMicros: number; chargedMicros: number; deadline: string } | null>("studio_hosted_knowledge_allowance", {
      p_location: job.location_id, p_job: job.id, p_worker: workerId, p_lease: job.lease_token,
    });
    const budget = await allowance();
    const availableMs = budget ? Date.parse(budget.deadline) - Date.now() : 0;
    if (!budget || availableMs <= 0) {
      throw new StudioJobError("knowledge_time_limit", "This Knowledge synthesis has no active time allowance.", false);
    }
    const maxOutputTokens = Math.min(synthesisOutputCeiling, budget.tokens - inputBytes);
    if (maxOutputTokens <= 0) {
      throw new StudioJobError("knowledge_context_limit", "The complete Knowledge synthesis input exceeds its context allowance. Refresh a smaller topic.", false);
    }
    const deadline = AbortSignal.timeout(availableMs);
    const runSignal = AbortSignal.any([signal, deadline]);
    const started = performance.now();
    try {
      const completed = await runLocationCrmRoute(plan, job.location_id,
        { inputChars: inputBytes, outputTokens: maxOutputTokens, dispatch: { jobId: job.id, workerId, leaseToken: job.lease_token }, maxPaidMicros: budget.paidMicros, budgetTokens: inputBytes + maxOutputTokens },
        async step => {
          const current = await allowance();
          const ms = current ? Date.parse(current.deadline) - Date.now() : 0;
          if (!current || ms <= 0 || runSignal.aborted || inputBytes + maxOutputTokens > current.tokens
            || step.paid && current.chargedMicros > current.paidMicros) {
            throw new AiRouteUnavailableError("The Knowledge lease or allowance changed before dispatch.");
          }
          const attemptSignal = AbortSignal.any([runSignal, AbortSignal.timeout(ms)]);
          return executeCrmRouteStep(step, system, input, {
            jsonMode: true, jsonSchema: synthesisSchema, signal: attemptSignal, store: false, jsonSchemaName: "studio_knowledge_synthesis", maxOutputTokens,
            locationId: job.location_id, executionMode: "background", operation,
          });
        }, value => ({ model: value.model, reported: value.usage.reported, inputTokens: value.usage.promptTokens, outputTokens: value.usage.completionTokens }));
      const value = completed.value;
      const reported = value.usage.reported === true;
      const tokens = Math.max(value.usage.totalTokens, value.usage.promptTokens + value.usage.completionTokens);
      const current = await allowance();
      if (!current || Date.parse(current.deadline) <= Date.now()) {
        throw new StudioJobError("knowledge_time_limit", "This Knowledge synthesis reached its time allowance.", false);
      }
      if (current.chargedMicros > current.paidMicros) {
        throw new StudioJobError("knowledge_paid_limit", "The reported cost exceeds the Knowledge limit. Review the paid outcome in Jobs.", false);
      }
      if (reported && tokens > current.tokens) {
        throw new StudioJobError("knowledge_token_limit", "Reported usage exceeded the Knowledge token allowance.", false);
      }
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
        budgetUsage: reported ? { input: value.usage.promptTokens, output: tokens - value.usage.promptTokens, cached: 0 } : null,
        executionUsage: { model: value.model, provider: value.provider, fundingScope: value.fundingScope,
          elapsedMs: Math.round(performance.now() - started), tokens: reported ? tokens : null } };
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
