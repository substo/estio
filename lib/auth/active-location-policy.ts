import type { ContactAccessScope, PlatformRole, UserRole } from "@prisma/client";

export type AuthorizedLocation = {
  id: string;
  name: string | null;
  isPlatformMaster: boolean;
  role: UserRole;
  contactAccessScope: ContactAccessScope;
  /** "member": the user's own membership. "platform": a platform administrator acting with ADMIN rights, no membership row. */
  access: "member" | "platform";
};

export type RealmLocation = { id: string; name: string | null; isPlatformMaster: boolean };

export type LocationAuthorityInput = {
  connectedLocations: Array<{ id: string; name: string | null; isPlatformMaster: boolean }>;
  roles: Array<{ locationId: string; role: UserRole; contactAccessScope: ContactAccessScope }>;
};

export type ActiveLocationSelection =
  | { status: "no_access"; location: null }
  | { status: "selection_required"; location: null }
  | { status: "authorized"; location: AuthorizedLocation };

export function intersectAuthorizedLocations(input: LocationAuthorityInput): AuthorizedLocation[] {
  const connected = new Map(input.connectedLocations.map((location) => [location.id, location]));
  const rolesByLocation = new Map<string, LocationAuthorityInput["roles"]>();
  for (const role of input.roles) {
    rolesByLocation.set(role.locationId, [...(rolesByLocation.get(role.locationId) || []), role]);
  }

  return [...connected.values()]
    .flatMap((location): AuthorizedLocation[] => {
      const roles = rolesByLocation.get(location.id) || [];
      if (roles.length !== 1) return [];
      return [{ ...location, role: roles[0].role, contactAccessScope: roles[0].contactAccessScope, access: "member" }];
    })
    .sort((left, right) => (left.name || "").localeCompare(right.name || "") || left.id.localeCompare(right.id));
}

export function chooseActiveLocation(
  locations: AuthorizedLocation[],
  cookieLocationId?: string | null,
  /** Used only when the cookie names no available Location, so a platform administrator lands on the platform Location, not a picker. */
  fallbackLocationId?: string | null,
): ActiveLocationSelection {
  if (locations.length === 0) return { status: "no_access", location: null };
  if (locations.length === 1) return { status: "authorized", location: locations[0] };
  const requested = String(cookieLocationId || "").trim();
  const selected = locations.find((location) => location.id === requested)
    ?? (fallbackLocationId ? locations.find((location) => location.id === fallbackLocationId) : undefined);
  return selected ? { status: "authorized", location: selected } : { status: "selection_required", location: null };
}

/**
 * Locations a session may open. A platform administrator who is not impersonating
 * keeps their own memberships (real role and scope) and also gets every other
 * Location of the realm as ADMIN with access "platform". No membership row is created.
 */
export function sessionLocationsFor(
  memberships: AuthorizedLocation[],
  allRealmLocations: RealmLocation[],
  session: { platformRole: PlatformRole; isImpersonating: boolean },
): AuthorizedLocation[] {
  if (session.platformRole !== "PLATFORM_ADMIN" || session.isImpersonating) return memberships;
  const own = new Set(memberships.map((location) => location.id));
  const platform = allRealmLocations
    .filter((location) => !own.has(location.id))
    .map((location): AuthorizedLocation => ({
      id: location.id,
      name: location.name,
      isPlatformMaster: location.isPlatformMaster,
      role: "ADMIN",
      contactAccessScope: "LOCATION_WIDE",
      access: "platform",
    }));
  return [...memberships, ...platform].sort((left, right) => (left.name || "").localeCompare(right.name || "") || left.id.localeCompare(right.id));
}

export function isPlatformAdministrator(platformRole: PlatformRole): boolean {
  return platformRole === "PLATFORM_ADMIN";
}
