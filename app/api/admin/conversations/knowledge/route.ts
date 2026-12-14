import { getActiveContactsAccess } from "@/lib/contacts/active-location-access";
import { knowledgeLookupRequest } from "@/lib/crm/knowledge-lookup-policy";
import { getPlatformProfile } from "@/lib/platform/profile";
import { getStudioAccess } from "@/lib/studio/access";
import { StudioCommandError } from "@/lib/studio/command-error";
import { studioCommandResponse } from "@/lib/studio/command-http";
import { StudioDbError } from "@/lib/studio/db";
import { studioDb } from "@/lib/studio/studio-db";

export const dynamic = "force-dynamic";

export function POST(request: Request) {
  const profile = getPlatformProfile();
  return studioCommandResponse(request, {
    profile: () => profile,
    maxBytes: 2_000,
    parse(value) {
      const parsed = knowledgeLookupRequest.safeParse(value);
      if (!parsed.success) throw new StudioCommandError("Check the Knowledge lookup request.");
      return parsed.data;
    },
    async execute({ scope, command }) {
      const account = await profile;
      if (account?.userId !== scope.accountId || account.sessionId !== scope.sessionId || account.brand !== scope.app)
        throw new StudioCommandError("The signed-in account changed. Reopen Conversations.", 409);

      const [crm, studio] = await Promise.all([
        getActiveContactsAccess(scope.locationId), getStudioAccess(scope.locationId),
      ]);
      if (!crm || !studio || crm.userId !== account.userId || studio.userId !== crm.userId
        || crm.locationId !== scope.locationId || studio.locationId !== crm.locationId || studio.app !== account.brand)
        throw new StudioCommandError("Knowledge lookup requires CRM and Studio access to the selected workspace.", 403);

      try {
        const data = await studioDb.call<unknown>("studio_crm_knowledge_lookup", {
          p_location: studio.locationId, p_app: studio.app, p_user: studio.userId,
          p_action: command.action,
          ...("subjectId" in command ? { p_subject: command.subjectId } : {}),
          ...(command.action === "search" ? { p_focus: command.focus } : {}),
          ...(command.action === "citation" ? {
            p_statement: command.statementId, p_revision: command.revision, p_evidence: command.evidenceId,
          } : {}),
        });
        if (data === null) throw new StudioCommandError("This citation is unavailable. Search again for current evidence.", 404);
        return data;
      } catch (error) {
        if (error instanceof StudioDbError && error.code === "P0002")
          throw new StudioCommandError("This subject is unavailable. Reopen the lookup to choose a subject.", 404);
        throw error;
      }
    },
  });
}
