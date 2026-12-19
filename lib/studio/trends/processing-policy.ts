import { AI_WORKFLOW_CAPABILITIES } from "../../ai/workflow-capabilities";
import { parseLocationIdList } from "./opt-in";

export function trendsProcessingLocations(env: Record<string, string | undefined> = process.env): ReadonlySet<string> {
  if (env.STUDIO_TRENDS_ENABLED !== "1" || env.STUDIO_TRENDS_PROCESSING_ENABLED !== "1") return new Set();
  return parseLocationIdList(env.STUDIO_TRENDS_LOCATION_IDS);
}

export const TREND_TRANSCRIPT_PASTE_LIMIT = 16_000;
export const TREND_TRANSCRIPT_SUMMARY_LIMIT = 10_000;

export type ProcessingRoute = {
  kind: "device_codex" | "device_claude";
  deviceId: string;
  model: string | null;
};

export type ProcessingRouteOption = ProcessingRoute & {
  deviceLabel: string;
  readiness: "ready" | "mac_offline" | "mac_unavailable" | "subscription_unavailable";
};

export type ProcessingEvidence = {
  recordId: string;
  recordVersion: number;
  evidenceVersion: string | null;
  archived: boolean;
  reference: boolean;
  pending: boolean;
};

export type ProcessingIntent = {
  jobId: string;
  recordId: string;
  sourceAvailable: boolean;
  evidenceCurrent: boolean;
  evidenceVersion: string;
  selectedRoute: ProcessingRoute;
  state: "queued" | "waiting_for_mac" | "waiting_for_subscription" | "waiting_for_evidence" | "running" | "ready" | "failed" | "stopped";
  reason: "summary_execution_uncertain" | "evidence_changed" | "authority_changed" | "processing_disabled"
    | "trends_disabled" | "evidence_pending" | "route_unavailable" | "mac_revoked" | "job_failed" | "job_stopped"
    | "mac_offline" | "mac_unavailable" | "subscription_unavailable" | null;
};

export type ProcessingPlanInput = {
  expectedVersion: number;
  post: boolean;
  source: ProcessingEvidence | null;
  routes: ProcessingRouteOption[];
  intent: ProcessingIntent | null;
};

export function describeProcessingPlan(input: ProcessingPlanInput) {
  const { post, source, routes, ...plan } = input;
  const { trendsImport, paidApi } = AI_WORKFLOW_CAPABILITIES.library_summary;
  const sourceHref = source ? `/studio/library/${source.recordId}` : null;
  const reason = !post ? "post_required"
    : source && (source.archived || !source.reference) ? "source_unavailable"
    : source?.pending ? "evidence_pending"
    : !routes.length ? "mac_route_unavailable" : null;
  return {
    ...plan,
    enabled: true as const,
    source,
    actions: {
      importLink: { allowed: true as const },
      linkedMedia: { allowed: false as const, reason: "linked_media_unsupported" as const },
      summarizeTranscript: {
        allowed: reason === null,
        reason,
        evidenceModes: source?.evidenceVersion ? ["saved_transcript"] as const : ["paste_transcript"] as const,
        route: trendsImport.route,
        funding: trendsImport.funding,
        paidApi,
        rights: trendsImport.rights,
        maxEvidenceCharacters: TREND_TRANSCRIPT_SUMMARY_LIMIT,
        maxPasteCharacters: TREND_TRANSCRIPT_PASTE_LIMIT,
        routes,
      },
      pasteTranscript: { href: sourceHref ? `${sourceHref}#paste-source-transcript` : null },
      authorizedUpload: { href: "/studio/content", route: "requester_paired_mac_local_transcription" as const, funding: "local" as const },
      reviewSource: { href: sourceHref },
      knowledgeReview: { href: sourceHref ? `${sourceHref}#knowledge` : null, explicit: true as const },
    },
  };
}

export type ProcessingPlan = { enabled: false } | ReturnType<typeof describeProcessingPlan>;
export type ProcessingConfirmation = { recordId: string; reused: boolean; state: "imported"; version: number; intent: ProcessingIntent };
