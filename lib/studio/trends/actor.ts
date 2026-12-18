/**
 * Studio Trends phase 1: actor source. Reads the Location app and the user's current role.
 *
 * Trends uses direct Location membership only. Platform-admin access without a
 * UserLocationRole row does NOT count, so a platform admin is not_member here.
 * Errors propagate: authority.ts converts them to a deny.
 */
import { isPlatformProfileDeleted } from "../../platform/profile-lifecycle";
import type { StudioDb } from "../db";
import type { TrendsApp, TrendsRole } from "./contract";
import { TRENDS_APPS } from "./contract";

export interface TrendsActorSource {
  load(q: { app: TrendsApp; locationId: string; userId: string }): Promise<{ locationApp: TrendsApp | null; role: TrendsRole | null }>;
}

/** The slice of the Prisma client this module uses. Injectable for tests. */
export interface TrendsActorPrisma {
  location: {
    findUnique(args: { where: { id: string }; select: { authRealm: true } }): Promise<{ authRealm: string } | null>;
  };
  user: {
    findUnique(args: {
      where: { authRealm_clerkId: { authRealm: TrendsApp; clerkId: string } };
      select: { authRealm: true; locationRoles: { where: { locationId: string }; select: { role: true }; take: 1 } };
    }): Promise<{ authRealm: string; locationRoles: { role: string }[] } | null>;
  };
}

const isApp = (v: unknown): v is TrendsApp => typeof v === "string" && (TRENDS_APPS as readonly string[]).includes(v);

export function prismaActorSource(prisma?: TrendsActorPrisma, studio?: StudioDb): TrendsActorSource {
  return {
    async load({ app, locationId, userId }) {
      const client = prisma ?? ((await import("../../db")).default as unknown as TrendsActorPrisma);
      const studioDb = studio ?? (await import("../studio-db")).studioDb;
      const location = await client.location.findUnique({ where: { id: locationId }, select: { authRealm: true } });
      const locationApp = location && isApp(location.authRealm) ? location.authRealm : null;
      if (!locationApp || locationApp !== app) return { locationApp, role: null };
      if (await isPlatformProfileDeleted(studioDb, app, userId)) return { locationApp, role: null };
      const user = await client.user.findUnique({
        where: { authRealm_clerkId: { authRealm: app, clerkId: userId } },
        select: { authRealm: true, locationRoles: { where: { locationId }, select: { role: true }, take: 1 } },
      });
      if (!user || user.authRealm !== app) return { locationApp, role: null };
      const membership = user.locationRoles[0];
      if (!membership) return { locationApp, role: null };
      return { locationApp, role: membership.role === "ADMIN" ? "ADMIN" : "MEMBER" };
    },
  };
}
