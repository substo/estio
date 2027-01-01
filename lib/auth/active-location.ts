import "server-only";

import { auth } from "@clerk/nextjs/server";
import type { Location, PlatformRole } from "@prisma/client";
import { cookies } from "next/headers";
import { cache } from "react";
import db from "@/lib/db";
import {
  chooseActiveLocation,
  intersectAuthorizedLocations,
  sessionLocationsFor,
  type AuthorizedLocation,
} from "@/lib/auth/active-location-policy";
import { extractImpersonationClaim } from "@/lib/auth/impersonation-policy";
import { isBusinessRealm, realmClerkIdWhere } from "@/lib/auth/auth-realm";
import { getRequestAuthRealm } from "@/lib/auth/request-realm";
import { getImpersonationContextFromAuth } from "@/lib/auth/impersonation";

export const ACTIVE_LOCATION_COOKIE = "active_location_id";
export const ACTIVE_LOCATION_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
};

type LocalIdentity = {
  id: string;
  clerkId: string;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  timeZone: string | null;
  platformRole: PlatformRole;
};

export type ActiveLocationResolution = {
  status: "unauthenticated" | "no_access" | "selection_required" | "authorized";
  clerkUserId: string | null;
  user: LocalIdentity | null;
  location: (Location & { membershipRole: AuthorizedLocation["role"]; contactAccessScope: AuthorizedLocation["contactAccessScope"]; access: AuthorizedLocation["access"] }) | null;
  role: AuthorizedLocation["role"] | null;
  availableLocations: AuthorizedLocation[];
  locationCount: number;
};

/**
 * Cached per request: layouts, pages, the shell and Studio access all ask for the
 * active Location, and each uncached call is several database round trips.
 */
export const resolveActiveLocation = cache(async (): Promise<ActiveLocationResolution> => {
  const authState = await auth();
  const { userId: clerkUserId } = authState;
  if (!clerkUserId) {
    return { status: "unauthenticated", clerkUserId: null, user: null, location: null, role: null, availableLocations: [], locationCount: 0 };
  }

  // Both the identity and every eligible tenant must belong to the verified host realm.
  const realm = await getRequestAuthRealm();
  if (!isBusinessRealm(realm)) {
    return { status: "no_access", clerkUserId, user: null, location: null, role: null, availableLocations: [], locationCount: 0 };
  }
  if (!(await (await import("@/lib/access/store")).allowed(realm, clerkUserId, undefined, false))) {
    return { status: "no_access", clerkUserId, user: null, location: null, role: null, availableLocations: [], locationCount: 0 };
  }
  const user = await db.user.findUnique({
    where: realmClerkIdWhere(realm, clerkUserId),
    select: {
      id: true, authRealm: true, clerkId: true, firstName: true, lastName: true, phone: true, timeZone: true, platformRole: true,
      locations: { where: { authRealm: realm }, select: { id: true, name: true, isPlatformMaster: true } },
      locationRoles: { select: { locationId: true, role: true, contactAccessScope: true } },
    },
  });
  if (!user?.clerkId || user.clerkId !== clerkUserId || user.authRealm !== realm) {
    return { status: "no_access", clerkUserId, user: null, location: null, role: null, availableLocations: [], locationCount: 0 };
  }

  const authorizedLocations = intersectAuthorizedLocations({ connectedLocations: user.locations, roles: user.locationRoles });
  const actorClaim = extractImpersonationClaim(authState.actor);
  const impersonation = actorClaim
    ? await getImpersonationContextFromAuth({ userId: authState.userId, sessionId: authState.sessionId, actor: authState.actor })
    : null;
  if (authState.actor && !impersonation) {
    return { status: "no_access", clerkUserId, user: null, location: null, role: null, availableLocations: [], locationCount: 0 };
  }
  // Only a platform administrator in the Estio realm needs the realm's full Location list.
  const allRealmLocations = user.platformRole === "PLATFORM_ADMIN" && realm === "estio" && !impersonation
    ? await db.location.findMany({ where: { authRealm: realm }, select: { id: true, name: true, isPlatformMaster: true } })
    : [];
  const sessionLocations = sessionLocationsFor(authorizedLocations, allRealmLocations, {
    platformRole: user.platformRole,
    isImpersonating: Boolean(impersonation),
  });
  const availableLocations = impersonation
    ? sessionLocations.filter((location) => location.id === impersonation.locationId)
    : sessionLocations;
  const requestedLocationId = impersonation?.locationId ?? (await cookies()).get(ACTIVE_LOCATION_COOKIE)?.value;
  const platformDefaultId = user.platformRole === "PLATFORM_ADMIN" && !impersonation
    ? availableLocations.find((location) => location.isPlatformMaster)?.id
    : undefined;
  const selection = chooseActiveLocation(availableLocations, requestedLocationId, platformDefaultId);
  const localIdentity: LocalIdentity = {
    id: user.id, clerkId: user.clerkId, firstName: user.firstName, lastName: user.lastName,
    phone: user.phone, timeZone: user.timeZone, platformRole: user.platformRole,
  };
  if (selection.status !== "authorized") {
    return { status: selection.status, clerkUserId, user: localIdentity, location: null, role: null, availableLocations, locationCount: availableLocations.length };
  }

  const fullLocation = await db.location.findUnique({ where: { id: selection.location.id } });
  if (!fullLocation || fullLocation.authRealm !== realm) {
    return { status: "no_access", clerkUserId, user: localIdentity, location: null, role: null, availableLocations: [], locationCount: 0 };
  }
  return {
    status: "authorized", clerkUserId, user: localIdentity,
    location: { ...fullLocation, membershipRole: selection.location.role, contactAccessScope: selection.location.contactAccessScope, access: selection.location.access },
    role: selection.location.role, availableLocations, locationCount: availableLocations.length,
  };
});

export const validateActiveLocationSelection = cache(async (locationId: string): Promise<ActiveLocationResolution> => {
  const resolution = await resolveActiveLocation();
  const selected = resolution.availableLocations.find((location) => location.id === String(locationId || "").trim());
  if (!resolution.user || !resolution.clerkUserId || !selected) {
    return { ...resolution, status: resolution.clerkUserId ? "no_access" : "unauthenticated", location: null, role: null };
  }
  // The active Location was just loaded and realm-checked; reuse it instead of a second read.
  if (resolution.status === "authorized" && resolution.location?.id === selected.id) return resolution;
  const fullLocation = await db.location.findUnique({ where: { id: selected.id } });
  if (!fullLocation || fullLocation.authRealm !== await getRequestAuthRealm()) return { ...resolution, status: "no_access", location: null, role: null };
  return {
    ...resolution, status: "authorized",
    location: { ...fullLocation, membershipRole: selected.role, contactAccessScope: selected.contactAccessScope, access: selected.access },
    role: selected.role,
  };
});
