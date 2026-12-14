import "server-only";
import { auth } from "@clerk/nextjs/server";
import { notFound } from "next/navigation";
import { getStudioAccess } from "./access";
import { studioDb } from "./studio-db";
import { StudioDbError } from "./db";
import { verifyUserIsLocationAdmin } from "@/lib/auth/permissions";
import { recordLinkId } from "./record-link-policy";
import type { PublicationState } from "@/lib/website/knowledge-publication-policy";

export async function knowledgeWebsiteContext(locationId: string, subjectId: string) {
  if (!recordLinkId(subjectId)) return null;
  const [access, session] = await Promise.all([getStudioAccess(locationId), auth()]);
  if (!access || session.actor || access.role !== "ADMIN" ||
    !await verifyUserIsLocationAdmin(access.userId, access.locationId, access.app)) return null;
  return { p_location: access.locationId, p_app: access.app, p_user: access.userId, p_subject: subjectId };
}

export async function loadKnowledgeWebsiteWorkspace(locationId: string, subjectId: string) {
  const context = await knowledgeWebsiteContext(locationId, subjectId);
  if (!context) notFound();
  try {
    const state = await studioDb.call<PublicationState | null>("studio_read_knowledge_website", { ...context, p_query: "" });
    if (state) return { state, app: context.p_app };
  } catch (error) {
    if (!(error instanceof StudioDbError) || error.code !== "42501") throw error;
  }
  notFound();
}
