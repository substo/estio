import type { Prisma } from "@prisma/client";
import { lockWebsiteLocation } from "@/lib/public-site-domains/service";
import {
  hasRedirectCycle, ownRedirectPath, redirectSource, RedirectValidationError, serializeRedirectDestination,
  validateLocalRedirectTarget, validateRedirectDestination,
  type RedirectRealm, type RedirectRule,
} from "./policy";

type Website = { id: string; authRealm: RedirectRealm; isPlatformMaster: boolean };
export type RedirectActor = { locationId: string; realm: RedirectRealm; userId: string; platformAccess: boolean };

function liveContent(source: string): Prisma.LocationWhereInput[] {
  const segments = source.slice(1).split("/");
  if (segments.length === 1) return [{ contentPages: { some: { slug: segments[0], OR: [{ published: true }, { id: { startsWith: "knowledge-website-" } }] } } }];
  if (segments.length === 2 && segments[0] === "blog") {
    return [{ blogPosts: { some: { slug: segments[1], published: true } } }];
  }
  return [];
}

async function ownHosts(tx: Prisma.TransactionClient, website: Website) {
  if (website.isPlatformMaster) {
    return new Set(website.authRealm === "estio" ? ["estio.co", "www.estio.co"] : ["substo.com"]);
  }
  const bindings = await tx.publicSiteDomain.findMany({
    where: { locationId: website.id, status: { not: "RELEASED" } },
    select: { hostname: true },
  });
  return new Set(bindings.map(binding => binding.hostname));
}

async function authorizeMutation(tx: Prisma.TransactionClient, actor: RedirectActor) {
  await lockWebsiteLocation(tx, actor.locationId);
  const website = await tx.location.findFirst({
    where: {
      id: actor.locationId, authRealm: actor.realm,
      ...(actor.platformAccess && actor.realm === "estio" ? {} : {
        users: { some: { id: actor.userId, authRealm: actor.realm } },
        userRoles: { some: { userId: actor.userId, role: "ADMIN" } },
      }),
    },
    select: { id: true, authRealm: true, isPlatformMaster: true },
  });
  if (!website) throw new RedirectValidationError("Location admin access is required.");
  return website;
}

type RedirectMutation =
  | { kind: "save"; id?: string; rule: RedirectRule }
  | { kind: "set-enabled"; id: string; enabled: boolean }
  | { kind: "delete"; id: string };

/**
 * Phase 4 can call this after updating the content, inside the same transaction.
 * Acquire the Location lock before any content writes and omit id for create-only.
 * Let validation errors escape the transaction to roll back the content update.
 */
export async function mutateWebsiteRedirect(tx: Prisma.TransactionClient, actor: RedirectActor, mutation: RedirectMutation) {
  if ((mutation.kind !== "save" || mutation.id !== undefined)
    && (typeof mutation.id !== "string" || !mutation.id.trim())) {
    throw new RedirectValidationError("A redirect ID is required.");
  }
  if (mutation.kind === "set-enabled" && typeof mutation.enabled !== "boolean") {
    throw new RedirectValidationError("Choose whether the redirect is enabled.");
  }
  const website = await authorizeMutation(tx, actor);
  const where = { id: mutation.id, locationId: website.id };
  const existing = mutation.id ? await tx.websiteRedirect.findFirst({ where }) : null;
  if (mutation.id && !existing) throw new RedirectValidationError("Redirect not found.");
  if (mutation.kind === "delete") {
    await tx.websiteRedirect.deleteMany({ where });
    return;
  }
  if (mutation.kind === "set-enabled" && !mutation.enabled) {
    await tx.websiteRedirect.updateMany({ where, data: { enabled: false } });
    return;
  }

  const input = mutation.kind === "save" ? mutation.rule : { ...existing!, enabled: true };
  const source = redirectSource(input.source, website.authRealm);
  if (!source) throw new RedirectValidationError("Enter an unreserved website path such as /old-page.");
  if (input.status !== 301 && input.status !== 302) throw new RedirectValidationError("Choose 301 or 302.");
  const rawDestination = validateRedirectDestination(input.destination);
  const hosts = await ownHosts(tx, website);
  validateLocalRedirectTarget(rawDestination, hosts);
  const destination = serializeRedirectDestination(rawDestination);
  if (destination.length > 2048) throw new RedirectValidationError("The destination is too long.");

  const otherRules = await tx.websiteRedirect.findMany({
    where: { locationId: website.id, ...(existing && { id: { not: existing.id } }) },
    select: { source: true, destination: true, enabled: true, status: true },
  });
  if (otherRules.some(rule => rule.source === source)) throw new RedirectValidationError("A redirect already uses this source.");
  const rule = { source, destination, status: input.status, enabled: input.enabled };
  if (hasRedirectCycle(source, [...otherRules, { ...rule, enabled: true }], hosts)) {
    throw new RedirectValidationError("This redirect would create a loop.");
  }
  const collision = liveContent(source);
  if (collision.length && await tx.location.findFirst({ where: { id: website.id, OR: collision }, select: { id: true } })) {
    throw new RedirectValidationError("Published content already uses this source.");
  }

  if (existing) await tx.websiteRedirect.updateMany({ where, data: rule });
  else await tx.websiteRedirect.create({ data: { ...rule, locationId: website.id } });
}

/** Resolve by a trusted platform selector or the already resolved customer Location. */
export async function findPublicRedirect(
  tx: Prisma.TransactionClient,
  scope: { authRealm: RedirectRealm; locationId?: string },
  path: string,
) {
  const source = redirectSource(path, scope.authRealm);
  if (!source) return null;
  const match = await tx.websiteRedirect.findFirst({
    where: {
      source, enabled: true,
      location: {
        id: scope.locationId, authRealm: scope.authRealm, isPlatformMaster: !scope.locationId,
        websitePublished: true, NOT: liveContent(source),
      },
    },
    select: { destination: true, status: true, location: { select: { id: true, authRealm: true, isPlatformMaster: true } } },
  });
  if (!match) return null;

  // A later domain claim can turn a previously external target into a local edge.
  if (!match.destination.startsWith("/")) {
    const hosts = await ownHosts(tx, match.location);
    if (ownRedirectPath(match.destination, hosts) !== null) {
      try {
        validateLocalRedirectTarget(match.destination, hosts);
      } catch {
        return null;
      }
      const rules = await tx.websiteRedirect.findMany({ where: { locationId: match.location.id, enabled: true } });
      if (hasRedirectCycle(source, rules, hosts)) return null;
    }
  }
  return { destination: match.destination, status: match.status };
}
