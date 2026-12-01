import { Prisma } from "@prisma/client";
import type { CrmRoutePlan } from "../../ai/crm-routing";
import { loadCrmRoutePlan, runLocationCrmRoute } from "../../ai/crm-route-loader";
import { executeCrmRouteStep } from "../../ai/llm";
import { AiRouteUnavailableError } from "../../ai/route-errors";
import { securelyRecordAiUsage } from "../../ai/usage-metering";
import { withAiWorkflowInstructions, type AiConnectionKind } from "../../ai/workflow-capabilities";
import type { StudioDb } from "../db";
import {
  KNOWLEDGE_SYNTHESIS_PROMPT, synthesisInstructions, synthesisSchema, validateSynthesisOutput, type SynthesisSnapshot,
} from "../knowledge-synthesis-policy";
import { StudioJobError, type StudioJobHandler } from "./handlers";

const operation = "knowledge_synthesis";
const maxOutputTokens = 4500;

export function createKnowledgeSynthesisHandler(db: StudioDb): StudioJobHandler {
  return async (job, { signal }) => {
    const { topicId, briefVersion, briefUpdatedAt, promptVersion } = job.payload;
    const snapshot = job.payload.snapshot as SynthesisSnapshot;
    if (promptVersion !== KNOWLEDGE_SYNTHESIS_PROMPT || snapshot?.mode !== operation) {
      throw new StudioJobError("invalid_job_payload", "Unsupported Knowledge synthesis snapshot.", false);
    }
    const current = await db.one<{ current: boolean }>(Prisma.sql`
      SELECT true AS current FROM studio.studio_knowledge_briefs
      WHERE location_id=${job.location_id} AND topic_id=${topicId}::uuid
        AND version=${briefVersion}::bigint AND updated_at=${briefUpdatedAt}::timestamptz
        AND model IS DISTINCT FROM ':owner-pinned'`);
    if (!current) return { skippedStale: true };
    if (!snapshot.takeaways.length && !snapshot.children.some(child => child.citedInsightIds.length)) {
      return { output: { headline: "", summary: "", brief: "", cited_insight_ids: [] }, model: null };
    }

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
    const system = withAiWorkflowInstructions(synthesisInstructions, operation);
    const input = JSON.stringify(snapshot);
    try {
      const completed = await runLocationCrmRoute(plan, job.location_id,
        { inputChars: system.length + input.length, outputTokens: maxOutputTokens },
        step => {
          signal.throwIfAborted();
          return executeCrmRouteStep(step, system, input, {
            jsonMode: true, jsonSchema: synthesisSchema, signal, store: false, jsonSchemaName: "studio_knowledge_synthesis", maxOutputTokens,
            locationId: job.location_id, executionMode: "background", operation,
          });
        }, value => ({ model: value.model, inputTokens: value.usage.promptTokens, outputTokens: value.usage.completionTokens }));
      const value = completed.value;
      const route = { ...completed.route, actual: { kind: completed.step.kind, model: value.model } };
      await securelyRecordAiUsage({
        locationId: job.location_id, resourceType: "knowledge_topic", resourceId: String(topicId),
        featureArea: "studio_knowledge", action: operation, provider: value.provider, model: value.model,
        inputTokens: value.usage.promptTokens, outputTokens: value.usage.completionTokens,
        fundingScope: value.fundingScope, executionMode: "background", metadata: { route },
      });
      signal.throwIfAborted();
      return { output: validateSynthesisOutput(JSON.parse(value.text), snapshot), model: value.model, provider: value.provider, route };
    } catch (error) {
      if (error instanceof AiRouteUnavailableError) {
        throw new StudioJobError("ai_route_unavailable", "The Location's Knowledge synthesis route is unavailable.", false);
      }
      throw new StudioJobError("synthesis_execution_stopped", "Knowledge synthesis stopped without a validated result. Use Refresh summary to retry.", false);
    }
  };
}
