import { getPlatformProfile } from "@/lib/platform/profile";
import { StudioCommandError } from "@/lib/studio/command-error";
import { studioCommandResponse } from "@/lib/studio/command-http";
import { recordLinkId } from "@/lib/studio/record-link-policy";
import { studioRouteParams, withStudioRoute } from "@/lib/studio/route-context";
import { executeSubjectCreation, openSubjectCreation, subjectCreationOptions } from "@/lib/studio/subject-creation";
import { readSubjectCreationCommand } from "@/lib/studio/subject-creation-policy";

export const dynamic = "force-dynamic";
export const POST = withStudioRoute(async (request, { params }) => {
  const { locationId } = await studioRouteParams(params, request);
  return studioCommandResponse(request, { profile: getPlatformProfile, parse: readSubjectCreationCommand, maxBytes: 2_000,
    execute: cmd => executeSubjectCreation(locationId, cmd) });
});
export const GET = withStudioRoute(async (request, { params }) => {
  const { locationId } = await studioRouteParams(params, request);
  const query = new URL(request.url).searchParams;
  const review = query.get("review"), record = query.get("record");
  const reply = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
  if ((review !== null && !recordLinkId(review)) || (record !== null && !recordLinkId(record)))
    return reply({ error: "Saved Knowledge work is unavailable." }, 404);
  try {
    return reply(review ? await openSubjectCreation(locationId, review) : await subjectCreationOptions(locationId, record));
  } catch (error) {
    if (error instanceof StudioCommandError) return reply({ error: error.message }, error.status);
    return reply({ error: "Knowledge work is temporarily unavailable." }, 503);
  }
});
