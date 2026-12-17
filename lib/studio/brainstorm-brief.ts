import "server-only";
import { Prisma } from "@prisma/client";
import { StudioCommandError } from "./command-error";
import { type readBriefChoice, selectedBrief } from "./brainstorm-round";
import { requireCreationWriter, loadRecord, expose } from "./creation";
import { studioDb } from "./studio-db";
import { saveScriptBrief } from "./script-brief-edit";
import type { AgentFinal } from "./agent-policy";
import { resolveVideoCreationSource } from "./video-creation-source";
import type { PinnedVideoBrief } from "./video-creation-context";

/** A follow-up can refer to an earlier video selection in the same conversation.
 * Never borrow a later choice, another author's selection, or client-supplied text. */
export async function chooseBrainstormBrief(locationId: string, { recordId, turnId, idea }: ReturnType<typeof readBriefChoice>) {
  const access = await requireCreationWriter(locationId);
  const record = await loadRecord(access, recordId);
  if (!record || record.payload.knowledgeSetup) throw new StudioCommandError("Draft unavailable.", 404);
  const turn = await studioDb.one<{ result: AgentFinal; video_brief: PinnedVideoBrief | null; context_id: string | null }>(Prisma.sql`
    SELECT t.result, source.video_brief, source.id AS context_id
    FROM studio.studio_agent_turns t LEFT JOIN LATERAL (
      SELECT p.video_brief,p.id FROM studio.studio_agent_turns p
      WHERE p.location_id=t.location_id AND p.actor_app=t.actor_app AND p.record_id=t.record_id
        AND p.created_by_clerk_user_id=t.created_by_clerk_user_id AND p.status='done'
        AND p.seq<=t.seq AND p.video_brief IS NOT NULL ORDER BY p.seq DESC LIMIT 1
    ) source ON true
    WHERE t.location_id=${locationId} AND t.actor_app=${access.app}
      AND t.created_by_clerk_user_id=${access.userId} AND t.record_id=${recordId}::uuid
      AND t.id=${turnId}::uuid AND t.status='done'`);
  if (!turn?.result) throw new StudioCommandError("This answer is unavailable.", 404);
  const brief = selectedBrief(turn.result, idea);
  const { state, version } = expose(record);
  const pin = turn.context_id ?? undefined;
  if (state.brief === brief && state.briefTurnId === pin) return { recordId };
  if (state.brief.trim()) throw new StudioCommandError("A brief already exists. Open the editor to change it.", 409);
  if (turn.video_brief) {
    await resolveVideoCreationSource(access, recordId, state.source?.id ?? null, turn.video_brief.command);
  }
  await saveScriptBrief(locationId, recordId, version, brief, pin);
  return { recordId };
}
