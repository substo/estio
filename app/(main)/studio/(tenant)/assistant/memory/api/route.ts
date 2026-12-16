import { auth } from "@clerk/nextjs/server";
import { getPlatformProfile } from "@/lib/platform/profile";
import { getStudioAccess } from "@/lib/studio/access";
import { canManageStudioAi } from "@/lib/studio/ai-settings-policy";
import { studioCommandResponse } from "@/lib/studio/command-http";
import { studioRouteParams, withStudioRoute } from "@/lib/studio/route-context";
import { StudioCommandError } from "@/lib/studio/command-error";
import { StudioDbError } from "@/lib/studio/db";
import { studioDb } from "@/lib/studio/studio-db";
import { parseMemoryChange, type MemoryChange, type MemoryState } from "@/lib/studio/creator-memory";

export const dynamic = "force-dynamic";

async function memory(locationId: string, change?: MemoryChange) {
  const [access, session] = await Promise.all([getStudioAccess(locationId), auth()]);
  if (!access || !canManageStudioAi(access) || session.actor || session.userId !== access.userId) {
    throw new StudioCommandError("Sign in as an admin to manage Studio memory.", 403);
  }
  try {
    return await studioDb.call<MemoryState>("studio_creator_memory_command", {
      p_location: locationId, p_app: access.app, p_user: access.userId, p_action: change?.action ?? "read",
      p_version: change?.version ?? null, p_id: change?.id ?? null,
      p_kind: change?.action === "save" ? change.kind : null, p_text: change?.action === "save" ? change.text : null,
    });
  } catch (error) {
    if (error instanceof StudioDbError && error.code === "23505") throw new StudioCommandError("That note is already saved.");
    if (error instanceof StudioDbError && error.code === "40001") throw new StudioCommandError("Another admin or tab changed these notes. Review the latest notes before saving.", 409);
    throw error;
  }
}

export const POST = withStudioRoute(async (request, { params }) => {
  const { locationId } = await studioRouteParams(params, request);
  return studioCommandResponse(request, { profile: getPlatformProfile, parse: parseMemoryChange, maxBytes: 2_000,
    execute: change => memory(locationId, change) });
});

export const GET = withStudioRoute(async (request, { params }) => {
  const { locationId } = await studioRouteParams(params, request);
  const headers = { "Cache-Control": "private, no-store" };
  try { return Response.json(await memory(locationId), { headers }); }
  catch (error) {
    return Response.json({ error: "Cannot open Studio memory. Check your admin access." },
      { status: error instanceof StudioCommandError ? error.status : 503, headers });
  }
});
