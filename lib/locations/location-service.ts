import type { Prisma, PrismaClient } from "@prisma/client";
import { realmClerkIdWhere, type AuthRealm } from "../auth/auth-realm";
import { inviteMember, revokeMemberInvite } from "../access/team-invitations";
import {
  checkTeamChange,
  normalizeLocationName,
  type LocationRole,
} from "./location-policy";

/**
 * Locations (Prisma `Location`) on Substo: membership reads and team changes.
 * The location team is the only source of truth for CRM and Studio access: Studio
 * reads it from the same database (`UserLocationRole`). Dependencies are injected for tests.
 */

const REALM: AuthRealm = "substo";

import type { Identity } from "../access/provision";
export type ClerkIdentity = Identity;

/** Substo's Clerk application (never Estio's). */
export interface SubstoClerkPort {
  findUserByEmail(email: string): Promise<ClerkIdentity | null>;
}

export type LocationDeps = { db: PrismaClient; clerk: SubstoClerkPort };

type Tx = Prisma.TransactionClient;

export type LocationMembership = { id: string; name: string; role: LocationRole };

/** Locations the user is a member of: connected and holding exactly one role, in this realm only. */
export async function listUserLocations(db: PrismaClient, userId: string): Promise<LocationMembership[]> {
  const user = await db.user.findFirst({
    where: { id: userId, authRealm: REALM },
    select: {
      locations: { where: { authRealm: REALM }, select: { id: true, name: true } },
      locationRoles: { where: { location: { authRealm: REALM } }, select: { locationId: true, role: true } },
    },
  });
  if (!user) return [];
  return user.locations.flatMap((location) => {
    const roles = user.locationRoles.filter((role) => role.locationId === location.id);
    return roles.length === 1 ? [{ id: location.id, name: location.name || "Untitled brand", role: roles[0].role }] : [];
  }).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

/** Location role of a Substo user in one location, or null when they are not a member. */
export async function getLocationRole(db: PrismaClient, clerkUserId: string, locationId: string): Promise<LocationRole | null> {
  const user = await db.user.findUnique({
    where: realmClerkIdWhere(REALM, clerkUserId),
    select: {
      locations: { where: { id: locationId, authRealm: REALM }, select: { id: true } },
      locationRoles: { where: { locationId }, select: { role: true } },
    },
  });
  return user?.locations.length === 1 && user.locationRoles.length === 1 ? user.locationRoles[0].role : null;
}

export type TeamResult = { ok: true; message?: string } | { ok: false; error: string };

// Serialize decisions for the same Brand. Read the actual role after the
// lock so concurrent removals and demotions cannot remove the last admin.
async function currentTeam(tx: Tx, actor: LocationActor) {
  const locked = await tx.$queryRaw<{ id: string }[]>`
    select id from "Location" where id=${actor.locationId} and "authRealm"='substo' for update`;
  if (!locked.length) return null;
  const members = await tx.$queryRaw<{ id: string; role: LocationRole }[]>`
    select u.id, p.role::text as role from "User" u
    join "_LocationToUser" m on m."B"=u.id
    join "UserLocationRole" p on p."locationId"=m."A" and p."userId"=u.id
    join access_request a on a.subject=u."clerkId" and a.realm='substo' and a.state='active'
    where u."authRealm"='substo' and m."A"=${actor.locationId}
      and (u.id=${actor.userId} or p.role='ADMIN') for share of p,m,a`;
  const current = members.find(member => member.id === actor.userId);
  if (!current || current.role !== actor.role) return null;
  return { role: current.role, admins: members.filter(member => member.role === "ADMIN").length };
}

async function memberOf(db: PrismaClient | Tx, locationId: string, userId: string) {
  const user = await db.user.findFirst({
    where: { id: userId, authRealm: REALM, locations: { some: { id: locationId } } },
    select: { id: true, clerkId: true, locationRoles: { where: { locationId }, select: { role: true } } },
  });
  return user && user.locationRoles.length === 1 ? { id: user.id, clerkId: user.clerkId, role: user.locationRoles[0].role } : null;
}

export type LocationActor = { userId: string; locationId: string; role: LocationRole };

export async function inviteToLocation(deps: LocationDeps, actor: LocationActor, input: { email: unknown; role: LocationRole }): Promise<TeamResult> {
  return inviteMember(deps.db, REALM, actor, input, deps.clerk.findUserByEmail);
}

export async function revokeLocationInvitation(deps: LocationDeps, actor: LocationActor, invitationId: string): Promise<TeamResult> {
  return revokeMemberInvite(deps.db, REALM, actor, invitationId);
}

async function updateMember(deps: LocationDeps, actor: LocationActor, targetUserId: string,
  change: { kind: "remove" } | { kind: "role"; role: LocationRole }): Promise<TeamResult> {
  return deps.db.$transaction(async (tx): Promise<TeamResult> => {
    const team = await currentTeam(tx, actor);
    if (!team) return { ok: false, error: "Team access changed. Refresh and try again." };
    const target = await memberOf(tx, actor.locationId, targetUserId);
    if (!target) return { ok: false, error: "Team member not found." };
    const leaving = change.kind === "remove" && target.id === actor.userId;
    const check = checkTeamChange({
      actorRole: leaving ? "ADMIN" : team.role,
      targetCurrentRole: target.role, change, adminCount: team.admins,
    });
    if (!check.ok) return check;
    const key = { userId: target.id, locationId: actor.locationId };
    if (change.kind === "role") {
      await tx.userLocationRole.update({ where: { userId_locationId: key }, data: { role: change.role } });
      return { ok: true, message: "Role updated." };
    }
    await tx.userLocationRole.delete({ where: { userId_locationId: key } });
    await tx.location.update({ where: { id: actor.locationId }, data: { users: { disconnect: { id: target.id } } } });
    return { ok: true, message: leaving ? "You left the brand." : "Team member removed." };
  });
}

export async function changeMemberRole(deps: LocationDeps, actor: LocationActor, targetUserId: string, role: LocationRole): Promise<TeamResult> {
  return updateMember(deps, actor, targetUserId, { kind: "role", role });
}

export async function removeMember(deps: LocationDeps, actor: LocationActor, targetUserId: string): Promise<TeamResult> {
  return updateMember(deps, actor, targetUserId, { kind: "remove" });
}

export async function renameLocation(deps: LocationDeps, actor: LocationActor, rawName: unknown): Promise<TeamResult> {
  const name = normalizeLocationName(rawName);
  if (!name) return { ok: false, error: "Enter a name up to 100 characters." };
  return deps.db.$transaction(async (tx): Promise<TeamResult> => {
    if ((await currentTeam(tx, actor))?.role !== "ADMIN") return { ok: false, error: "Only brand admins can rename the brand." };
    await tx.location.update({ where: { id: actor.locationId }, data: { name }, select: { id: true } });
    return { ok: true, message: "Brand renamed." };
  });
}

export async function listLocationTeam(db: PrismaClient, locationId: string) {
  const [members, invitations] = await Promise.all([
    db.user.findMany({
      where: { authRealm: REALM, locations: { some: { id: locationId } }, locationRoles: { some: { locationId } } },
      select: { id: true, email: true, firstName: true, lastName: true, locationRoles: { where: { locationId }, select: { role: true } } },
      orderBy: [{ firstName: "asc" }, { email: "asc" }],
    }),
    db.locationInvitation.findMany({ where: { locationId, status: "PENDING" }, select: { id: true, email: true, role: true, createdAt: true }, orderBy: { createdAt: "desc" } }),
  ]);
  return {
    members: members.map((member) => ({ id: member.id, email: member.email, name: [member.firstName, member.lastName].filter(Boolean).join(" ") || member.email, role: member.locationRoles[0].role })),
    invitations,
  };
}
