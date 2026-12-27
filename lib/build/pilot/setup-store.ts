import "server-only";
import { Prisma } from "@prisma/client";
import { isDeepStrictEqual } from "node:util";
import db from "../../db";
import { nodeSpec } from "../contract";
import { appendPilotSetupDecision } from "../product-memory-store";
import { adminProject, BuildForbidden, projectIdOf, type BuildAdmin } from "../project-access";
import { BuildConflict, json, lockBuildLedger, requireCondition } from "../store";
import { pilotCatalog, pilotNodeSpec } from "./setup-catalog";
import { isPageFeature } from "./page-feature-node";
import { pilotSetupEnabled } from "./setup-gate";
import type { SetupPreview, SetupRequest } from "./setup-api";

export async function checkSetupOwner(tx: Prisma.TransactionClient, actor: BuildAdmin, projectId: string, lock: boolean) {
  if (!pilotSetupEnabled()) throw new BuildForbidden();
  const owners = await tx.$queryRaw<{ userId: string; eligible: boolean; membership:string; account:string }[]>`
    SELECT m."userId", m."reviewVersion"::text AS membership, u.xmin::text AS account, COALESCE(u."authRealm" = 'estio' AND u."platformRole" = 'PLATFORM_ADMIN'
      AND u."clerkId" = ${actor.clerkUserId}, false) AS eligible
    FROM public."BuildProjectMember" m JOIN public."User" u ON u.id = m."userId"
    WHERE m."projectId" = ${projectId} AND m."role" = 'OWNER' AND m."revokedAt" IS NULL
    ${lock ? Prisma.sql`FOR SHARE OF m, u` : Prisma.empty}`;
  if (owners.length !== 1 || owners[0].userId !== actor.internalUserId || !owners[0].eligible)
    throw new BuildForbidden();
  return owners[0];
}

export async function setupState(tx: Prisma.TransactionClient, actor: BuildAdmin, projectId: string, lock: boolean): Promise<SetupPreview["status"]> {
  const ids = pilotCatalog.features.map(({ id }) => id);
  const rows = await tx.$queryRaw<{ id: string; revision: number; projectId: string; spec: unknown }[]>`
    SELECT id, revision, "projectId", spec FROM public."BuildNode"
    WHERE id = ANY(${ids}::text[]) OR ("projectId" = ${projectId} AND spec ? 'productIdentity')
    ${lock ? Prisma.sql`FOR SHARE` : Prisma.empty}`;
  if (!rows.length) {
    const hasMemory = await tx.buildMemoryEvent.findFirst({ where: { projectId }, select: { eventId: true } });
    return hasMemory ? "conflict" : "ready";
  }
  if (rows.some(row => !ids.includes(row.id) && !isPageFeature(row, actor.internalUserId))) return "conflict";
  const exact = pilotCatalog.features.every(feature => {
    const row = rows.find(row => row.id === feature.id);
    if (!row || row.projectId !== projectId || row.revision !== 1) return false;
    const parsed = nodeSpec.safeParse(row.spec);
    const first = parsed.success && parsed.data.productIdentity?.confirmations[0];
    return !!first && isDeepStrictEqual(row.spec, pilotNodeSpec(feature, actor.internalUserId, first.at));
  });
  return exact ? "confirmed" : "conflict";
}

export async function runPilotSetup(input: SetupRequest, actor: BuildAdmin, check: () => Promise<void>): Promise<SetupPreview> {
  const projectId = projectIdOf(adminProject(actor, "read"));
  const writing = input.action !== "preview";
  return db.$transaction(async tx => {
    if (writing) {
      requireCondition(input.digest === pilotCatalog.digest, "Pilot catalog changed");
      await lockBuildLedger(tx);
      const project = await tx.$queryRaw<unknown[]>`SELECT 1 FROM public."BuildProject" WHERE id = ${projectId} FOR KEY SHARE`;
      requireCondition(project.length === 1, "Pilot project missing");
    }
    await check();
    await checkSetupOwner(tx, actor, projectId, writing);
    let status = await setupState(tx, actor, projectId, writing);
    if (input.action === "confirm-features") {
      requireCondition(status !== "conflict", "Pilot identities conflict");
      if (status === "ready") {
        const at = new Date().toISOString();
        await tx.buildNode.createMany({ data: pilotCatalog.features.map(feature => ({
          id: feature.id, projectId, revision: 1, spec: json(pilotNodeSpec(feature, actor.internalUserId, at)),
        })) });
        status = "confirmed";
      }
    } else if (input.action === "approve-decision") {
      requireCondition(status === "confirmed", "Pilot features must be confirmed first");
      await appendPilotSetupDecision(tx, actor, input);
    }
    const approved = status === "confirmed" ? await tx.buildMemoryEvent.findMany({
      where: { projectId, action: "accept", actor: "owner", actorId: actor.internalUserId,
        eventId: { in: pilotCatalog.decisions.map(entry => entry.id + "-accept") } },
      select: { recordId: true }, orderBy: { recordId: "asc" },
    }) : [];
    if (!pilotSetupEnabled()) throw new BuildForbidden();
    await check();
    return { ...pilotCatalog, status, approved: approved.map(row => row.recordId) };
  }, { isolationLevel: writing ? "ReadCommitted" : "RepeatableRead", timeout: 8000 }).catch(error => {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
      throw new BuildConflict("Pilot identity or memory ID already exists");
    throw error;
  });
}
