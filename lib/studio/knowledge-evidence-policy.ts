import { describeExcerptPosition } from "./knowledge-subject-sources-policy";

/** What was proved about where a cited quote sits in its saved source unit. */
export type EvidencePositionStatus = "verified_native" | "verified_text" | "unverified" | "quote_only";

/** One saved citation, resolved by Statement, revision number and evidence id inside the reader's Location. */
export type SavedEvidence = {
  statementId: string;
  revision: number;
  evidenceId: string;
  subjectId: string | null;
  topicId: string | null;
  headRevision: number;
  /** The revision is not the current approved head. */
  historical: boolean;
  statementText: string;
  quote: string;
  relation: string;
  authority: string | null;
  source: { name: string | null; kind: string | null; url: string | null; removed: boolean; recordId: string | null; originalSaved: boolean; pasteId?: string | null };
  capturedAt: string | null;
  conversationTurnId?: string;
  fingerprint: string | null;
  positionStatus: EvidencePositionStatus;
  positionReason: string | null;
  byteRange: { start: number; end: number } | null;
  position: Record<string, unknown>;
  /** The quote came from the durable snapshot because the saved source unit is gone. */
  fromSnapshot: boolean;
};

export const evidenceUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The one canonical destination for a saved citation. It reopens on reload. */
export const evidenceHref = (statementId: string, revision: number, evidenceId: string) =>
  `/studio/knowledge/evidence/${statementId}/${revision}/${evidenceId}`;

export const POSITION_LABELS: Record<EvidencePositionStatus, string> = {
  verified_native: "Position verified in the source",
  verified_text: "Quote matched exactly in the saved text",
  unverified: "Position not verified",
  quote_only: "Saved quote only",
};

/** The position as precisely as it was recorded: the collector's own position first, then the verified byte range. */
export function describeEvidencePosition(evidence: Pick<SavedEvidence, "position" | "positionStatus" | "byteRange">): string | null {
  const ordinal = typeof evidence.position.ordinal === "number" ? `Pasted text, section ${evidence.position.ordinal + 1}` : null;
  const native = ordinal ?? describeExcerptPosition(evidence.position);
  const verified = evidence.positionStatus === "verified_native" || evidence.positionStatus === "verified_text";
  const range = verified && evidence.byteRange ? `Bytes ${evidence.byteRange.start}–${evidence.byteRange.end}` : null;
  return [native, range].filter(Boolean).join(" · ") || null;
}

export const RELATION_LABELS: Record<string, string> = {
  supports: "Supports", contradicts: "Contradicts", context: "Context", unspecified: "Cited",
};
