import { getPlatformProfile } from "@/lib/platform/profile";
import { studioCommandResponse } from "@/lib/studio/command-http";
import { studioRouteParams, withStudioRoute } from "@/lib/studio/route-context";
import { readBriefChoice } from "@/lib/studio/brainstorm-round";
import { chooseBrainstormBrief } from "@/lib/studio/brainstorm-brief";

export const dynamic = "force-dynamic";
export const POST = withStudioRoute(async (request, { params }) => {
  const { locationId } = await studioRouteParams(params, request);
  return studioCommandResponse(request, { profile: getPlatformProfile, parse: readBriefChoice, maxBytes: 1024,
    execute: choice => chooseBrainstormBrief(locationId, choice),
  });
});
