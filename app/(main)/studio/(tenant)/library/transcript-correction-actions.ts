"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getStudioAccess } from "@/lib/studio/access";
import { studioDb } from "@/lib/studio/studio-db";

const undoRequest = z.object({
  locationId: z.string().min(1).max(255),
  recordId: z.string().uuid(),
  revision: z.string().uuid(),
  change: z.string().regex(/^[a-f0-9]{32}$/),
});

export async function undoTranscriptCorrection(input: z.infer<typeof undoRequest>) {
  const request = undoRequest.safeParse(input);
  if (!request.success) return false;
  const { locationId, recordId, revision, change } = request.data;
  const access = await getStudioAccess(locationId);
  if (!access) return false;
  const undone = await studioDb.call<boolean>("studio_undo_transcript_correction", {
    p_location_id: access.locationId, p_app: access.app, p_actor: access.userId,
    p_record_id: recordId, p_revision: revision, p_change: change,
  });
  if (undone) revalidatePath(`/studio/library/${recordId}`);
  return undone;
}
