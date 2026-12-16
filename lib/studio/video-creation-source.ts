import "server-only";
import { Prisma } from "@prisma/client";
import type { StudioAccess } from "./access";
import { StudioCommandError } from "./command-error";
import { getKnowledgeOutline, getLatestKnowledgeOutline } from "./knowledge-extraction";
import { studioDb } from "./studio-db";
import {
  readyVideoSynthesis, videoBriefFits, videoBriefObservation, videoCreationEvidence, videoCreationMaterial,
  videoMaterialRefs, videoMaterialRevision, VIDEO_BRIEF_TOO_LARGE, type PinnedVideoBrief, type VideoBriefCommand,
} from "./video-creation-context";

export const VIDEO_BRIEF_CHANGED = "The saved video read changed or is unavailable. Reopen the brief in Knowledge.";

export async function resolveVideoCreationSource(access: StudioAccess, recordId: string | null, sourceId: string | null, command: VideoBriefCommand): Promise<PinnedVideoBrief> {
  const changed = () => new StudioCommandError(VIDEO_BRIEF_CHANGED, 409);
  if (!sourceId) throw changed();
  const [source, latest, outline] = await Promise.all([
    studioDb.one<{ id: string; version: number; title: string }>(Prisma.sql`
      SELECT s.id,s.version,s.title FROM studio.studio_records s
      WHERE s.location_id=${access.locationId} AND s.id=${sourceId}::uuid AND s.kind='reference' AND NOT s.archived AND s.deleted_at IS NULL
        AND (${recordId}::uuid IS NULL OR EXISTS (SELECT FROM studio.studio_record_links l
          WHERE l.location_id=s.location_id AND l.source_id=${recordId}::uuid AND l.target_id=s.id))`),
    getLatestKnowledgeOutline(access.locationId, sourceId),
    getKnowledgeOutline(access.locationId, command.outlineId),
  ]);
  if (source?.version !== command.sourceVersion || latest?.id !== command.outlineId || outline?.sourceId !== sourceId) throw changed();
  const synthesis = readyVideoSynthesis(outline);
  const material = synthesis && videoCreationMaterial(synthesis, command);
  if (!material) throw changed();
  const refs = new Set(videoMaterialRefs(material));
  const evidence = Object.fromEntries(outline.batches.flatMap(batch => (batch.result?.findings ?? []).flatMap((finding, index) => {
    const ref = `finding:${batch.reviewId}:${index}`;
    const item = refs.has(ref) && videoCreationEvidence(finding, batch.snapshot.units);
    return item ? [[ref, item] as const] : [];
  })));
  if (!refs.size || Object.keys(evidence).length !== refs.size || await videoMaterialRevision(material, evidence) !== command.revision) throw changed();
  const observation = videoBriefObservation(material, evidence, { id: source.id, title: source.title }, command.creative);
  if (!videoBriefFits(observation)) throw new StudioCommandError(VIDEO_BRIEF_TOO_LARGE, 422);
  return { command, sourceId, observation };
}
