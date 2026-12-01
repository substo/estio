import { getPlatformProfile } from "@/lib/platform/profile";
import { studioCommandResponse } from "@/lib/studio/command-http";
import { parseScreenCommand, subjectCommand } from "@/lib/studio/knowledge-screen-commands";
import { executeSubjectCommand } from "@/lib/studio/knowledge-screen-mutations";
import { studioRouteParams, withStudioRoute } from "@/lib/studio/route-context";

export const POST = withStudioRoute(async (request: Request, { params }: { params: Promise<{}> }) => {
  const { locationId } = await studioRouteParams(params, request);
  return studioCommandResponse(request, {
    profile: getPlatformProfile,
    parse: input => parseScreenCommand(subjectCommand, input),
    execute: input => executeSubjectCommand(locationId, input),
  });
});
