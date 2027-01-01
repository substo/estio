import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import {
  normalizeInviteEmail,
  parseLocationRole,
} from "@/lib/locations/location-policy";
import {
  accountAccess,
  businessEmail,
  joinBusiness,
  type Identity,
} from "./provision";
import { record, type Entry, type Realm, type Tx } from "./store";
import { currentTeams, lockEmail } from "./team-review";

type Actor = { userId: string; locationId: string; role: "ADMIN" | "MEMBER" };
type Result = { ok: true; message: string } | { ok: false; error: string };
const changed = {
  ok: false,
  error: "Team access changed. Refresh and try again.",
} as const;

async function canManage(tx: Tx, realm: Realm, actor: Actor) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    select p.id from "UserLocationRole" p
    join "_LocationToUser" m on m."A"=p."locationId" and m."B"=p."userId"
    join "User" u on u.id=m."B"
    join "Location" l on l.id=m."A" and l."authRealm"=u."authRealm"
    join access_request a on a.subject=u."clerkId" and a.realm=u."authRealm"::text and a.state='active'
    where p."userId"=${actor.userId} and p."locationId"=${actor.locationId}
      and p.role='ADMIN' and a.realm=${realm} for share of p,m,u,l,a`;
  return rows.length === 1;
}

// Do not create a User from the team form. Only an already active member
// with this exact verified primary email can be added immediately.
export async function inviteMember(
  db: PrismaClient,
  realm: Realm,
  actor: Actor,
  input: { email: unknown; role: unknown; previousId?: string },
  findAccount: (email: string) => Promise<Identity | null>,
): Promise<Result> {
  const email = normalizeInviteEmail(input.email);
  const role = parseLocationRole(input.role);
  if (!email || !role || actor.role !== "ADMIN") return changed;
  const [existing] = await db.$queryRaw<Entry[]>`select * from access_request
    where realm=${realm} and email=${email} and state='active'`;
  const account = existing?.subject ? await findAccount(email) : null;

  return db.$transaction(async (tx): Promise<Result> => {
    const [policy] = await tx.$queryRaw<
      { mode: string }[]
    >`select mode from access_policy where realm=${realm} for share`;
    await lockEmail(tx, realm, email);
    const [r] = await tx.$queryRaw<
      Entry[]
    >`select * from access_request where realm=${realm} and email=${email} for update`;
    if (!(await canManage(tx, realm, actor))) return changed;
    const { locationId, userId: invitedById } = actor;
    const where = { locationId_email: { locationId, email } };
    // A replacement gets a new identity, including a same-role reissue after
    // revocation. Check the rendered invitation again under the write lock.
    const [previous] = await tx.$queryRaw<
      { id: string; status: string; role: string }[]
    >`
      select id,status::text,role::text from "LocationInvitation"
      where "locationId"=${locationId} and email=${email} and "authRealm"::text=${realm} for update`;
    if (
      input.previousId !== undefined &&
      (previous?.id !== input.previousId ||
        previous.status !== "PENDING" ||
        previous.role !== role ||
        r?.subject)
    )
      return changed;
    if (r?.subject || r?.state === "active") {
      if (
        r.state !== "active" ||
        !account ||
        r.subject !== account.id ||
        businessEmail(account) !== email ||
        !(await accountAccess(tx, realm, account.id))?.usable
      )
        return changed;
      const user = await tx.user.findUnique({
        where: { authRealm_clerkId: { authRealm: realm, clerkId: account.id } },
        select: {
          id: true,
          email: true,
          locations: { where: { id: locationId }, select: { id: true } },
          locationRoles: { where: { locationId }, select: { id: true } },
        },
      });
      if (
        !user ||
        user.email.trim().toLowerCase() !== email ||
        user.locations.length ||
        user.locationRoles.length
      )
        return { ok: false, error: "Check the existing team membership." };
      const data = {
        role,
        status: "ACCEPTED" as const,
        invitedById,
        acceptedById: user.id,
        acceptedAt: new Date(),
        revokedAt: null,
      };
      await tx.locationInvitation.upsert({
        where,
        create: { ...data, locationId, email, authRealm: realm },
        update: data,
      });
      await joinBusiness(tx, user.id, locationId, role, invitedById);
      return { ok: true, message: "Existing account added to the team." };
    }

    if (
      policy.mode === "closed" ||
      (r &&
        !["pending", "waitlisted", "question", "invited", "expired"].includes(
          r.state,
        ))
    )
      return { ok: false, error: "This invitation is unavailable." };
    const direct =
      !r ||
      (r.team_direct &&
        r.team_id === previous?.id &&
        ["invited", "expired"].includes(r.state));
    const data = {
      role,
      invitedById,
      status: "PENDING" as const,
      acceptedAt: null,
      acceptedById: null,
      revokedAt: null,
      clerkInvitationId: null,
    };
    const invitation = await tx.locationInvitation.upsert({
      where,
      create: { ...data, locationId, email, authRealm: realm },
      update: { ...data, id: randomUUID(), createdAt: new Date() },
    });
    if (!direct) {
      // An application stays under Platform review. Invalidate an unclaimed
      // owner grant or a replaced team grant, including outstanding form versions.
      const conflict =
        r.state === "invited" &&
        (r.intent !== "team" || r.team_id === previous?.id);
      await tx.$executeRaw`update access_request set version=version+1,
        state=case when ${conflict} then 'pending' else state end,
        changed=case when ${conflict} then now() else changed end,
        expires=case when ${conflict} then null else expires end where id=${r.id}::uuid`;
      await record(
        tx,
        realm,
        r.id,
        "team_review",
        invitedById,
        "Review the current team invitation.",
        false,
      );
      return { ok: true, message: "Invitation saved for access review." };
    }

    const team = (await currentTeams(tx, realm, email)).find(
      (t) => t.invitation === invitation.id,
    );
    if (!team)
      throw Error("The business needs a name and a current administrator.");
    const [entry] = await tx.$queryRaw<{ id: string }[]>`
      insert into access_request(realm,email,state,intent,approved_at,team_id,team_role,team_revision,team_direct,expires)
      values(${realm},${email},'invited','team',now(),${invitation.id},${role},${team.id},true,now()+interval '7 days')
      on conflict (realm,email) do update set state='invited',
        approved_at=case when access_request.team_role=excluded.team_role then coalesce(access_request.approved_at,now()) else now() end,
        team_id=excluded.team_id,team_role=excluded.team_role,
        team_revision=excluded.team_revision,expires=excluded.expires,changed=now(),version=access_request.version+1
      where access_request.id=${r?.id ?? null}::uuid returning id`;
    if (!entry) throw Error("Request changed");
    // The existing delivery worker checks Clerk and sends an invitation or a sign-in link.
    await record(
      tx,
      realm,
      entry.id,
      "invited",
      invitedById,
      `${team.name} · ${team.role}`,
    );
    return { ok: true, message: "Team invitation queued." };
  });
}

export async function revokeMemberInvite(
  db: PrismaClient,
  realm: Realm,
  actor: Actor,
  id: string,
): Promise<Result> {
  const where = {
    id,
    authRealm: realm,
    locationId: actor.locationId,
    status: "PENDING" as const,
  };
  const invitation = await db.locationInvitation.findFirst({ where });
  if (!invitation || actor.role !== "ADMIN") return changed;
  return db.$transaction(async (tx): Promise<Result> => {
    const { email } = invitation;
    await lockEmail(tx, realm, email);
    const [r] = await tx.$queryRaw<
      Entry[]
    >`select * from access_request where realm=${realm} and email=${email} for update`;
    if (!(await canManage(tx, realm, actor))) return changed;
    const revoked = await tx.locationInvitation.updateMany({
      where: { ...where, updatedAt: invitation.updatedAt },
      data: { status: "REVOKED", revokedAt: new Date() },
    });
    if (!revoked.count) return changed;
    if (r && !r.subject) {
      const cancel = r.team_id === id && r.state === "invited";
      await tx.$executeRaw`update access_request set version=version+1,
        state=case when ${cancel} then 'expired' else state end,
        changed=case when ${cancel} then now() else changed end,
        expires=case when ${cancel} then null else expires end where id=${r.id}::uuid`;
    }
    return { ok: true, message: "Invitation revoked." };
  });
}
