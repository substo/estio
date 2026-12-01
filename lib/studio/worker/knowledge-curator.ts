import { Prisma } from "@prisma/client";
import { AiRoutingError, resolveLocationAiRoute, toStudioTextRoute } from "../../ai/location-ai-route";
import { StudioDbError, type StudioDb } from "../db";
import { isKnowledgeId } from "../knowledge-policy";
import { shouldAutoApplyKnowledgeUpdate } from "../knowledge-base-policy";
import type { KnowledgeWatch } from "../knowledge-base";
import { knowledgeCuratorBatches, validateKnowledgeCuratorResult, type KnowledgeCuratorSnapshot } from "../knowledge-curator-policy";
import { StudioJobError, type StudioJobHandler } from "./handlers";

export function createKnowledgeCuratorHandler(db: StudioDb): StudioJobHandler {
  return async (job, context) => {
    const fence = { p_job: job.id, p_worker: context.workerId, p_lease: job.lease_token };
    try {
      if (typeof job.payload.curatorReviewId === "string" && isKnowledgeId(job.payload.curatorReviewId)) {
        const review = await db.one<{ snapshot: KnowledgeCuratorSnapshot; result: unknown }>(Prisma.sql`
          SELECT snapshot,result FROM studio.studio_idea_reviews WHERE location_id=${job.location_id}
            AND id=${job.payload.curatorReviewId}::uuid AND prompt_version='studio.knowledge-curate.v1' AND result IS NOT NULL`);
        if (!review) throw new StudioJobError("curator_result_unavailable", "The Curator result is unavailable.", false);
        const { snapshot } = review;
        const { authority, watchId } = snapshot.provenance;
        const watch = watchId ? await db.one<Pick<KnowledgeWatch, "enabled" | "trust_auto_apply">>(Prisma.sql`
          SELECT enabled,trust_auto_apply FROM studio.studio_knowledge_watches
          WHERE location_id=${job.location_id} AND id=${watchId}::uuid AND subject_id=${snapshot.subject.id}::uuid`) : null;
        const trustAutoApply = watch?.enabled ? watch.trust_auto_apply : false;
        const { decisions } = validateKnowledgeCuratorResult(review.result, snapshot);
        const autoFindings = decisions.filter(decision => decision.action !== "ignore" && shouldAutoApplyKnowledgeUpdate({
          action: decision.action, lens: decision.lens, evidence: [{ authority, trustAutoApply }],
        })).map(decision => decision.finding_id);
        return await db.call<Record<string, unknown>>("studio_save_knowledge_curator", { ...fence, p_auto_findings: autoFindings });
      }
      if (typeof job.payload.outlineId !== "string" || !isKnowledgeId(job.payload.outlineId)) throw new StudioJobError("curator_input_unavailable", "The extraction review is unavailable.", false);
      if (typeof job.payload.admittedBatches === "number") return { batches: job.payload.admittedBatches };
      const { actorId, snapshot } = await db.call<{ actorId: string; snapshot: KnowledgeCuratorSnapshot }>("studio_prepare_knowledge_curator", fence);
      const { findings, ...contextSnapshot } = snapshot;
      const batches = knowledgeCuratorBatches(contextSnapshot, findings);
      if (!batches.length) return { batches: 0 };
      // The actor explicitly queued curation or authorized the import/discovery which created this job.
      const decision = await resolveLocationAiRoute(job.location_id, "knowledge_curate", {
        background: true, actorId, authorizedBackgroundMac: true,
      });
      return { batches: await db.call<number>("studio_admit_knowledge_curator_batches", {
        ...fence, p_batches: batches, p_route: toStudioTextRoute(decision),
      }) };
    } catch (error) {
      if (error instanceof AiRoutingError || (error instanceof StudioDbError && error.code === "P2020")) {
        throw new StudioJobError("curator_ai_wait", "Waiting for a Curator-capable AI connection in the Location order.", true, 300);
      }
      if (error instanceof StudioDbError && ["P0002", "42501"].includes(error.code ?? "")) {
        throw new StudioJobError("curator_evidence_unavailable", "The extraction, subject or its authorizing account is unavailable.", false);
      }
      throw error;
    }
  };
}
