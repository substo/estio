import "server-only";
import { Prisma } from "@prisma/client";
import { getSavedEvidence } from "./knowledge-subject-sources";
import { savedTranscriptLine } from "./citation-navigation";
import { studioDb } from "./studio-db";

export async function getSavedTranscriptCitation(
  locationId: string, recordId: string, recordVersion: number,
  citation: { statementId: string; revision: number; evidenceId: string },
) {
  const evidence = await getSavedEvidence(locationId, citation.statementId, citation.revision, citation.evidenceId);
  if (!evidence || evidence === "erased" || evidence.source.removed || evidence.source.recordId !== recordId
    || evidence.position.type !== "speech") return null;
  const { transcriptionId, sourceVersion } = evidence.position;
  const current = evidence.positionStatus === "verified_native" && typeof transcriptionId === "string" && typeof sourceVersion === "string"
    ? await studioDb.one<{ transcript: string }>(Prisma.sql`
      SELECT r.payload->>'transcript' AS transcript FROM studio.studio_records r
      CROSS JOIN LATERAL studio.studio_knowledge_source_version(r,'body') v
      WHERE (r.location_id,r.id,r.version)=(${locationId},${recordId}::uuid,${recordVersion}::bigint)
        AND NOT r.archived AND r.deleted_at IS NULL AND r.payload->>'transcriptionId'=${transcriptionId}
        AND v.fingerprint=${sourceVersion} AND v.body=r.payload->>'transcript'
        AND v.positions IS NOT NULL`) : null;
  return { evidence, line: current ? savedTranscriptLine(current.transcript, evidence.quote, evidence.position) : null };
}
