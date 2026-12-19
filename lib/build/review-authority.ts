import "server-only";
import { auth } from "@clerk/nextjs/server";
import { Prisma, type UserRole } from "@prisma/client";
import { cookies, headers } from "next/headers";
import { z } from "zod";
import { ACTIVE_LOCATION_COOKIE } from "../auth/active-location";
import { getHostBrandConfig, resolveHostBrand } from "../auth/host-brand";
import { resolveTenantContext } from "../auth/tenant-context";
import db from "../db";
import { getStudioAccess } from "../studio/access";
import { requestParams } from "./http";
import { ownerRequestActor, readOwnerRequest } from "./owner-request";
import { adminProject, BuildForbidden, projectIdOf, type BuildAdmin } from "./project-access";
import { checkOperator } from "./store";

const pilot = Object.freeze({
  environment: "production", edition: "estio", origin: "https://estio.co", routeTemplate: "/studio/library",
} as const);
const targetBody = z.object({ routeTemplate: z.literal(pilot.routeTemplate) }).strict();
const overrideHeader = /^x(?:dearbuild|build|estio)?(?:review)?(?:project|environment|edition|realm|origin|location|actor|session|target|route)(?:id|key|slug|context|template)?$/;
type Binding = {
  request: Request;
  actor: BuildAdmin;
  sessionId: string;
  locationId: string;
  access: "member" | "platform";
  role: UserRole;
  target: typeof pilot;
};

// Only the original empty object carries authority. Even reflection cannot recover
// the operator, session, request, Location or database versions from it.
declare const review: unique symbol;
export type ReviewAuthority = { readonly [review]: true };
type Verified = Binding & { versions: string[] };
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
  return { access: active.location.access, role: studio.role };
}

// xmin is only a short-lived, in-request change detector. Compare all original
// rows, including a member's actual Studio access path (no fallback on removal).
async function authorityRows(tx: Prisma.TransactionClient, binding: Binding, lock: boolean) {
  const { actor, target, locationId, access, role } = binding;
  const projectId = projectIdOf(adminProject(actor, "write"));
  const member = access === "member";
  requireReview(member || (access === "platform" && role === "ADMIN"));
  const rows = await tx.$queryRaw<{ versions: string[] }[]>`
    SELECT ARRAY[u.xmin::text, m.xmin::text, o.xmin::text, e.xmin::text, l.xmin::text
      ${member ? Prisma.sql`, r.xmin::text, link.xmin::text` : Prisma.empty}] AS versions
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
      AND m.role IN ('OWNER', 'REVIEWER') AND m."revokedAt" IS NULL
      AND e.key = ${target.edition} AND o.environment = ${target.environment}
      AND NOT EXISTS (SELECT FROM studio.platform_profile_deletions
        WHERE app = ${target.edition} AND clerk_user_id = ${actor.clerkUserId})
    ${lock ? Prisma.sql`FOR SHARE` : Prisma.empty}`;
  requireReview(rows.length === 1);
  return rows[0].versions;
}

async function verify(tx: Prisma.TransactionClient, binding: Verified, lock: boolean) {
  await checkOperator(tx, binding.actor, lock ? "lock" : "before");
  const versions = await authorityRows(tx, binding, lock);
  requireReview(versions.length === binding.versions.length && versions.every((v, i) => v === binding.versions[i]));
  // A missing tombstone cannot be row-locked. Share the profile deletion
  // writer's advisory lock and check again after any wait.
  if (lock) await tx.$queryRaw`SELECT studio.platform_require_active_profile(
    ${binding.target.edition}, ${binding.actor.clerkUserId})::text`;
  await sameSession(binding);
}

export async function getReviewAuthority(request: Request): Promise<ReviewAuthority> {
  try {
    const { userId, sessionId, locationId } = await requestState(request);
    const actor = await ownerRequestActor(request);
    requireReview(actor.clerkUserId === userId);
    const studio = await studioContext(actor, locationId);
    const binding = { request, actor, sessionId, locationId, target: pilot, ...studio };
    const verified = { ...binding, versions: await authorityRows(db, binding, false) };
    // Keep streamed input outside the transaction. A wait cannot replace the
    // original membership with another row under the same key.
    await readOwnerRequest(request, targetBody);
    await verify(db, verified, false);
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
  const binding = issued.get(context);
  requireReview(binding && binding.request === request);
  issued.delete(context);
  try {
    await sameSession(binding);
    const studio = await studioContext(binding.actor, binding.locationId);
    requireReview(studio.access === binding.access && studio.role === binding.role);
    await db.$transaction(async tx => {
      await verify(tx, binding, false);
      await operation(tx);
      await verify(tx, binding, true);
    }, { isolationLevel: "ReadCommitted" });
  } catch {
    throw new BuildForbidden();
  }
}
