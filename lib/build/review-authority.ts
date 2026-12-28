import "server-only";
import { createHmac, randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { auth } from "@clerk/nextjs/server";
import { Prisma, type ContactAccessScope, type UserRole } from "@prisma/client";
import { cookies, headers } from "next/headers";
import { z } from "zod";
import { ACTIVE_LOCATION_COOKIE } from "../auth/active-location";
import { reportHeader, reportedReviewMode, reviewEnabled, reviewInput, sameReviewHeaders } from "../auth/dearbuild-review-http";
import { getHostBrandConfig, resolveHostBrand } from "../auth/host-brand";
import { resolveTenantContext } from "../auth/tenant-context";
import { reviewDatabase } from "./review-database";
import { getStudioAccess } from "../studio/access";
import { requestParams } from "./http";
import { reviewPageActor, reviewProject, reviewRequestActor } from "./owner-review-access";
import { readOwnerRequest, readOwnerRequestBytes } from "./owner-request";
import { adminProject, BuildForbidden, ownerMode, projectIdOf, type BuildAdmin } from "./project-access";
import {
  captureCorrelation, currentPublication, documentCommitment, documentGrantProof, launchProof, openingDigest, openingPublication,
  samePublication, type ReadInitialDocument, type ReadServingPublication,
} from "./review-document-evidence";
import { getReviewHostHint, type LibraryReviewPage } from "./review-host-gate";
import {
  bindReportedNote, bindReservedNote, launchAdmission, launchBody, launchMac, launchRequest, originalReport,
  reservedHost, reservedNoteHeaders,
  type LaunchDependencies, type ReadLaunchAdmission, type ReportedNoteEvidence, type ReservedNoteEvidence,
} from "./review-launch-evidence";
import { collectLaunch, consumeLaunch, reserveLaunch } from "./review-launch-storage";
import type { Publication } from "./release-publication";
import { bindLibraryCapture, type VerifyLibraryCapture } from "./review-note-capture";
import { reportedReviewNoteColumns, reviewNoteColumns, reviewNoteReceiptWhere } from "./review-note-storage";
import { checkOperator } from "./store";

const pilot = Object.freeze({
  environment: "production", edition: "estio", origin: "https://estio.co", routeTemplate: "/studio/library",
} as const);
const targetBody = z.object({ routeTemplate: z.literal(pilot.routeTemplate) }).strict();
const noteOverride = /^x?(?:dearbuild|build|estio)?(?:review)?(?:user|reviewer|release|revision|buildid|publication|fingerprint|sourcefingerprint|slot)(?:id)?$/;
const overrideHeader = /^x(?:dearbuild|build|estio)?(?:review)?(?:project|environment|edition|realm|origin|location|actor|session|target|route)(?:id|key|slug|context|template)?$/;
type Binding = {
  request: Request;
  actor: BuildAdmin;
  sessionId: string;
  locationId: string;
  access: "member" | "platform";
  role: UserRole;
  scope: ContactAccessScope;
  target: typeof pilot;
};

// Only the original empty object carries authority. Even reflection cannot recover
// the operator, session, request, Location or database versions from it.
declare const review: unique symbol;
export type ReviewAuthority = { readonly [review]: true };
type AuthorityRows = { versions: string[]; identity: string[] };
type Verified = Binding & AuthorityRows;
type TicketBinding = Omit<Verified, "request">;
const issued = new WeakMap<ReviewAuthority, Verified>();

function requireReview(value: unknown): asserts value {
  if (!value) throw new BuildForbidden();
}

async function requestState(request: Request) {
  const url = new URL(request.url);
  const h = request.headers, ambient = await headers();
  const host = h.get("host"), site = h.get("sec-fetch-site");
  const proxyHost = h.get("x-forwarded-host"), proto = h.get("x-forwarded-proto");
  const locationId = h.get("x-studio-tenant");
  requireReview(process.env.DEARBUILD_REVIEW_ENVIRONMENT === pilot.environment &&
    request.method === "POST" && !request.signal.aborted && !requestParams(request).size &&
    host === "estio.co" && resolveHostBrand(host, getHostBrandConfig()) === pilot.edition &&
    h.get("origin") === pilot.origin && (site === null || site === "same-origin") &&
    !h.has("forwarded") && !h.has("authorization") &&
    (proxyHost === null || proxyHost === host) && (proto === null || proto === "https") &&
    (!h.has("x-forwarded-port") || h.get("x-forwarded-port") === "443"));
  // Caddy preserves the public Host. A Next loopback URL is not origin evidence.
  const loopback = ["http:", "https:"].includes(url.protocol) && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) &&
    ["3001", "3002"].includes(url.port) && proxyHost === host && proto === "https";
  requireReview((url.origin === pilot.origin || loopback) && request.url === url.origin + "/api/build/review");
  for (const key of ["host", "origin", "sec-fetch-site", "x-forwarded-host", "x-forwarded-proto",
    "x-forwarded-port", "forwarded", "authorization", "x-studio-tenant"]) {
    requireReview(ambient.get(key) === h.get(key));
  }
  for (const key of h.keys()) {
    requireReview(!overrideHeader.test(key.replace(/[-_.]/g, "")));
  }
  const selected = (await cookies()).getAll(ACTIVE_LOCATION_COOKIE);
  requireReview(locationId && locationId.length <= 255 && selected.length === 1 && selected[0].value === locationId);
  const { isAuthenticated, tokenType, userId, sessionId, actor } = await auth();
  requireReview(isAuthenticated && tokenType === "session_token" && userId?.trim() && sessionId?.trim() && !actor);
  return { userId, sessionId, locationId };
}

async function sameSession(binding: Binding) {
  const state = await requestState(binding.request);
  requireReview(state.userId === binding.actor.clerkUserId && state.sessionId === binding.sessionId &&
    state.locationId === binding.locationId);
}

async function studioContext(actor: BuildAdmin, locationId: string) {
  // Never pass a candidate Location to the resolver. Selection and access are
  // separate checks. Studio also checks its readiness and profile tombstone.
  const tenant = await resolveTenantContext();
  const active = tenant?.resolution;
  requireReview(tenant?.app === pilot.edition && tenant.locationId === locationId &&
    active?.status === "authorized" && active.location?.id === locationId && active.location.authRealm === pilot.edition &&
    active.user?.id === actor.internalUserId && active.user.platformRole === "PLATFORM_ADMIN" &&
    active.user.clerkId === actor.clerkUserId && active.clerkUserId === actor.clerkUserId);
  const studio = await getStudioAccess(locationId);
  requireReview(studio?.app === pilot.edition && studio.locationId === locationId &&
    studio.userId === actor.clerkUserId && studio.role === active.role);
  return { access: active.location.access, role: studio.role, scope: active.location.contactAccessScope };
}

// xmin is only a short-lived, in-request change detector. Compare all original
// rows, including a member's actual Studio access path (no fallback on removal).
async function authorityRows(tx: Prisma.TransactionClient, binding: Omit<Binding, "request" | "sessionId">,
  phase: "host" | "before" | "lock", accessMode: "read" | "write" = "write") {
  const projectId = projectIdOf(reviewProject(binding.actor, phase === "host" ? "read" : accessMode));
  return libraryRows(tx, projectId, binding, phase);
}

// Share the Studio and membership checks only. An ordinary owner observation
// cannot create a Review authority, use the listener login or issue a ticket.
export async function ownerLibraryRows(tx: Prisma.TransactionClient, actor: BuildAdmin, locationId: string, lock: boolean) {
  requireReview(ownerMode() === "lookup");
  const projectId = projectIdOf(adminProject(actor, "read"));
  const studio = await studioContext(actor, locationId);
  const phase = lock ? "lock" : "before";
  await checkOperator(tx, actor, phase);
  const rows = await libraryRows(tx, projectId, { actor, locationId, target: pilot, ...studio }, phase);
  if (lock) await tx.$queryRaw`SELECT studio.platform_require_active_profile(
    ${pilot.edition}, ${actor.clerkUserId})::text`;
  return rows;
}

async function libraryRows(tx: Prisma.TransactionClient, projectId: string,
  binding: Omit<Binding, "request" | "sessionId">, phase: "host" | "before" | "lock") {
  const { actor, target, locationId, access, role } = binding;
  const lock = phase === "lock";
  const member = access === "member";
  requireReview(member || (access === "platform" && role === "ADMIN"));
  // Protect a platform-only selection against a concurrent team insertion.
  // Both team foreign keys take KEY SHARE on the Location. Check absence in
  // a fresh snapshot after waiting for any earlier insert to commit.
  if (!member && lock) {
    await tx.$queryRaw`SELECT 1 FROM public."Location" WHERE id = ${locationId} FOR UPDATE`;
  }
  const rows = await tx.$queryRaw<AuthorityRows[]>`
    SELECT ARRAY[u.xmin::text, m.xmin::text, o.xmin::text, e.xmin::text, l.xmin::text
      ${member ? Prisma.sql`, r.xmin::text, link.xmin::text` : Prisma.empty}] AS versions,
      ARRAY[m.role::text, m."reviewVersion"::text, extract(epoch FROM l."createdAt")::text
        ${phase === "host" ? Prisma.empty : Prisma.sql`
          , extract(epoch FROM pg_postmaster_start_time())::text, current_database()::text,
          'public."BuildReviewTicket"'::regclass::oid::text`}
        ${member ? Prisma.sql`, r.id, extract(epoch FROM r."createdAt")::text` : Prisma.empty}] AS identity
    FROM public."User" u
    JOIN public."BuildProjectMember" m ON m."userId" = u.id AND m."projectId" = ${projectId}
    JOIN public."BuildOrigin" o ON o."projectId" = m."projectId" AND o.origin = ${target.origin}
    JOIN public."BuildEdition" e ON e."projectId" = o."projectId" AND e.key = o."editionKey"
    JOIN public."Location" l ON l.id = ${locationId} AND l."authRealm" = 'estio'
    ${member ? Prisma.sql`
      JOIN public."UserLocationRole" r ON r."userId" = u.id AND r."locationId" = l.id AND r.role::text = ${role}
      JOIN public."_LocationToUser" link ON link."A" = l.id AND link."B" = u.id` : Prisma.empty}
    WHERE u.id = ${actor.internalUserId} AND u."clerkId" = ${actor.clerkUserId}
      AND u."authRealm" = 'estio' AND u."platformRole" = 'PLATFORM_ADMIN'
      ${member ? Prisma.sql`AND r."contactAccessScope"::text = ${binding.scope}` : Prisma.sql`
        AND NOT EXISTS (SELECT FROM public."UserLocationRole" WHERE "userId" = u.id AND "locationId" = l.id)
        AND NOT EXISTS (SELECT FROM public."_LocationToUser" WHERE "A" = l.id AND "B" = u.id)`}
      AND m.role IN ('OWNER', 'REVIEWER') AND m."revokedAt" IS NULL
      ${ownerMode() === "lookup" ? Prisma.sql`AND m.role = 'OWNER'` : Prisma.empty}
      AND e.key = ${target.edition} AND o.environment = ${target.environment}
      AND NOT EXISTS (SELECT FROM studio.platform_profile_deletions
        WHERE app = ${target.edition} AND clerk_user_id = ${actor.clerkUserId})
    ${lock ? Prisma.sql`FOR SHARE` : Prisma.empty}`;
  requireReview(rows.length === 1);
  return rows[0];
}

function sameRows(binding: AuthorityRows, { versions, identity }: AuthorityRows) {
  requireReview(versions.length === binding.versions.length && versions.every((v, i) => v === binding.versions[i]));
  requireReview(identity.length === binding.identity.length && identity.every((v, i) => v === binding.identity[i]));
}

// A host hint can only observe eligibility. Never create an issued context,
// lock grant rows or rely on React's request cache for the final database read.
export async function checkReviewHostAccess(userId: string, locationId: string, renderedRole?: UserRole) {
  const actor = await reviewPageActor();
  requireReview(actor && actor.clerkUserId === userId);
  const studio = await studioContext(actor, locationId);
  requireReview(renderedRole === undefined || studio.role === renderedRole);
  const scope = { actor, locationId, target: pilot, ...studio };
  if (reportedReviewMode() === "reported") {
    const [row] = await reviewDatabase().$queryRaw<{ ready: boolean }[]>`SELECT review_access.ready() AS ready`;
    requireReview(row?.ready === true);
  }
  const initial = await authorityRows(reviewDatabase(), scope, "host");
  await checkOperator(reviewDatabase(), actor, "before");
  sameRows(initial, await authorityRows(reviewDatabase(), scope, "host"));
}

async function verifyRows(tx: Prisma.TransactionClient, binding: TicketBinding, lock: boolean,
  accessMode: "read" | "write") {
  // Reported sessions use a restricted login. Lock first, then repeat
  // both full reads in fresh snapshots on this same transaction. Missing
  // operator installation or authorization must never fall back to SQL locks.
  const restricted = lock && reportedReviewMode() === "reported";
  if (restricted) {
    const [row] = await tx.$queryRaw<{ locked: boolean }[]>`
      SELECT review_access.lock_authority(${binding.actor.internalUserId}, ${binding.actor.clerkUserId},
        ${binding.locationId}, ${binding.access === "member"}) AS locked`;
    requireReview(row?.locked === true);
  }
  const phase = lock && !restricted ? "lock" : "before";
  await checkOperator(tx, binding.actor, phase);
  sameRows(binding, await authorityRows(tx, binding, phase, accessMode));
  // A missing tombstone cannot be row-locked. Share the profile deletion
  // writer's advisory lock and check again after any wait.
  if (lock) await tx.$queryRaw`SELECT studio.platform_require_active_profile(
    ${binding.target.edition}, ${binding.actor.clerkUserId})::text`;
}

async function verify(tx: Prisma.TransactionClient, binding: Verified, lock: boolean) {
  await verifyRows(tx, binding, lock, "write");
  await sameSession(binding);
}

async function requestBinding(request: Request): Promise<Verified> {
  const { userId, sessionId, locationId } = await requestState(request);
  const actor = await reviewRequestActor(request);
  requireReview(actor.clerkUserId === userId);
  const studio = await studioContext(actor, locationId);
  const binding = { request, actor, sessionId, locationId, target: pilot, ...studio };
  return { ...binding, ...await authorityRows(reviewDatabase(), binding, "before") };
}

export async function getReviewAuthority(request: Request): Promise<ReviewAuthority> {
  try {
    const verified = await requestBinding(request);
    // Keep streamed input outside the transaction. A wait cannot replace the
    // original membership with another row under the same key.
    await readOwnerRequest(request, targetBody);
    await verify(reviewDatabase(), verified, false);
    const context = Object.freeze({}) as ReviewAuthority;
    issued.set(context, verified);
    return context;
  } catch {
    throw new BuildForbidden();
  }
}

/** Internal database effects only. A failed final check rolls everything back.
 * No return payload, external effects or use of the callback as an access gate. */
export async function withReviewAuthority(request: Request, context: ReviewAuthority,
  operation: (tx: Prisma.TransactionClient) => Promise<void>): Promise<void> {
  await transact(request, context, async tx => { await operation(tx); });
}

type Window = { start: number; end: number };

async function requireLive(tx: Prisma.TransactionClient, window: Window) {
  const [{ now }] = await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`;
  requireReview(window.start <= now.getTime() && now.getTime() < window.end);
}

async function transact(request: Request, context: ReviewAuthority,
  operation: (tx: Prisma.TransactionClient, binding: Verified) => Promise<Window | void>) {
  const binding = issued.get(context);
  requireReview(binding && binding.request === request);
  issued.delete(context);
  try {
    await guarded(binding, operation);
  } catch {
    throw new BuildForbidden();
  }
}

// Private so a caller cannot reuse a binding or observe a database failure.
// Both public entry paths sanitize errors before they leave this module.
async function guarded(binding: Verified,
  operation: (tx: Prisma.TransactionClient, binding: Verified) => Promise<Window | void>,
  recheck?: (phase: "locked" | "delivery", tx?: Prisma.TransactionClient) => Promise<void>) {
  await sameSession(binding);
  const studio = await studioContext(binding.actor, binding.locationId);
  requireReview(studio.access === binding.access && studio.role === binding.role && studio.scope === binding.scope);
  const window = await reviewDatabase().$transaction(async tx => {
    await verify(tx, binding, false);
    const validity = await operation(tx, binding);
    await verify(tx, binding, true);
    if (recheck) {
      await recheck("locked", tx);
      await sameSession(binding);
    }
    if (validity) await requireLive(tx, validity);
    return validity;
  }, { isolationLevel: "ReadCommitted" });
  // Suppress delivery on delayed commit or interruption. A committed exchange
  // stays spent even if the caller never receives its session.
  if (window) {
    await recheck?.("delivery");
    await requireLive(reviewDatabase(), window);
    await sameSession(binding);
  }
}

const lifetime = { grant: 30_000, session: 600_000 } as const;
type Kind = keyof typeof lifetime;
type Action = "issue" | "exchange" | "check" | "end";
const secret = /^[0-9a-f]{64}$/;

// The random credential is the HMAC key. Neither it nor the message goes to
// PostgreSQL. In particular, never persist the in-request xmin observations.
function ticket(binding: TicketBinding, purpose: Kind | "document", tabProof: string, credential: string) {
  const { actor, target } = binding;
  const projectId = projectIdOf(reviewProject(actor, purpose === "document" ? "read" : "write"));
  const verifier = createHmac("sha256", Buffer.from(credential, "hex")).update(JSON.stringify([
    "dearbuild.review.v1", purpose, projectId, actor.internalUserId, actor.clerkUserId, binding.sessionId,
    binding.locationId, binding.access, binding.role, binding.scope, binding.identity,
    target.origin, target.environment, target.edition, target.routeTemplate, tabProof,
  ])).digest("hex");
  // A render issues a 30-second grant in its own HMAC domain. Neither
  // ordinary Exchange nor a session credential can redeem it.
  return { projectId, verifier, kind: purpose === "document" ? "grant" : purpose } as const;
}

function validity(kind: Kind, issuedAt: Date): Window {
  return { start: issuedAt.getTime(), end: issuedAt.getTime() + lifetime[kind] };
}

// No raw string in the result's enumerable properties, JSON or inspection.
// Only the future server transport may take the secret, once, after commit.
function delivery(value: string) {
  return Object.freeze({ take() {
    requireReview(value);
    const result = value;
    value = "";
    return result;
  } });
}

async function presentedTicket(tx: Prisma.TransactionClient, binding: Verified, kind: Kind,
  tabProof: string, presented: string | undefined, consume: boolean) {
  requireReview(typeof presented === "string" && secret.test(presented));
  requireReview(typeof tabProof === "string" && secret.test(tabProof));
  return readTicket(tx, ticket(binding, kind, tabProof, presented), consume);
}

type Ticket = ReturnType<typeof ticket>;

async function readTicket(tx: Prisma.TransactionClient, key: Ticket, consume: boolean) {
  const where = Prisma.sql`WHERE "projectId" = ${key.projectId} AND verifier = ${key.verifier} AND kind = ${key.kind}`;
  // Competing exchanges and ends serialize on the exact ticket. Deletion
  // and the independent session insert succeed or roll back together.
  const rows = await tx.$queryRaw<{ issuedAt: Date; openingDigest?: string | null }[]>(consume
    ? Prisma.sql`DELETE FROM public."BuildReviewTicket" ${where} RETURNING "issuedAt"`
    : Prisma.sql`SELECT "issuedAt", "openingDigest" FROM public."BuildReviewTicket" ${where} FOR SHARE`);
  requireReview(rows.length === 1);
  return { key, window: validity(key.kind, rows[0].issuedAt), digest: rows[0].openingDigest };
}

async function insertTicket(tx: Prisma.TransactionClient, key: Ticket, digest?: string) {
  if (key.kind === "grant") {
    // Bounded opportunistic cleanup, independent of the validity check.
    await tx.$executeRaw`DELETE FROM public."BuildReviewTicket" WHERE "projectId" = ${key.projectId}
      AND verifier IN (SELECT verifier FROM public."BuildReviewTicket" WHERE "projectId" = ${key.projectId}
        AND "issuedAt" <= clock_timestamp() - interval '10 minutes'
        ORDER BY "issuedAt" LIMIT 32 FOR UPDATE SKIP LOCKED)`;
  }
  const column = digest ? Prisma.sql`, "openingDigest"` : Prisma.empty;
  const value = digest ? Prisma.sql`, ${digest}` : Prisma.empty;
  const [{ issuedAt }] = await tx.$queryRaw<{ issuedAt: Date }[]>`
    INSERT INTO public."BuildReviewTicket" ("projectId", verifier, kind, "issuedAt"${column})
    VALUES (${key.projectId}, ${key.verifier}, ${key.kind}, date_trunc('milliseconds', clock_timestamp())${value})
    RETURNING "issuedAt"`;
  return validity(key.kind, issuedAt);
}

async function reviewRequest(request: Request, action: Action, tabProof: string, presented?: string) {
  const context = await getReviewAuthority(request);
  let next: string | undefined;
  await transact(request, context, async (tx, binding) => {
    let previous: Window | undefined;
    if (action !== "issue") {
      const kind = action === "exchange" ? "grant" : "session";
      previous = (await presentedTicket(tx, binding, kind, tabProof, presented, action !== "check")).window;
      if (action !== "exchange") return previous;
    } else {
      requireReview(typeof tabProof === "string" && secret.test(tabProof));
    }

    const kind = action === "issue" ? "grant" : "session";
    next = randomBytes(32).toString("hex");
    const key = ticket(binding, kind, tabProof, next);
    const current = await insertTicket(tx, key);
    return previous ? { start: Math.max(previous.start, current.start), end: Math.min(previous.end, current.end) } : current;
  });
  return next && delivery(next);
}

export async function issueReviewGrant(request: Request, tabProof: string) {
  const result = await reviewRequest(request, "issue", tabProof);
  requireReview(result);
  return result;
}

export async function exchangeReviewGrant(request: Request, tabProof: string, grant: string) {
  const result = await reviewRequest(request, "exchange", tabProof, grant);
  requireReview(result);
  return result;
}

export async function checkReviewSession(request: Request, tabProof: string, session: string) {
  await reviewRequest(request, "check", tabProof, session);
}

export async function endReviewSession(request: Request, tabProof: string, session: string) {
  await reviewRequest(request, "end", tabProof, session);
}

function documentScope(binding: TicketBinding) {
  return Object.freeze({ projectId: projectIdOf(reviewProject(binding.actor, "read")),
    reviewerId: binding.actor.internalUserId, locationId: binding.locationId, ...binding.target });
}

function documentKey(binding: TicketBinding, reference: string, publication: Publication, generation?: string,
  reported = false) {
  const { revision, buildId, fingerprint, slot, at } = publication;
  const fields = ["saved-sources", revision, buildId, fingerprint, slot, at];
  if (generation !== undefined) fields.push(reported ? "library-reported-v1" : "library-v1", generation);
  return ticket(binding, "document", JSON.stringify(fields), reference);
}

/** Only the trusted initial server render may request this one-time reference.
 * A host hint alone is insufficient. No POST or later check can mint one. */
export async function openLibraryReviewDocument(page: LibraryReviewPage, read: ReadInitialDocument) {
  try {
    requireReview(page.path === pilot.routeTemplate && typeof read === "function");
    const hint = await getReviewHostHint(page);
    requireReview(hint);
    const actor = await reviewPageActor();
    requireReview(actor && actor.clerkUserId === hint.account);
    const studio = await studioContext(actor, hint.location);
    requireReview(studio.role === page.access.role);
    const base = { actor, target: pilot, locationId: hint.location, sessionId: hint.session, ...studio };
    const binding = { ...base, ...await authorityRows(reviewDatabase(), base, "before", "read") };
    const scope = documentScope(binding);
    const opening = await openingPublication(read, scope);
    const reference = randomBytes(32).toString("hex");
    const key = documentKey(binding, reference, opening);
    const window = await reviewDatabase().$transaction(async tx => {
      const validity = await insertTicket(tx, key);
      await verifyRows(tx, binding, true, "read");
      requireReview(samePublication(opening, await openingPublication(read, scope)));
      await requireLive(tx, validity);
      return validity;
    }, { isolationLevel: "ReadCommitted" });
    requireReview(samePublication(opening, await openingPublication(read, scope)));
    requireReview(isDeepStrictEqual(hint, await getReviewHostHint(page)));
    await verifyRows(reviewDatabase(), binding, false, "read");
    await requireLive(reviewDatabase(), window);
    requireReview(reviewEnabled());
    return delivery(reference);
  } catch {
    return null;
  }
}

// A reservation uses the same durable identity as a document ticket. Include
// the public commitment and exact admission in a separate keyed domain.
function launchKey(binding: TicketBinding, commitment: string, key: LaunchDependencies["key"], reported: boolean,
  admission: Awaited<ReturnType<typeof launchAdmission>>) {
  const credential = launchMac(key, "scope", commitment);
  const { projectId, verifier } = documentKey(binding, credential, admission.opening, admission.generation, reported);
  return { projectId, commitment, binding: verifier };
}

function intersect(a: Window, b: Window) {
  return { start: Math.max(a.start, b.start), end: Math.min(a.end, b.end) };
}

type Launch = LaunchDependencies & { readonly mode?: "reserved" | "reported" };

// Omission preserves the original service contract. Never interpret an
// unknown version as a different launch mode.
function reportedLaunch(deps: Launch) {
  requireReview(!("mode" in deps) || deps.mode === "reserved" || deps.mode === "reported");
  return deps.mode === "reported";
}

async function launchAction(request: Request, action: "begin" | "cancel" | "collect", deps: Launch) {
  try {
    const reported = reportedLaunch(deps);
    rejectCaptureClaims(request);
    await launchRequest(request, action);
    const binding = await requestBinding(request);
    const admission = await launchAdmission(documentScope(binding), action, deps.read);
    const { commitment, renderId } = await launchBody(request, action);
    await verify(reviewDatabase(), binding, false);
    const key = launchKey(binding, commitment, deps.key, reported, admission);
    let reference: string | undefined;
    await guarded(binding, async tx => {
      if (action !== "collect") return reserveLaunch(tx, key, action === "cancel");
      requireReview(renderId);
      const window = await collectLaunch(tx, key, renderId);
      reference = launchMac(deps.key, "reference", key.binding, renderId);
      const document = documentKey(binding, reference, admission.opening, admission.generation, reported);
      return intersect(window, (await readTicket(tx, document, false)).window);
    }, async (phase, tx) => {
      await admission.recheck(tx);
      await launchRequest(request, action);
      if (phase === "delivery") await verify(reviewDatabase(), binding, false);
    });
    requireReview(reviewEnabled() && !request.signal.aborted);
    if (reference) return delivery(reference);
  } catch {
    throw new BuildForbidden();
  }
}

export async function beginLibraryReviewLaunch(request: Request, deps: Launch) {
  await launchAction(request, "begin", deps);
}

export async function cancelLibraryReviewLaunch(request: Request, deps: Launch) {
  await launchAction(request, "cancel", deps);
}

export async function collectLibraryReviewLaunch(request: Request, deps: Launch) {
  const result = await launchAction(request, "collect", deps);
  requireReview(result);
  return result;
}

/** Reserved POST only. The initial renderer can disclose just the public ID. */
export async function renderLibraryReviewLaunch(page: LibraryReviewPage, deps: Launch) {
  try {
    const reported = reportedLaunch(deps);
    const host = await reservedHost(page);
    const actor = await reviewPageActor();
    requireReview(actor && actor.clerkUserId === host.account);
    const studio = await studioContext(actor, host.location);
    requireReview(studio.role === host.role);
    const base = { actor, target: pilot, locationId: host.location, sessionId: host.session, ...studio };
    const binding = { ...base, ...await authorityRows(reviewDatabase(), base, "before", "read") };
    const admission = await launchAdmission(documentScope(binding), "render", deps.read);
    requireReview(admission.commitment);
    const key = launchKey(binding, admission.commitment, deps.key, reported, admission);
    const { renderId, window } = await reviewDatabase().$transaction(async tx => {
      const consumed = await consumeLaunch(tx, key);
      const reference = launchMac(deps.key, "reference", key.binding, consumed.renderId);
      const document = documentKey(binding, reference, admission.opening, admission.generation, reported);
      const window = intersect(consumed.window, await insertTicket(tx, document));
      await verifyRows(tx, binding, true, "read");
      await admission.recheck(tx);
      requireReview(isDeepStrictEqual(host, await reservedHost(page)));
      await requireLive(tx, window);
      return { renderId: consumed.renderId, window };
    }, { isolationLevel: "ReadCommitted" });
    await admission.recheck();
    requireReview(isDeepStrictEqual(host, await reservedHost(page)));
    await verifyRows(reviewDatabase(), binding, false, "read");
    await requireLive(reviewDatabase(), window);
    requireReview(reviewEnabled());
    return renderId;
  } catch {
    return null;
  }
}

function rejectCaptureClaims(request: Request) {
  for (const name of request.headers.keys()) {
    requireReview(!noteOverride.test(name.replace(/[^a-z0-9]/g, "")));
  }
}

async function documentInput(request: Request, action: "exchange" | "note", reported = false) {
  rejectCaptureClaims(request);
  const input = reviewInput(request, reported);
  requireReview(reviewEnabled() && input?.action === action && sameReviewHeaders(request.headers, await headers(), reported) &&
    (await auth()).sessionStatus === "active" && !request.signal.aborted);
  return input;
}

// Plain reads only. A note transaction already holds its own session lock.
// Never acquire an independent lock behind a queued End from this callback.
async function checkOpening(binding: Verified, tab: string, session: string, publication: Publication, generation?: string,
  client: Prisma.TransactionClient = reviewDatabase()) {
  const key = ticket(binding, "session", tab, session);
  const digest = openingDigest(session, key.verifier, publication, generation);
  const rows = await client.$queryRaw<{ issuedAt: Date; now: Date }[]>`
    SELECT "issuedAt", clock_timestamp() AS now FROM public."BuildReviewTicket"
    WHERE "projectId" = ${key.projectId} AND verifier = ${key.verifier}
      AND kind = 'session' AND "openingDigest" = ${digest}`;
  requireReview(rows.length === 1);
  const window = validity("session", rows[0].issuedAt);
  const now = rows[0].now.getTime();
  requireReview(window.start <= now && now < window.end && reviewEnabled() && !binding.request.signal.aborted);
}

/** Match the adapter's reference to the original authenticated POST on every sample. */
export async function exchangeLibraryReviewDocument(request: Request, reference: string, read: ReadServingPublication) {
  return exchangeDocument(request, reference, { mode: "initial", read });
}

// The existing Exchange transaction, with a mandatory generation-bound key.
// A missing reader can never select ordinary document or session Exchange.
export async function exchangeReservedLibraryReviewDocument(request: Request, reference: string, read: ReadLaunchAdmission,
  mode: "reserved" | "reported" = "reserved") {
  requireReview(mode === "reserved" || mode === "reported");
  return exchangeDocument(request, reference, { mode, read });
}

async function initialAdmission(scope: ReturnType<typeof documentScope>, read: ReadServingPublication) {
  const opening = await currentPublication(read, scope);
  return { opening, generation: undefined, async recheck() {
    requireReview(samePublication(opening, await currentPublication(read, scope)));
  } };
}

async function exchangeDocument(request: Request, reference: string,
  evidence: { mode: "initial"; read: ReadServingPublication } | { mode: "reserved" | "reported"; read: ReadLaunchAdmission }) {
  try {
    requireReview(typeof reference === "string" && secret.test(reference) && typeof evidence.read === "function");
    const input = await documentInput(request, "exchange");
    requireReview(input.reference === reference);
    const { launch, proof, secret: grant } = input;
    const reported = evidence.mode === "reported";
    const tab = launchProof(launch, proof, reported);
    const issue = documentGrantProof(launch, documentCommitment(reference, proof), reported);
    const binding = await requestBinding(request);
    await readOwnerRequest(request, targetBody);
    await verify(reviewDatabase(), binding, false);
    const scope = documentScope(binding);
    const admission = evidence.mode !== "initial" ? await launchAdmission(scope, "exchange", evidence.read)
      : await initialAdmission(scope, evidence.read);
    const { opening, generation } = admission;
    const session = randomBytes(32).toString("hex");
    const recheck = async (phase: "tickets" | "locked" | "delivery", tx?: Prisma.TransactionClient) => {
      await admission.recheck(tx);
      const latest = await documentInput(request, "exchange");
      requireReview(latest.reference === reference && latest.launch === launch && latest.proof === proof && latest.secret === grant);
      if (phase === "delivery") {
        await verify(reviewDatabase(), binding, false);
        await checkOpening(binding, tab, session, opening, generation);
      }
    };
    await guarded(binding, async tx => {
      const owner = await presentedTicket(tx, binding, "grant", issue, grant, true);
      const document = await readTicket(tx, documentKey(binding, reference, opening, generation, reported), true);
      await recheck("tickets");
      const key = ticket(binding, "session", tab, session);
      const current = await insertTicket(tx, key, openingDigest(session, key.verifier, opening, generation));
      return { start: Math.max(owner.window.start, document.window.start, current.start),
        end: Math.min(owner.window.end, document.window.end, current.end) };
    }, recheck);
    requireReview(reviewEnabled() && !request.signal.aborted);
    return delivery(session);
  } catch {
    throw new BuildForbidden();
  }
}

/** One read-only sample for the future capture verifier. This establishes
 * the opening publication only. The caller must also verify the live view. */
export async function readLibraryReviewOpening(request: Request, sessionBinding: string,
  expected: Parameters<VerifyLibraryCapture>[0], read: ReadServingPublication): Promise<Publication | null> {
  try {
    const { launch, proof, secret: session } = await documentInput(request, "note");
    const tab = launchProof(launch, proof);
    requireReview(captureCorrelation(session, tab) === sessionBinding);
    const binding = await requestBinding(request);
    const scope = documentScope(binding);
    requireReview(isDeepStrictEqual(scope, expected));
    const opening = await currentPublication(read, scope);
    await checkOpening(binding, tab, session, opening);
    await verify(reviewDatabase(), binding, false);
    requireReview(samePublication(opening, await currentPublication(read, scope)));
    const latest = await documentInput(request, "note");
    requireReview(latest.launch === launch && latest.proof === proof && latest.secret === session);
    await verify(reviewDatabase(), binding, false);
    await checkOpening(binding, tab, session, opening);
    return Object.freeze(opening);
  } catch {
    return null;
  }
}

// Use the same launch-bound tab proof as Check and End.
// A failed or uncertain commit never causes a second insert.
export async function submitLibraryReviewNote(request: Request, tabProof: string, session: string,
  verifyCapture: VerifyLibraryCapture) {
  return submitNote(request, { mode: "original", tabProof, session, verifyCapture });
}

/** Disconnected library-v1 entry. Credentials come only from the selected
 * session on the original Note request. Never fall back to another reader. */
export async function submitReservedLibraryReviewNote(request: Request, evidence: ReservedNoteEvidence) {
  return submitNote(request, { mode: "reserved", evidence });
}

export async function submitReportedLibraryReviewNote(request: Request, evidence: ReportedNoteEvidence) {
  return submitNote(request, { mode: "reported", evidence });
}

type NoteSource = { mode: "original"; tabProof: string; session: string; verifyCapture: VerifyLibraryCapture }
  | { mode: "reserved"; evidence: ReservedNoteEvidence }
  | { mode: "reported"; evidence: ReportedNoteEvidence };

async function noteCredentials(request: Request, source: NoteSource) {
  if (source.mode === "original") {
    requireReview(typeof source.verifyCapture === "function" && !request.headers.has(reportHeader));
    return source;
  }
  if (source.mode === "reported") {
    const { readAdmission, readOriginal } = source.evidence;
    requireReview(typeof readAdmission === "function" && typeof readOriginal === "function" &&
      Reflect.ownKeys(source.evidence).length === 2 && !("readCapture" in source.evidence));
    await reservedNoteHeaders(request);
    const { launch, proof, secret: session } = await documentInput(request, "note", true);
    const report = originalReport(request, readOriginal);
    return { mode: "reported", tabProof: launchProof(launch, proof, true), session, report,
      evidence: { readAdmission, readOriginal } } as const;
  }
  const { readAdmission, readCapture } = source.evidence;
  requireReview(typeof readAdmission === "function" && typeof readCapture === "function" && !("readOriginal" in source.evidence));
  await reservedNoteHeaders(request);
  const { launch, proof, secret: session } = await documentInput(request, "note");
  return { mode: "reserved", tabProof: launchProof(launch, proof), session, evidence: { readAdmission, readCapture } } as const;
}

async function noteCapture(binding: Verified, bytes: Uint8Array, credentials: Awaited<ReturnType<typeof noteCredentials>>) {
  const scope = documentScope(binding);
  if (credentials.mode === "original") return bindLibraryCapture(credentials.verifyCapture, scope);
  const { request } = binding;
  const { tabProof, session } = credentials;
  const reported = credentials.mode === "reported";
  const capture = reported
    ? await bindReportedNote(request, scope, bytes, credentials.report, credentials.evidence)
    : await bindReservedNote(request, scope, bytes, captureCorrelation(session, tabProof), credentials.evidence);
  async function check(tx?: Prisma.TransactionClient) {
    await reservedNoteHeaders(request);
    const latest = await documentInput(request, "note", reported);
    requireReview(latest.secret === session && launchProof(latest.launch, latest.proof, reported) === tabProof);
    await verify(tx ?? reviewDatabase(), binding, false);
    await checkOpening(binding, tabProof, session, capture.release, capture.generation, tx);
  }
  await check();
  return { release: capture.release, async recheck(_phase: "ticket" | "locked" | "delivery", tx?: Prisma.TransactionClient) {
    await capture.recheck(tx);
    await check(tx);
  } };
}

async function submitNote(request: Request, source: NoteSource) {
  try {
    requireReview(reviewEnabled());
    rejectCaptureClaims(request);
    const credentials = await noteCredentials(request, source);
    const { tabProof, session } = credentials;
    const binding = await requestBinding(request);
    const bytes = await readOwnerRequestBytes(request);
    await verify(reviewDatabase(), binding, false);
    const { actor, target } = binding;
    const projectId = projectIdOf(reviewProject(actor, "write"));
    const reviewerId = actor.internalUserId;
    const { release, recheck } = await noteCapture(binding, bytes, credentials);

    const duplicate = new Error();
    async function attempt(mode: "insert" | "receipt") {
      let receipt: Readonly<{ eventId: string; recordedAt: string }> | undefined;
      await guarded(binding, async tx => {
        const { key, window, digest } = await presentedTicket(tx, binding, "session", tabProof, session, false);
        // Even a permissive legacy verifier cannot downgrade a reserved ticket.
        if (credentials.mode === "original") {
          requireReview(digest === null || digest === openingDigest(session, key.verifier, release));
        }
        await recheck("ticket", tx);
        // A ticket or capture wait may outlive access. Check again before
        // touching the note, then take final authority locks after all DML.
        await verify(tx, binding, false);
        await requireLive(tx, window);
        const columns = credentials.mode === "reported" ? reportedReviewNoteColumns : reviewNoteColumns;
        const data = columns(bytes, {
          projectId: key.projectId, reviewerId, editionKey: target.edition, origin: target.origin,
          environment: target.environment, sessionVerifier: key.verifier, release,
        });
        requireReview(data);
        const select = { recordedAt: true } as const;
        const { eventId } = data;
        let row: { recordedAt: Date };
        if (mode === "insert") {
          try {
            row = await tx.buildReviewNote.create({ data, select });
          } catch (error) {
            if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw duplicate;
            throw error;
          }
        } else {
          // Match every column, including nulls and both digests, in PostgreSQL.
          // No part of a mismatched winner needs to leave the database.
          row = await tx.buildReviewNote.findUniqueOrThrow({
            where: reviewNoteReceiptWhere(projectId, data), select,
          });
        }
        receipt = Object.freeze({ eventId, recordedAt: row.recordedAt.toISOString() });
        return window;
      }, recheck);
      requireReview(receipt);
      return receipt;
    }

    try {
      return await attempt("insert");
    } catch (error) {
      if (error !== duplicate) throw error;
      // The failed transaction has rolled back. Reauthorize the original
      // operator, then repeat Studio, row, session and capture checks in full.
      await reviewRequestActor(request, actor);
      return await attempt("receipt");
    }
  } catch {
    throw new BuildForbidden();
  }
}
