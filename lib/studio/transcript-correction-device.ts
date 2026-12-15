import { buildCorrectionGroups } from "./transcript-correction-matching";
import type { StudioDb } from "./db";
import {
  resolveCorrectionIds, type CorrectionGroup, type SpeechPosition, type VocabularySource,
} from "./transcript-correction-policy";

interface Snapshot {
  speech: SpeechPosition[];
  sources: VocabularySource[];
  excluded: CorrectionGroup[];
  fingerprint: string;
  route: unknown;
}

export async function executeTranscriptCorrection(db: StudioDb, tokenHash: string, app: string,
  estioAuthorizedBy: string | null, operation: "video_correction_plan" | "video_correction_check", body: Record<string, unknown>) {
  const args = { p_token_hash: tokenHash, p_app: app, p_estio_authorized_by: estioAuthorizedBy, p_body: body };
  const snapshot = await db.call<Snapshot | null>("studio_read_transcript_correction", args);
  if (!snapshot) return operation === "video_correction_plan" ? null : false;

  if (operation === "video_correction_check" && body.fingerprint !== snapshot.fingerprint) {
    // A lost response can repeat the identical receipt after publication changed the snapshot.
    return db.call<boolean>("studio_apply_transcript_correction", { ...args, p_changes: [] });
  }
  const groups = buildCorrectionGroups(snapshot);
  if (groups.length > 60) return operation === "video_correction_plan" ? null : false;
  if (operation === "video_correction_plan") return {
    fingerprint: snapshot.fingerprint, route: snapshot.route,
    groups: groups.map(group => ({ ...group, choices: group.choices.map(option =>
      ({ ...option, evidence: { ...option.evidence, ranges: [] } })) })),
  };
  const changes = resolveCorrectionIds(groups, body.ids as string[]);
  if (!changes) return false;
  return db.call<boolean>("studio_apply_transcript_correction", { ...args, p_changes: changes });
}
