import "server-only";
import { Prisma } from "@prisma/client";
import { getSavedEvidence } from "./knowledge-subject-sources";
import { savedTranscriptLine } from "./citation-navigation";
import { correctedSpeechPosition } from "./knowledge-evidence-policy";
import { studioDb } from "./studio-db";

export async function getSavedTranscriptCitation(
  locationId: string, recordId: string, recordVersion: number | null,
  citation: { statementId: string; revision: number; evidenceId: string },
) {
  const evidence = await getSavedEvidence(locationId, citation.statementId, citation.revision, citation.evidenceId);
  if (!evidence || evidence === "erased" || evidence.position.type !== "speech") return null;
  const { transcriptionId, sourceVersion } = evidence.position;
  const anchor = evidence.positionStatus === "verified_native" ? correctedSpeechPosition(evidence.position) : null;
  if (anchor) {
    if (evidence.position.recordId !== recordId) return null;
    if (recordVersion === null || evidence.source.removed) return { evidence, line: null };
    const current = await studioDb.one<{ transcript: string }>(Prisma.sql`
      SELECT v.transcript
      FROM studio.studio_records r
      CROSS JOIN LATERAL studio.studio_current_transcript_correction(r) v
      WHERE (r.location_id,r.id,r.version)=(${locationId},${recordId}::uuid,${recordVersion}::bigint)
        AND NOT r.archived AND r.deleted_at IS NULL
        AND v.id=${anchor.correctionRevisionId}::uuid
        AND studio.studio_corrected_transcript_quote(r.location_id,r.id,v.id,${anchor.transcriptionId}::uuid,
          ${anchor.chunkIndex}::integer,${anchor.segment}::integer,${anchor.segmentStart}::integer,
          ${anchor.segmentEnd}::integer,${evidence.quote})`);
    return { evidence, line: current ? savedTranscriptLine(current.transcript, evidence.quote, evidence.position) : null };
  }
  if (recordVersion === null || evidence.source.removed || evidence.source.recordId !== recordId) return null;
  const current = evidence.positionStatus === "verified_native" && typeof transcriptionId === "string" && typeof sourceVersion === "string"
    ? await studioDb.one<{ transcript: string; corrected: string | null }>(Prisma.sql`
      SELECT r.payload->>'transcript' AS transcript, (studio.studio_current_transcript_correction(r)).transcript AS corrected
      FROM studio.studio_records r
      CROSS JOIN LATERAL studio.studio_knowledge_raw_source_version(r,'body') v
      WHERE (r.location_id,r.id,r.version)=(${locationId},${recordId}::uuid,${recordVersion}::bigint)
        AND NOT r.archived AND r.deleted_at IS NULL AND r.payload->>'transcriptionId'=${transcriptionId}
        AND v.fingerprint=${sourceVersion} AND v.body=r.payload->>'transcript'
        AND v.positions IS NOT NULL`) : null;
  const line = current ? savedTranscriptLine(current.transcript, evidence.quote, evidence.position) : null;
  const changed = current?.corrected && line !== null
    && current.corrected.split("\n")[line] !== current.transcript.split("\n")[line];
  return { evidence, line: changed ? null : line };
}
