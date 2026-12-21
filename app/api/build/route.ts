import type { BuildTalk } from "@prisma/client";
import { getAdminProject, ownerMode, withOwnerLookup } from "@/lib/build/project-access";
import { body, failure, requestParams, response } from "@/lib/build/http";
import { guidanceDoc, jobFile, operator, operatorCommand, snapshot } from "@/lib/build/store";
import { pastTalks, talk, talkOwner, talkOwnerCommand, talks } from "@/lib/build/talk";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Only the relay and reconciliation code need the dispatch receipts.
function browserTalk(row: Pick<BuildTalk, "messages">) {
  const messages = Array.isArray(row.messages) ? row.messages.map(message => {
    if (!message || typeof message !== "object" || Array.isArray(message)) return message;
    const { id, role, text, at, sent } = message;
    return { id, role, text, at, sent };
  }) : row.messages;
  return { ...row, messages };
}

export async function GET(request: Request) {
  if (ownerMode() !== "normal") {
    try {
      return await withOwnerLookup(request, "GET", async actor => {
        if (requestParams(request).size) return response({ error: "Invalid Product lookup" }, 400);
        const { lookupProducts } = await import("@/lib/build/owner-lookup");
        const comparison = process.env.DEARBUILD_OWNER_COMPARISON_ENABLED === "1" && !request.url.includes("?")
          ? await import("@/lib/build/publication-owner")
            .then(({pinPublicationAvailability}) => pinPublicationAvailability(request,async () => actor))
            .catch(() => null) : null;
        const catalog = await lookupProducts(actor);
        return response(comparison && await comparison() ? {...catalog,publicationComparison:true} : catalog);
      });
    } catch (error) { return failure(error); }
  }
  // Pin the original session across the normal account lookup. Reuse even a
  // denial or failure from that lookup. The optional check cannot replace it.
  let issued: ReturnType<typeof getAdminProject> | undefined;
  const issue = () => issued ??= getAdminProject();
  const comparison = process.env.DEARBUILD_OWNER_MEMORY_ENABLED === "1" &&
    request.method === "GET" && !request.url.includes("?")
    ? await import("@/lib/build/publication-owner")
      .then(({ pinPublicationAvailability }) => pinPublicationAvailability(request, issue))
      .catch(() => null)
    : null;
  const actor = await issue();
  if (!actor) return response({ error: "Forbidden" }, 403);
  try {
    const params = requestParams(request), doc = params.get("doc"), job = params.get("job"), file = params.get("file");
    if (doc !== null) return response(await guidanceDoc(actor.project, doc));
    if (job !== null || file !== null) return response(await jobFile(actor.project, job ?? "", file ?? ""));
    const one = params.get("talk");
    if (one !== null) return response(browserTalk(await talk(actor.project, one)));
    const [state, conversations, past] = await Promise.all([snapshot(actor.project), talks(actor), pastTalks(actor.project)]);
    const available = await comparison?.().catch(() => false);
    const routing = process.env.DEARBUILD_OWNER_ROUTING_WRITE_ENABLED === "1" &&
      (await import("@/lib/build/routing-entry")).routingEntry() &&
      await (await import("@/lib/build/review-note-history")).hasHistoryMembership(actor);
    return response({ ...state, ...(routing ? { conditionalRouting: true } : {}), talks: conversations.map(browserTalk), pastTalks: past,
      ...(available ? { publicationComparison: true } : {}) });
  } catch (error) { return failure(error); }
}
export async function POST(request: Request) {
  const actor = await getAdminProject(request);
  if (!actor) return response({ error: "Forbidden" }, 403);
  try {
    const input = await body(request);
    if (typeof input?.action === "string" && input.action.startsWith("talk")) return response(browserTalk(await talkOwner(actor, talkOwnerCommand.parse(input))));
    return response(await operator(actor, operatorCommand.parse(input)));
  } catch (error) { return failure(error); }
}
