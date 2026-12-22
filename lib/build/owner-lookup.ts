import "server-only";
import { headers } from "next/headers";
import { getHostBrandConfig, getHostOrigin, resolveHostBrand } from "../auth/host-brand";
import db from "../db";
import { ownerReviewEnabled } from "../auth/dearbuild-review-http";
import { isReviewIngress } from "../auth/review-ingress";
import { sameOrigin } from "./contract";
import { ownerFilingEnabled, ownerPinCorrectionsEnabled, ownerRoutingEnabled } from "./owner-filing-access";
import { ownerLookup } from "./owner-lookup-api";
import { confirmedProductSubject } from "./product-identity-store";
import { adminProject, BuildForbidden, projectIdOf, type BuildAdmin } from "./project-access";
import { activeOwnerSession, lookupHistoryAvailable } from "./review-note-history";

// A single fresh statement covers both identities, including any intervening
// revoke/restore or membership replacement. Never hold a lock over a body read.
async function authority(actor: BuildAdmin) {
  const projectId = projectIdOf(adminProject(actor, "read"));
  const rows = await db.$queryRaw<{ account: string; membership: string }[]>`
    SELECT u.xmin::text AS account, m."reviewVersion"::text AS membership
    FROM public."BuildProjectMember" m JOIN public."User" u ON u.id = m."userId"
    WHERE m."projectId" = ${projectId} AND m."userId" = ${actor.internalUserId}
      AND m.role = 'OWNER' AND m."revokedAt" IS NULL
      AND u."clerkId" = ${actor.clerkUserId} AND u."authRealm" = 'estio'
      AND u."platformRole" = 'PLATFORM_ADMIN' FOR SHARE`;
  if (rows.length !== 1) throw new BuildForbidden();
  return rows[0];
}

// A bookmark or address-bar navigation has no initiating site. Only the
// signed initial dashboard document can use that classification. API reads
// and all submissions still require the existing same-origin checks.
async function directDashboard(request: Request) {
  const h = request.headers;
  return request.method === "GET" && request.url === "https://estio.co/dearbuild" &&
    h.get("sec-fetch-site") === "none" && h.get("sec-fetch-mode") === "navigate" &&
    h.get("sec-fetch-dest") === "document" && !h.has("referer") && !h.has("origin") &&
    ownerReviewEnabled() && isReviewIngress("/dearbuild", await headers());
}

export async function pinOwnerLookup(request: Request, issue: () => Promise<BuildAdmin | null>, expectedSessionId?: string) {
  const h = request.headers, host = h.get("host"), origin = getHostOrigin(host);
  const original = JSON.stringify([...h]);
  if (!origin || resolveHostBrand(host, getHostBrandConfig()) !== "estio" ||
      h.has("authorization") || h.has("proxy-authorization") ||
      (h.has("sec-fetch-site") && h.get("sec-fetch-site") !== "same-origin" && !await directDashboard(request)) ||
      (h.has("origin") && h.get("origin") !== origin) ||
      (request.method === "POST" && (!sameOrigin(request) || request.bodyUsed))) throw new BuildForbidden();
  const initial = await activeOwnerSession();
  if (expectedSessionId !== undefined && initial.sessionId !== expectedSessionId) throw new BuildForbidden();
  const actor = await issue();
  if (!actor || actor.clerkUserId !== initial.userId) throw new BuildForbidden();

  async function session() {
    const current = await activeOwnerSession();
    const ambient = await headers();
    if (request.signal.aborted || JSON.stringify([...h]) !== original ||
        current.userId !== initial.userId || current.sessionId !== initial.sessionId) throw new BuildForbidden();
    for (const key of ["host", "origin", "sec-fetch-site", "cookie", "authorization", "proxy-authorization",
      "x-forwarded-host", "x-forwarded-proto", "x-forwarded-port"]) {
      if (h.get(key) !== ambient.get(key)) throw new BuildForbidden();
    }
  }

  const before = await authority(actor);
  await session();
  return { actor, check: async () => {
    const after = await authority(actor);
    if (after.account !== before.account || after.membership !== before.membership) throw new BuildForbidden();
    await session();
  } };
}

// No workspace snapshot, automatic archiving, worker data or identity history.
export async function lookupProducts(actor: BuildAdmin) {
  const projectId = projectIdOf(adminProject(actor, "read"));
  const rows = await db.$queryRaw<{ id: string; revision: number; spec: unknown }[]>`
    SELECT id, revision, spec FROM "BuildNode"
    WHERE "projectId" = ${projectId} AND spec ? 'productIdentity' ORDER BY id`;
  try {
    const products = rows.map(row => {
      const { name, kind, app, primaryArea } = confirmedProductSubject(projectId, row);
      return { id: row.id, revision: row.revision, name, kind, app, primaryArea };
    });
    return ownerLookup.parse({ mode: "lookup-only", products,
      ...(await lookupHistoryAvailable(actor) ? { savedComments: true,
        ...(ownerRoutingEnabled() && (await import("./routing-entry")).routingEntry() ? {conditionalRouting:true} : {}),
        ...(ownerPinCorrectionsEnabled() ? {commentPins:true} : {}),
        ...(ownerFilingEnabled() ? {commentFiling:true} : {}),
        ...(process.env.DEARBUILD_OWNER_ROUTING_READ_ENABLED === "1" ? {commentRouting:true} : {}) } : {}) });
  } catch {
    // The operator route can echo validation issues. Never send stored fields.
    throw new Error("Invalid Product record");
  }
}
