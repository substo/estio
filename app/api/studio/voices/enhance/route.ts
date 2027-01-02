import { z } from "zod";
import { createHash } from "node:crypto";
import db from "@/lib/db";
import { studioRouteParams, withStudioRoute } from "@/lib/studio/route-context";
import { requireVoiceManager, resolveVoiceKey } from "@/lib/studio/voices/keys";
import { originVerified } from "@/lib/studio/voices/route-origin";
import { getStudioContentRecord } from "@/lib/studio/content";
import { boundedBytes, isolateVoice } from "@/lib/studio/voices/isolation";
import { takeDuration } from "@/lib/studio/voices/takes";

const fail = (error: string, status: number) => Response.json({ error }, { status, headers: { "Cache-Control":"no-store" } });

export const POST = withStudioRoute(async (request, {params}) => {
  const { locationId } = await studioRouteParams(params, request);
  if (!originVerified(request) || request.headers.get("X-Confirm-Isolation") !== "elevenlabs-paid" ||
      request.headers.get("content-type") !== "audio/wav") return fail("Confirm this paid request in Studio.", 403);
  const record = z.string().uuid().safeParse(request.headers.get("X-Record"));
  const attempt = z.string().uuid().safeParse(request.headers.get("X-Attempt"));
  const access = await requireVoiceManager(locationId).catch(() => null);
  if (!record.success || !attempt.success || !access) return fail("Check your admin access.", 403);
  const piece = await getStudioContentRecord(locationId, record.data);
  if (!piece || piece.record.archived) return fail("This script is unavailable.", 404);
  const key = await resolveVoiceKey(locationId, "elevenlabs");
  if (!key) return fail("Connect an ElevenLabs API key first.", 409);
  let bytes, seconds;
  try { bytes = await boundedBytes(request.body); seconds = takeDuration(bytes); }
  catch { return fail("Use a playable take of 0.5 to 60 seconds.", 400); }

  // Reserve the primary key before dispatch. A retry or lost response cannot send the same attempt twice.
  const id = "isolate-" + createHash("sha256").update(JSON.stringify([locationId,access.userId,attempt.data])).digest("hex");
  const metadata = { seconds, fundingScope: "location_elevenlabs", executionMode: "interactive" };
  const actor = await db.user.findFirst({where:{clerkId:access.userId,authRealm:access.app},select:{id:true}});
  try {
    await db.aiUsage.create({data:{ id, locationId, userId:actor?.id, resourceType:"studio_content", resourceId:record.data,
      featureArea:"voice_enhancement", action:"isolate", provider:"elevenlabs", model:"voice-isolator",
      estimatedCostUsd: seconds * 0.12 / 60, metadata:{...metadata,outcome:"unconfirmed"} }});
  } catch { return fail("This attempt is already recorded or metering is unavailable. Check usage before another request.",409); }
  try {
    const data = await isolateVoice(bytes,key);
    await db.aiUsage.update({where:{id},data:{metadata:{...metadata,outcome:"received"}}});
    return new Response(new Uint8Array(data),{headers:{"Content-Type":"audio/mpeg","Cache-Control":"private, no-store"}});
  } catch {
    return fail("No usable result. ElevenLabs may have charged this attempt. Check usage before trying again.", 502);
  }
});
