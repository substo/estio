"use server";
import { auth } from "@clerk/nextjs/server";
import { z } from "zod";
import { getStudioContentRecord } from "@/lib/studio/content";
import { studioDb } from "@/lib/studio/studio-db";
import { beatKey } from "@/lib/studio/voices/takes-store";
import { parseScript } from "@/lib/studio/video-assembly/script";

const uuid = z.string().uuid();
const selection = z.object({
  locationId: z.string().min(1), recordId: uuid, version: z.number().int().positive(),
  beat: z.number().int().min(1).max(200), previous: uuid.nullable(), id: uuid, original: uuid,
  finish: z.enum(["restore","level","original","isolated"]),
}).strict();

export async function selectRecording(input: z.infer<typeof selection>) {
  if ((await auth()).actor) return false;
  const s = selection.parse(input);
  const piece = await getStudioContentRecord(s.locationId, s.recordId);
  if (!piece || piece.record.archived || Number(piece.record.version) !== s.version) return false;
  const line = parseScript(String(piece.record.payload.script ?? ""))[s.beat - 1];
  if (!line) return false;
  const { access } = piece;
  const id = await studioDb.call("studio_select_voice_take", {
    p_location_id: access.locationId, p_actor_app: access.app, p_clerk_user_id: access.userId,
    p_record_id: s.recordId, p_version: s.version, p_beat: s.beat, p_key: beatKey(line),
    p_upload: s.id, p_original: s.original, p_finish: s.finish, p_previous: s.previous,
  });
  return id === s.id;
}
