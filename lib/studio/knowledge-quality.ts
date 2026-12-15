import "server-only";
import { StudioCommandError } from "./command-error";
import { StudioDbError } from "./db";
import { isKnowledgeId } from "./knowledge-policy";
import { requireOwnStudioCommandLocation } from "./paid-workspace";
import { studioDb } from "./studio-db";

export type SubjectQualityReport = {
  from: string;
  through: string;
  jobs: { total: number; attempted: number; failedAttempted: number; succeeded: number; failed: number; cancelled: number;
    retried: number; recovered: number; expired: number; expiredRecovered: number; missingReceipts: number };
  usage: { leases: number; measured: number; input: number | null; cached: number | null;
    cachedMeasured: number; output: number | null; tokens: number | null; debitedTokens: number | null };
  videos: { total: number; durationKnown: number; seconds: number | null; matched: number;
    matchedSeconds: number | null; matchedTokens: number | null };
  coverage: { units: number | null; checked: number | null; unknownSourceRuns: number };
  review: { pending: number; conflicts: number; humanKept: number; humanEdited: number; humanSkipped: number;
    otherDismissed: number; automatic: number; autoAdd: number; autoConfirm: number; humanUndone: number;
    autoUndone: number; changes: number };
  effects: { effects: number; statements: number };
  citations: { total: number; verified: number; unverified: number };
  editorialUnits: number;
  maintenance: { total: number; scheduled: number; failed: number; cancelled: number; unchanged: number;
    pending: number; stale: number; dismissed: number; applied: number; inProgress: number } | null;
  structure: { changes: number; approved: number; automatic: number; autoUndone: number; undone: number } | null;
  checks: { facts: number; jobs: number; finished: number };
  spending: { settled: number; micros: number | null; unresolved: number } | null;
};

export async function readSubjectQuality(locationId: string, subjectId: string) {
  if (!isKnowledgeId(subjectId)) throw new StudioCommandError("This subject is unavailable.", 404);
  const access = await requireOwnStudioCommandLocation(locationId);
  if (access.role !== "ADMIN") throw new StudioCommandError("A Location owner or admin is required.", 403);
  return studioDb.call<SubjectQualityReport | null>("studio_knowledge_subject_quality", {
    p_location: access.locationId, p_subject: subjectId, p_app: access.app, p_user: access.userId,
  }).catch((error: unknown) => {
    if (error instanceof StudioDbError && error.code === "42501") {
      throw new StudioCommandError("A Location owner or admin is required.", 403);
    }
    throw error;
  });
}
