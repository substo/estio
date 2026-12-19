import type { KnowledgeFailureUsage } from "../knowledge-failure-usage";
import type { ResultValidationIssue } from "../result-validation";
import type { StudioJob } from "./queue";

/**
 * A handler failure. `retryable` covers transient causes (provider outage, rate
 * limit, network); permanent causes (bad input, missing key) fail immediately.
 * Messages are shown to workspace members, so never include secrets.
 */
export class StudioJobError extends Error {
  knowledgeUsage?: KnowledgeFailureUsage;
  constructor(public readonly code: string, message: string, public readonly retryable: boolean, public readonly retryAfterSeconds?: number, public readonly stage?: string, public readonly issueCodes?: readonly ResultValidationIssue[], public readonly issuePaths?: readonly string[]) {
    super(message); this.name = "StudioJobError";
  }
}
/** A definitive provider rejection response; no successful processing was returned. */
export class StudioProviderRejectedError extends StudioJobError {}

export interface StudioJobContext { signal: AbortSignal; workerId: string }
export type StudioJobHandler = (job: StudioJob, context: StudioJobContext) => Promise<Record<string, unknown>>;

/** Proves the hosted worker is running and can reach the queue. No AI spend. */
const diagnostic: StudioJobHandler = async (_job, context) => ({ ok: true, workerId: context.workerId, checkedAt: new Date().toISOString() });

export const studioJobHandlers: Record<string, StudioJobHandler> = { "studio.diagnostic": diagnostic };
export const studioJobKindLabels: Record<string, string> = { "studio.knowledge_agent": "Knowledge comparison", "studio.knowledge_discover": "Find Knowledge sources (your Mac)", "studio.knowledge_triage": "Sort takeaways by your preferences (your Mac)", "studio.knowledge_watch": "Check Knowledge source", "studio.knowledge_repository": "Read repository docs (your Mac)", "studio.knowledge_synthesize": "Knowledge synthesis", "studio.knowledge_curate": "Curate subject knowledge", "studio.import_knowledge": "Prepare imported source knowledge", "studio.source_details": "YouTube details and comments (your Mac)", "studio.text_run": "Subscription text workflow", "studio.onboarding_fetch": "Business onboarding: reading your website", "studio.onboarding_research": "Business onboarding: research", "studio.onboarding_apply": "Business onboarding: saving research from your Mac", "studio.library_summary": "Library summary", "studio.brand_profile": "Brand profile", "studio.youtube_discovery": "YouTube discovery", "studio.knowledge_extract": "Knowledge extraction", "studio.script_brief": "Script brief", "studio.idea_review": "Idea review", "studio.diagnostic": "Worker check", "studio.youtube_search": "Related YouTube search (your Mac)", "studio.youtube_search_egress": "Related YouTube search (connected phone network)", "studio.transcribe_upload": "Transcribe upload" };
studioJobKindLabels["studio.knowledge_feature_card"] = "Build Knowledge feature card (your Mac)";
studioJobKindLabels["studio.trends_monitor"] = "Trends monitoring";
