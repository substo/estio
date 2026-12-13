import "server-only";
import { auth } from "@clerk/nextjs/server";
import { createHash } from "node:crypto";
import { cache } from "react";
import prisma from "@/lib/db";
import { getStudioAccess } from "./access";
import { studioDb } from "./studio-db";
import { requestKnowledgeErasure, type KnowledgeErasureImpact } from "./knowledge-erasure-db";
import { productionErasureJournal } from "./knowledge-erasure-journal";

export const getKnowledgeErasureOwner = cache(async (locationId: string) => {
  const access = await getStudioAccess(locationId);
  if (!access || (await auth()).actor) return null;
  const owner = await studioDb.call<boolean>("studio_can_erase_knowledge", {
    p_location: access.locationId, p_app: access.app, p_user: access.userId,
  });
  return owner ? access : null;
});

export function getConfiguredErasureJournal() {
  try { return productionErasureJournal(); } catch { return null; }
}

/** Server action boundary for the separate owner-confirmed privacy erasure flow. */
export async function requestStudioKnowledgeErasure(locationId: string, requestId: string,
  preview: Pick<KnowledgeErasureImpact, "kind" | "originalId" | "version" | "stamp">) {
  const access = await getKnowledgeErasureOwner(locationId);
  if (!access) return { outcome: "unavailable" } as const;
  const journal = getConfiguredErasureJournal();
  if (!journal) return { outcome: "disabled" } as const;
  return requestKnowledgeErasure(prisma, journal, access, requestId, preview);
}

export const getStudioErasureBrowserScope = cache(async (locationId: string) => {
  const access = await getStudioAccess(locationId);
  if (!access) return null;
  const epoch = await studioDb.call<string>("studio_knowledge_erasure_browser_epoch", {
    p_location: access.locationId, p_app: access.app, p_user: access.userId,
  });
  const account = createHash("sha256").update(JSON.stringify([access.app, access.userId, locationId])).digest("hex");
  const watch = epoch !== "0" || Boolean(process.env.STUDIO_KNOWLEDGE_ERASURE_LEDGER_ID);
  return { app: access.app, userId: access.userId, locationId, account, epoch, watch };
});
