import type { StudioDb } from "./db";
import { StudioCommandError } from "./command-error";
import { isKnowledgeId } from "./knowledge-policy";
import { isKnowledgeAuthority, type KnowledgeAuthority } from "./knowledge-base-policy";

export interface KnowledgeIntake {
  locationId: string;
  recordId: string;
  subjectId: string;
  watchId?: string;
  authority: KnowledgeAuthority;
}

/** A trusted background collector supplies its recorded authorizing account. SQL rechecks current membership. */
export interface KnowledgeIntakeActor {
  db: StudioDb;
  app: "estio" | "substo";
  actorId: string;
}

export async function enqueueKnowledgeIntake(input: KnowledgeIntake, actor?: KnowledgeIntakeActor): Promise<string | null> {
  const { locationId, recordId, subjectId, watchId, authority } = input;
  if (!isKnowledgeId(recordId) || !isKnowledgeId(subjectId) || (watchId !== undefined && !isKnowledgeId(watchId))
    || !isKnowledgeAuthority(authority)) throw new StudioCommandError("Invalid Knowledge intake.");
  if (!actor) {
    const { requireOwnStudioCommandLocation } = await import("./paid-workspace");
    const { studioDb } = await import("./studio-db");
    const access = await requireOwnStudioCommandLocation(locationId);
    // Signed-in callers cannot assign official/internal provenance via an arbitrary saved record.
    if (authority !== "community" || watchId) throw new StudioCommandError("Watch evidence must come from its authorized collector.", 403);
    actor = { db: studioDb, app: access.app, actorId: access.userId };
  }
  return actor.db.call("studio_queue_knowledge_intake", {
    p_location: locationId, p_app: actor.app, p_actor: actor.actorId,
    p_source: recordId, p_subject: subjectId, p_watch: watchId ?? null, p_authority: authority,
  });
}
