import "server-only";

import { createClerkClient } from "@clerk/nextjs/server";
import db from "@/lib/db";
import { resolveActiveLocation, validateActiveLocationSelection } from "@/lib/auth/active-location";
import { getClerkBrandKeys } from "@/lib/auth/clerk-runtime";
import { getRequestAuthRealm } from "@/lib/auth/request-realm";
import { type LocationActor, type LocationDeps, type SubstoClerkPort } from "./location-service";

/** Always Substo's own Clerk application, never the request default. */
function substoClerk(): SubstoClerkPort {
  return {
    findUserByEmail: async (email) => {
      // Only an immediate join needs an identity lookup. Local changes, especially
      // revocation, must work while Clerk is unavailable. Delivery has its own check.
      const keys = getClerkBrandKeys("substo");
      if (!keys) throw new Error("Substo Clerk keys are not configured.");
      const client = createClerkClient({ secretKey: keys.secretKey, publishableKey: keys.publishableKey });
      const result = await client.users.getUserList({ emailAddress: [email], limit: 2 });
      return result.data.length === 1 ? result.data[0] : null;
    },
  };
}

export function substoLocationDeps(): LocationDeps {
  return { db, clerk: substoClerk() };
}

/** Both CRM and Studio use the same checked, impersonation-scoped memberships. */
export async function prepareCurrentSubstoUser() {
  if (await getRequestAuthRealm() !== "substo") return null;
  const active = await resolveActiveLocation();
  if (!active.user) return null;
  return { user: active.user, locations: active.availableLocations };
}

/** The signed-in user acting on their active Substo location. */
export async function getSubstoLocationActor(locationId?: string): Promise<(LocationActor & { locationName: string; clerkUserId: string }) | null> {
  if (await getRequestAuthRealm() !== "substo") return null;
  const resolution = locationId === undefined ? await resolveActiveLocation() : await validateActiveLocationSelection(locationId);
  if (resolution.status !== "authorized" || !resolution.user || !resolution.location || !resolution.role) return null;
  return {
    userId: resolution.user.id,
    clerkUserId: resolution.user.clerkId,
    locationId: resolution.location.id,
    role: resolution.role,
    locationName: resolution.location.name || "Untitled brand",
  };
}
