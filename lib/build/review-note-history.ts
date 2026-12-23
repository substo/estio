import "server-only";
import { auth } from "@clerk/nextjs/server";
import { Prisma } from "@prisma/client";
import { headers } from "next/headers";
import { associationRequestBound } from "../auth/association-ingress";
import { assertCommentPath, inOwnerSubmission, ownerFilingEnabled, ownerRoutingEnabled } from "./owner-filing-access";
import { associationPath, sharePath, type OwnerPostPath } from "../auth/host-routing-policy";
import db from "../db";
import { requestParams } from "./http";
import { ownerRequestActor } from "./owner-request";
import { recentReviewNoteLimit, reviewNotePageRequest, unfiledNotesRequest, type UnfiledNotesRequest, type ReviewNotePageRequest, type ReviewNoteDetail } from "./review-history-api";
import { adminProject, BuildForbidden, getAdminProject, ownerMode, withOwnerLookup, refreshReadAdmin, projectIdOf, type BuildAdmin } from "./project-access";
import { isLibraryReviewEventId, normalizeLibraryReviewNote, type LibraryReviewNote } from "./review-note";
import { checkOperator, lockBuildLedger } from "./store";

const library = {
  origin: "https://estio.co", environment: "production", editionKey: "estio", routeTemplate: "/studio/library",
} as const;
type Scope = typeof library & { projectId: string; reviewerId: string };
type Tx = Prisma.TransactionClient;
export type ReviewHistoryEntry = Readonly<{ request: Request; actor: BuildAdmin; sessionId: string }>;

export async function activeOwnerSession() {
  const { isAuthenticated, sessionStatus, tokenType, actor, userId, sessionId } = await auth();
  if (!isAuthenticated || sessionStatus !== "active" || tokenType !== "session_token" ||
      actor != null || !userId?.trim() || !sessionId?.trim()) throw new BuildForbidden();
  return { userId, sessionId };
}

const override = /^x(?:dearbuild|build|estio)?(?:review)?(?:actor|reviewer|author|user|clerkuser|internaluser|account|session|location|studiotenant|edition|environment|origin|route|event)(?:id|key|template)?$/;

// DearBuild owner read only. No Studio records, Location selection or Review ticket.
function lookupHistoryEnabled() {
  return ownerMode() === "lookup" && process.env.DEARBUILD_OWNER_HISTORY_ENABLED === "1" &&
    process.env.DEARBUILD_REVIEW_ENVIRONMENT === library.environment;
}

export async function lookupHistoryAvailable(actor: BuildAdmin) {
  return lookupHistoryEnabled() && hasHistoryMembership(actor);
}

export async function hasHistoryMembership(actor: BuildAdmin) {
  if (process.env.DEARBUILD_REVIEW_ENVIRONMENT !== library.environment) return false;
  try {
    const projectId = projectIdOf(adminProject(actor,"read"));
    await ownerVersions(db, {...library,projectId,reviewerId:actor.internalUserId},false);
    return true;
  } catch { return false; }
}

async function ownerSession(entry?: ReviewHistoryEntry, lookup = false) {
  const h = await headers();
  const host = h.get("host");
  if (process.env.DEARBUILD_REVIEW_ENVIRONMENT !== library.environment ||
      host !== "estio.co" || h.get("x-forwarded-host") !== host || h.get("x-forwarded-proto") !== "https" ||
      (h.has("x-forwarded-port") && h.get("x-forwarded-port") !== "443") ||
      (h.has("origin") && h.get("origin") !== library.origin) ||
      !["same-origin", "none"].includes(h.get("sec-fetch-site") ?? "") ||
      h.has("forwarded") || h.has("authorization") || h.has("proxy-authorization")) throw new BuildForbidden();

  if (entry) {
    const { request } = entry;
    if (request.signal.aborted || (lookup ? !lookupHistoryEnabled() : process.env.DEARBUILD_OWNER_MEMORY_ENABLED !== "1") ||
        h.get("origin") !== library.origin || h.get("sec-fetch-site") !== "same-origin") throw new BuildForbidden();
    for (const key of ["host", "origin", "sec-fetch-site", "x-forwarded-host", "x-forwarded-proto",
      "x-forwarded-port", "forwarded", "authorization", "proxy-authorization", "cookie"]) {
      if (request.headers.get(key) !== h.get(key)) throw new BuildForbidden();
    }
    for (const key of request.headers.keys()) {
      if (override.test(key.replace(/[-_.]/g, ""))) throw new BuildForbidden();
    }
  }
  const session = await activeOwnerSession();
  if (entry && (session.userId !== entry.actor.clerkUserId || session.sessionId !== entry.sessionId)) throw new BuildForbidden();
  return session;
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

async function readAsAuthor<T>(entry: ReviewHistoryEntry | undefined, read: (tx: Tx, scope: Scope, versions: readonly string[]) => Promise<T>,
  isolationLevel: "ReadCommitted" | "RepeatableRead" = "ReadCommitted", lookup = false) {
  try {
    const initial = await ownerSession(entry,lookup);
    // A new gate can veto the original POST actor, never supply a replacement.
    const actor = lookup && entry ? await refreshReadAdmin(entry.actor) :
      entry ? await ownerRequestActor(entry.request, entry.actor) : await getAdminProject();
    if (!actor || actor.clerkUserId !== initial.userId) throw new BuildForbidden();
    const projectId = projectIdOf(adminProject(actor, "read"));
    const scope = { ...library, projectId, reviewerId: actor.internalUserId };
    async function recheck() {
      const current = await ownerSession(entry,lookup);
      if (current.userId !== initial.userId || current.sessionId !== initial.sessionId) throw new BuildForbidden();
    }

    const result = await db.$transaction(async tx => {
      await checkOperator(tx, actor, "before");
      const versions = await ownerVersions(tx, scope, false);
      await recheck();
      const value = await read(tx, scope, [...versions]);
      await checkOperator(tx, actor, "lock");
      const locked = await ownerVersions(tx, scope, true);
      if (versions.some((v, i) => v !== locked[i])) throw new BuildForbidden();
      await recheck();
      return value;
    }, { isolationLevel });
    await recheck();
    return result;
  } catch {
    throw new BuildForbidden();
  }
}

/** A bounded index of the author's observations. Never load prose for this list. */
export function recentLibraryReviewNotes(entry?: ReviewHistoryEntry) {
  return readAsAuthor(entry, async (tx, scope) => {
    const rows = await tx.buildReviewNote.findMany({
      where: scope, orderBy: [{ recordedAt: "desc" }, { eventId: "desc" }], take: recentReviewNoteLimit + 1,
      select: { eventId: true, recordedAt: true, kind: true, placementKey: true },
    });
    const items = rows.slice(0, recentReviewNoteLimit).map(({ eventId, recordedAt, kind, placementKey }) =>
      ({ eventId, recordedAt: recordedAt.toISOString(), kind, placementKey }));
    return { items, partial: rows.length > recentReviewNoteLimit };
  }, "ReadCommitted", !!entry && ownerMode() === "lookup");
}

// Page from an immutable, scoped note in one statement. A new comment at
// the top cannot shift an older page. Read backwards for the nearest newer
// rows and restore newest-first order before projecting the references.
export function pageLibraryReviewNotes(request: ReviewNotePageRequest, entry: ReviewHistoryEntry) {
  const { boundary, direction } = reviewNotePageRequest.parse(request);
  const older = direction === "older";
  const comparison = older ? Prisma.sql`<` : Prisma.sql`>`;
  const order = older ? Prisma.sql`DESC` : Prisma.sql`ASC`;
  return withLibraryReviewIndex(entry, async (tx, scope) => {
    const rows = await tx.$queryRaw<{
      eventId: string; recordedAt: Date; kind: string; placementKey: string | null;
    }[]>`
      SELECT n."eventId", n."recordedAt", n.kind, n."placementKey"
      FROM "BuildReviewNote" anchor
      JOIN "BuildReviewNote" n
        ON n."projectId" = anchor."projectId" AND n."reviewerId" = anchor."reviewerId"
        AND n."editionKey" = anchor."editionKey" AND n.origin = anchor.origin
        AND n.environment = anchor.environment AND n."routeTemplate" = anchor."routeTemplate"
      WHERE anchor."projectId" = ${scope.projectId} AND anchor."reviewerId" = ${scope.reviewerId}
        AND anchor."editionKey" = ${scope.editionKey} AND anchor.origin = ${scope.origin}
        AND anchor.environment = ${scope.environment} AND anchor."routeTemplate" = ${scope.routeTemplate}
        AND anchor."eventId" = ${boundary.eventId} AND anchor."recordedAt" = ${new Date(boundary.recordedAt)}
        AND (n."recordedAt", n."eventId") ${comparison} (anchor."recordedAt", anchor."eventId")
      ORDER BY n."recordedAt" ${order}, n."eventId" ${order}
      LIMIT ${recentReviewNoteLimit + 1}`;
    // A foreign, missing or exhausted boundary has the same response.
    if (!rows.length) return null;
    const items = rows.slice(0, recentReviewNoteLimit).map(row => ({ ...row, recordedAt: row.recordedAt.toISOString() }));
    if (!older) items.reverse();
    return { boundary, direction, page: { items, partial: rows.length > recentReviewNoteLimit } };
  });
}

// Filter before LIMIT. A former removal must never hide a later assignment.
// The boundary identifies an immutable original, even if it has since been filed.
export async function unfiledLibraryReviewNotes(request: UnfiledNotesRequest, entry: ReviewHistoryEntry) {
  const input = unfiledNotesRequest.parse(request);
  const { from } = input;
  const older = from?.direction !== "newer";
  const order = older ? Prisma.sql`DESC` : Prisma.sql`ASC`;
  const lookup = ownerMode() === "lookup";
  if (lookup && !ownerFilingEnabled()) throw new BuildForbidden();
  const result = await withLibraryReviewIndex(entry, async (tx, scope) => {
    const [lock] = await tx.$queryRaw<{ held: boolean }[]>`SELECT pg_try_advisory_xact_lock_shared(741903211) AS held`;
    if (!lock?.held) return "conflict" as const;
    const rows = await tx.$queryRaw<{
      eventId: string; recordedAt: Date; kind: string; placementKey: string | null; filingRevision: number;
    }[]>`
      SELECT n."eventId", n."recordedAt", n.kind, n."placementKey", COALESCE(h.revision,0) AS "filingRevision"
      FROM public."BuildReviewNote" n
      LEFT JOIN LATERAL (
        SELECT revision, "featureId", "authorId", "editionKey"
        FROM public."BuildReviewNoteAssociation" a
        WHERE a."projectId"=n."projectId" AND a."eventId"=n."eventId"
        ORDER BY revision DESC LIMIT 1
      ) h ON true
      WHERE n."projectId"=${scope.projectId} AND n."reviewerId"=${scope.reviewerId}
        AND n."editionKey"=${scope.editionKey} AND n.origin=${scope.origin}
        AND n.environment=${scope.environment} AND n."routeTemplate"=${scope.routeTemplate}
        AND (h.revision IS NULL OR (h."authorId"=n."reviewerId" AND h."editionKey"=n."editionKey" AND h."featureId" IS NULL))
        ${from ? Prisma.sql`AND (n."recordedAt",n."eventId" COLLATE "C") ${older ? Prisma.sql`<` : Prisma.sql`>`} (
          SELECT b."recordedAt",b."eventId" FROM public."BuildReviewNote" b
          WHERE b."projectId"=${scope.projectId} AND b."reviewerId"=${scope.reviewerId}
            AND b."editionKey"=${scope.editionKey} AND b.origin=${scope.origin}
            AND b.environment=${scope.environment} AND b."routeTemplate"=${scope.routeTemplate}
            AND b."eventId"=${from.boundary.eventId} AND b."recordedAt"=${new Date(from.boundary.recordedAt)}
        )` : Prisma.empty}
      ORDER BY n."recordedAt" ${order}, n."eventId" COLLATE "C" ${order}
      LIMIT ${recentReviewNoteLimit + 1}`;
    if (from && !rows.length) return null;
    const items = rows.slice(0,recentReviewNoteLimit).map(row => ({...row, recordedAt:row.recordedAt.toISOString()}));
    if (!older) items.reverse();
    return {...input, items, partial:rows.length > recentReviewNoteLimit};
  });
  if (lookup && !ownerFilingEnabled()) throw new BuildForbidden();
  return result;
}

/** Historical capture only. A missing event and an event outside this scope look identical. */
export function readLibraryReviewNote(eventId: string, entry?: ReviewHistoryEntry) {
  return readAsAuthor(entry, (tx, scope) => savedNote(tx, scope, eventId, "detail"), "RepeatableRead", !!entry && ownerMode() === "lookup");
}

export type SavedNote = LibraryReviewNote & Pick<Scope, "origin" | "environment"> & {
  recordedAt: string; edition: Scope["editionKey"];
  release: { revision: string; buildId: string };
};

/** Internal server composition. Finish related reads before the final locked owner checks. */
export function withLibraryReviewNote<T>(eventId: string, project: (
  tx: Pick<Tx, "$queryRaw">, projectId: string, note: SavedNote, authority: readonly string[],
) => Promise<T>, entry?: ReviewHistoryEntry, purpose?: "routing") {
  const lookup = !!entry && purpose === "routing" && ownerMode() === "lookup";
  const authorized = () => {
    if (lookup && process.env.DEARBUILD_OWNER_ROUTING_READ_ENABLED !== "1") throw new BuildForbidden();
  };
  authorized();
  return readAsAuthor(entry, async (tx, scope, authority) => {
    const note = await savedNote(tx, scope, eventId);
    return note && project(tx, scope.projectId, note, authority);
  }, "RepeatableRead",lookup).then(value=>{ authorized(); return value; });
}

// Shared filing, comparison, routing and guidance inputs keep their original keys.
async function savedNote(tx: Tx, scope: Scope, eventId: string, projection: "shared" | "detail" = "shared"): Promise<ReviewNoteDetail> {
  if (!isLibraryReviewEventId(eventId)) throw new BuildForbidden();
  const row = await tx.buildReviewNote.findUnique({
    where: { projectId_eventId: { projectId: scope.projectId, eventId }, ...scope },
    select: {
      selectionSource: projection === "detail",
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
  const selectionSource = projection === "detail" ? row.selectionSource : null;
  if (selectionSource !== null && selectionSource !== "reviewer-reported") throw new BuildForbidden();
  return {
    ...(selectionSource && { selectionSource }),
    ...note, recordedAt: row.recordedAt.toISOString(), edition: scope.editionKey,
    origin: scope.origin, environment: scope.environment,
    release: { revision: row.releaseRevision, buildId: row.buildId },
  };
}

function rejectAssociationSelectors(request: Request) {
  const selector = /^x(?:dearbuild|build|estio)?(?:review)?(?:realm|target|feature|association|change|scope|evidence|inventory|page|edge)(?:id|key|revision|digest)?$/;
  for (const name of request.headers.keys()) {
    if (selector.test(name.replace(/[-_.]/g, ""))) throw new BuildForbidden();
  }
}

/** Internal index projection. Require the original memory POST, even for an empty list. */
export function withLibraryReviewIndex<T>(entry: ReviewHistoryEntry, read: (
  tx: Pick<Tx, "$queryRaw">, scope: Readonly<Scope>, versions: readonly string[],
) => Promise<T>) {
  if (!entry?.actor) throw new BuildForbidden();
  rejectAssociationSelectors(entry.request);
  return readAsAuthor({ ...entry }, read, "ReadCommitted", ownerMode() === "lookup");
}

// Private association operations need the same history gate *before* the body,
// including a baseline for a delete/reinsert under the same membership key.
export async function pinLibraryOwner(request: Request, reader: typeof db, path: OwnerPostPath = associationPath) {
  const original = JSON.stringify([...request.headers]);
  const initial = await activeOwnerSession();
  const lookup = ownerMode() === "lookup";
  if (lookup) assertCommentPath(path);
  const actor = lookup ? await withOwnerLookup(request,"POST",async issued=>issued) : await ownerRequestActor(request);
  const entry = { request, actor, sessionId: initial.sessionId };
  const projectId = projectIdOf(adminProject(actor, lookup ? "read" : "write"));
  const scope = { ...library, projectId, reviewerId: actor.internalUserId };
  if (initial.userId !== actor.clerkUserId || request.bodyUsed || requestParams(request).size ||
      !associationRequestBound(request, path)) throw new BuildForbidden();

  rejectAssociationSelectors(request);

  async function session() {
    if (lookup) assertCommentPath(path);
    if (routingOwners.has(request) && !ownerRoutingEnabled()) throw new BuildForbidden();
    await ownerSession(entry,lookup);
    if (!associationRequestBound(request, path) || JSON.stringify([...request.headers]) !== original) throw new BuildForbidden();
  }
  await session();
  const versions = await ownerVersions(reader, scope, false);
  await checkOperator(reader, actor, "before");
  await session();

  async function authorize(tx: Tx, lock: boolean) {
    // Sharing cannot update a single identity column. Take the four final
    // row locks together, then repeat both reads as the restricted caller.
    const sharing = lock && path === sharePath;
    if (sharing) {
      const rows = await tx.$queryRaw<unknown[]>`
        SELECT * FROM guidance_evidence.share_lock_owner(${actor.internalUserId},${actor.clerkUserId})`;
      if (rows.length !== 1) throw new BuildForbidden();
    }
    await checkOperator(tx, actor, lock && !sharing ? "lock" : "before");
    const now = await ownerVersions(tx, scope, lock && !sharing);
    if (versions.some((v, i) => v !== now[i])) throw new BuildForbidden();
    await session();
  }

  // Keep the original account scope private to these checks and reads.
  async function readNote(tx: Tx, eventId: string | null) {
    await authorize(tx, false);
    return eventId ? savedNote(tx, scope, eventId) : null;
  }

  const authority = JSON.stringify([actor.clerkUserId, entry.sessionId, versions]);
  async function run<T>(eventId: string | null, write: boolean, operation: (
    tx: Tx, note: SavedNote, authorId: string, projectId: string, authority: string, actor: BuildAdmin,
  ) => Promise<T>, checkAdmission?: (tx?: Tx) => Promise<void>) {
    await session();
    if (lookup) await refreshReadAdmin(actor);
    else await ownerRequestActor(request, actor);
    const result = await reader.$transaction(async tx => {
      if (write) {
        await lockBuildLedger(tx);
        // Every node, edge, control and association mutation takes KEY SHARE
        // via build_guard_write. Wait here, then read a new statement snapshot.
        // Locking only existing edges would admit a competing insert.
        const projects = path === sharePath
          ? await tx.$queryRaw<unknown[]>`SELECT * FROM guidance_evidence.share_lock_project()`
          : await tx.$queryRaw<unknown[]>`SELECT 1 FROM public."BuildProject" WHERE id = ${projectId} FOR UPDATE`;
        if (projects.length !== 1) throw new BuildForbidden();
      }
      if (checkAdmission) await checkAdmission(tx);
      const note = await readNote(tx, eventId);
      const apply = async () => note ? operation(tx, note, actor.internalUserId, projectId, authority, actor) : null;
      const value = lookup && path===sharePath && write
        ? await inOwnerSubmission(tx,actor,apply) : await apply();
      // Conflicts are values. They pass exactly the same final checks as receipts.
      await authorize(tx, true);
      if (checkAdmission) {
        await checkAdmission(tx);
        await session();
      }
      return value;
    }, { isolationLevel: write ? "ReadCommitted" : "RepeatableRead", timeout: 30000 });
    if (checkAdmission) {
      await checkAdmission();
      await authorize(reader, false);
    } else await session();
    return result;
  }
  return { session, authorize, projectId, actor, authority, readNote, run, entry };
}

// Only the checked HTTP entry may reuse the pin after consuming the body.
// The stored runner checks the same account, session and role versions again.
export type PinnedLibraryOwner = Awaited<ReturnType<typeof pinLibraryOwner>>;
const routingOwners = new WeakMap<Request,PinnedLibraryOwner>();
export async function withRoutingOwnerRequest<T>(request: Request, read: (owner: PinnedLibraryOwner) => Promise<T>) {
  if (!ownerRoutingEnabled()) throw new BuildForbidden();
  const owner = await pinLibraryOwner(request, db);
  adminProject(owner.actor, ownerMode()==="lookup" ? "read" : "write");
  if (routingOwners.has(request)) throw new BuildForbidden();
  routingOwners.set(request, owner);
  try { return await read(owner); }
  finally { routingOwners.delete(request); }
}

// A deferred reference carries its own signed consent. No synthetic HTTP
// request or reusable browser credential is allowed in the worker.
export async function deferredOwner(tx:Tx, reviewerId:string, eventId:string) {
  if (!ownerRoutingEnabled()) throw new BuildForbidden();
  const scope={...library,projectId:"estio-pilot",reviewerId};
  const users=await tx.$queryRaw<unknown[]>`SELECT 1 FROM public."User" WHERE id=${reviewerId}
    AND "authRealm"='estio' AND "platformRole"='PLATFORM_ADMIN' FOR SHARE`;
  if(users.length!==1) throw new BuildForbidden();
  const versions=await ownerVersions(tx,scope,true);
  const note=await savedNote(tx,scope,eventId);
  if(!note || note.eventId!==eventId) throw new BuildForbidden();
  return {versions,note};
}

// Only the owner-chat handler can consume an offered review plan. It supplies
// its authenticated actor. No Library role may grant task access on its own.
export async function lockedPlanningNote(tx: Tx, request: Request, actor: BuildAdmin, eventId: string, authority: string) {
  if (ownerMode() !== "lookup" || !ownerRoutingEnabled()) throw new BuildForbidden();
  const projectId = projectIdOf(adminProject(actor,"read"));
  const scope = { ...library, projectId, reviewerId: actor.internalUserId };
  const entry = { request, actor, sessionId: (await activeOwnerSession()).sessionId };
  rejectAssociationSelectors(request);
  await ownerSession(entry, true);
  await lockBuildLedger(tx);
  const projects = await tx.$queryRaw<unknown[]>`SELECT 1 FROM "BuildProject" WHERE id=${projectId} FOR UPDATE`;
  if (projects.length !== 1) throw new BuildForbidden();
  const versions = await ownerVersions(tx, scope, true);
  if (JSON.stringify([actor.clerkUserId,entry.sessionId,versions]) !== authority) throw new BuildForbidden();
  return savedNote(tx,scope,eventId);
}

// Filing in the pilot grants no authority to alter routing attempts or receipts.
export async function pinRoutingOwner(request: Request, operation?: "stage" | "receipt") {
  const pinned = routingOwners.get(request);
  if (pinned && operation && ownerRoutingEnabled()) return pinned.run;
  if (ownerMode() !== "normal") throw new BuildForbidden();
  const owner = await pinLibraryOwner(request, db);
  adminProject(owner.actor, "write");
  return owner.run;
}

export async function pinLibraryAssociationOwner(request: Request) {
  return (await pinLibraryOwner(request, db)).run;
}
