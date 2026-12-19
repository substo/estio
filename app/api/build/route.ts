import { getAdminProject } from "@/lib/build/project-access";
import { body, failure, requestParams, response } from "@/lib/build/http";
import { guidanceDoc, jobFile, operator, operatorCommand, snapshot } from "@/lib/build/store";
import { pastTalks, talk, talkOwner, talkOwnerCommand, talks } from "@/lib/build/talk";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const actor = await getAdminProject();
  if (!actor) return response({ error: "Forbidden" }, 403);
  try {
    const params = requestParams(request), doc = params.get("doc"), job = params.get("job"), file = params.get("file");
    if (doc !== null) return response(await guidanceDoc(actor.project, doc));
    if (job !== null || file !== null) return response(await jobFile(actor.project, job ?? "", file ?? ""));
    const one = params.get("talk");
    if (one !== null) return response(await talk(actor.project, one));
    const [state, conversations, past] = await Promise.all([snapshot(actor.project), talks(actor), pastTalks(actor.project)]);
    return response({ ...state, talks: conversations, pastTalks: past });
  } catch (error) { return failure(error); }
}
export async function POST(request: Request) {
  const actor = await getAdminProject(request);
  if (!actor) return response({ error: "Forbidden" }, 403);
  try {
    const input = await body(request);
    if (typeof input?.action === "string" && input.action.startsWith("talk")) return response(await talkOwner(actor, talkOwnerCommand.parse(input)));
    return response(await operator(actor, operatorCommand.parse(input)));
  } catch (error) { return failure(error); }
}
