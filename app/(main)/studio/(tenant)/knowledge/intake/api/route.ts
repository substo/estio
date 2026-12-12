import { studioRouteParams, withStudioRoute } from "@/lib/studio/route-context";
import { getPlatformProfile } from "@/lib/platform/profile";
import { studioCommandResponse } from "@/lib/studio/command-http";
import { executeKnowledgeIntake, knowledgeIntakeBodyLimit, readKnowledgeIntakeCommand } from "@/lib/studio/knowledge-intake";
export const dynamic = "force-dynamic";
async function POSTHandler(request: Request, { params }: { params: Promise<{}> }) {
  const { locationId } = await studioRouteParams(params, request);
  return studioCommandResponse(request, {
    profile: getPlatformProfile, parse: readKnowledgeIntakeCommand,
    execute: command => executeKnowledgeIntake(locationId, command), maxBytes: knowledgeIntakeBodyLimit,
  });
}
export const POST = withStudioRoute(POSTHandler);
