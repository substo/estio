import "server-only";
import { auth } from "@clerk/nextjs/server";
import prisma from "@/lib/db";
import { getStudioAccess } from "./access";
import { requestKnowledgeErasure, type KnowledgeErasureImpact } from "./knowledge-erasure-db";
import { productionErasureJournal } from "./knowledge-erasure-journal";

/** Server action boundary for the separate owner-confirmed privacy erasure flow. */
export async function requestStudioKnowledgeErasure(locationId: string, requestId: string,
  preview: Pick<KnowledgeErasureImpact, "kind" | "originalId" | "version" | "stamp">) {
  const access = await getStudioAccess(locationId);
  if (!access || (await auth()).actor) return { outcome: "unavailable" } as const;
  return requestKnowledgeErasure(prisma, productionErasureJournal(), access, requestId, preview);
}
