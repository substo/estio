import "server-only";
import { auth } from "@clerk/nextjs/server";
import { Prisma } from "@prisma/client";
import { headers } from "next/headers";
import db from "../db";
import { adminProject, BuildForbidden, getAdminProject, projectIdOf } from "./project-access";
import { isLibraryReviewEventId, normalizeLibraryReviewNote } from "./review-note";
import { checkOperator } from "./store";

const library = {
  origin: "https://estio.co", environment: "production", editionKey: "estio", routeTemplate: "/studio/library",
} as const;
type Scope = typeof library & { projectId: string; reviewerId: string };
type Tx = Prisma.TransactionClient;
const recentLimit = 20;

// DearBuild owner read only. No Studio records, Location selection or Review ticket.
async function ownerSession() {
  const h = await headers();
  const host = h.get("host");
  if (process.env.DEARBUILD_REVIEW_ENVIRONMENT !== library.environment ||
      host !== "estio.co" || h.get("x-forwarded-host") !== host || h.get("x-forwarded-proto") !== "https" ||
      (h.has("x-forwarded-port") && h.get("x-forwarded-port") !== "443") ||
      (h.has("origin") && h.get("origin") !== library.origin) ||
      !["same-origin", "none"].includes(h.get("sec-fetch-site") ?? "") ||
      h.has("forwarded") || h.has("authorization") || h.has("proxy-authorization")) throw new BuildForbidden();

  const { isAuthenticated, sessionStatus, tokenType, actor, userId, sessionId } = await auth();
  if (!isAuthenticated || sessionStatus !== "active" || tokenType !== "session_token" ||
      actor != null || !userId?.trim() || !sessionId?.trim()) throw new BuildForbidden();
  return { userId, sessionId };
}

// Compare only within this operation. A restored role or a replacement under
// the same key cannot complete an earlier read. Hold final locks through commit.
async function ownerVersions(tx: Tx, scope: Scope, lock: boolean) {
  const rows = await tx.$queryRaw<{ versions: string[] }[]>`
    SELECT ARRAY[u.xmin::text, m."reviewVersion"::text, o.xmin::text, e.xmin::text] AS versions
    FROM public."BuildProjectMember" m
    JOIN public."User" u ON u.id = m."userId"
    JOIN public."BuildOrigin" o ON o."projectId" = m."projectId" AND o.origin = ${scope.origin}
    JOIN public."BuildEdition" e ON e."projectId" = o."projectId" AND e.key = o."editionKey"
    WHERE m."projectId" = ${scope.projectId} AND m."userId" = ${scope.reviewerId}
      AND m.role = 'OWNER' AND m."revokedAt" IS NULL
      AND o.environment = ${scope.environment} AND e.key = ${scope.editionKey}
    ${lock ? Prisma.sql`FOR SHARE` : Prisma.empty}`;
  if (rows.length !== 1) throw new BuildForbidden();
  return rows[0].versions;
}

async function readAsAuthor<T>(read: (tx: Tx, scope: Scope) => Promise<T>) {
  try {
    const initial = await ownerSession();
    const actor = await getAdminProject();
    if (!actor || actor.clerkUserId !== initial.userId) throw new BuildForbidden();
    const projectId = projectIdOf(adminProject(actor, "read"));
    const scope = { ...library, projectId, reviewerId: actor.internalUserId };
    async function recheck() {
      const current = await ownerSession();
      if (current.userId !== initial.userId || current.sessionId !== initial.sessionId) throw new BuildForbidden();
    }

    const result = await db.$transaction(async tx => {
      await checkOperator(tx, actor, "before");
      const versions = await ownerVersions(tx, scope, false);
      await recheck();
      const value = await read(tx, scope);
      await checkOperator(tx, actor, "lock");
      const locked = await ownerVersions(tx, scope, true);
      if (versions.some((v, i) => v !== locked[i])) throw new BuildForbidden();
      await recheck();
      return value;
    }, { isolationLevel: "ReadCommitted" });
    await recheck();
    return result;
  } catch {
    throw new BuildForbidden();
  }
}

/** A bounded index of the author's observations. Never load prose for this list. */
export function recentLibraryReviewNotes() {
  return readAsAuthor(async (tx, scope) => {
    const rows = await tx.buildReviewNote.findMany({
      where: scope, orderBy: [{ recordedAt: "desc" }, { eventId: "desc" }], take: recentLimit + 1,
      select: { eventId: true, recordedAt: true, kind: true, placementKey: true },
    });
    const items = rows.slice(0, recentLimit).map(({ eventId, recordedAt, kind, placementKey }) =>
      ({ eventId, recordedAt: recordedAt.toISOString(), kind, placementKey }));
    return { items, partial: rows.length > recentLimit };
  });
}

/** Historical capture only. A missing event and an event outside this scope look identical. */
export function readLibraryReviewNote(eventId: string) {
  return readAsAuthor(async (tx, scope) => {
    if (!isLibraryReviewEventId(eventId)) throw new BuildForbidden();
    const row = await tx.buildReviewNote.findUnique({
      where: { projectId_eventId: { projectId: scope.projectId, eventId }, ...scope },
      select: {
        eventId: true, recordedAt: true, comment: true, goal: true, releaseRevision: true, buildId: true,
        routeTemplate: true, viewportClass: true, kind: true, placementKey: true, placementVersion: true,
        pointX: true, pointY: true, frame: true, regionLeft: true, regionTop: true, regionRight: true, regionBottom: true,
      },
    });
    if (!row) return null;
    const { kind, routeTemplate, viewportClass, comment, goal, pointX, pointY } = row;
    const page = { routeTemplate, viewportClass };
    const selection = kind === "element" ? {
      kind, placement: { ...page, key: row.placementKey, version: row.placementVersion,
        position: { x: (pointX ?? NaN) / 1000, y: (pointY ?? NaN) / 1000 } },
    } : kind === "region" ? {
      kind, ...page, frame: row.frame,
      bounds: { left: row.regionLeft, top: row.regionTop, right: row.regionRight, bottom: row.regionBottom },
    } : { kind, ...page };
    const note = normalizeLibraryReviewNote({ eventId: row.eventId, comment, ...(goal !== null && { goal }), selection });
    if (!note) throw new BuildForbidden();
    return {
      ...note, recordedAt: row.recordedAt.toISOString(), edition: scope.editionKey,
      origin: scope.origin, environment: scope.environment,
      release: { revision: row.releaseRevision, buildId: row.buildId },
    };
  });
}
