import { createHash } from "node:crypto";
import db from "@/lib/db";
import type { Entry, Realm, Tx } from "./store";

type Invitation = {
  invitation: string;
  locationId: string;
  name: string;
  role: "ADMIN" | "MEMBER";
  inviter: string;
  revision: string;
};

// LocationInvitation is mutable. A role change, reissue or business rename
// invalidates both an open review form and any earlier unclaimed decision.
export async function currentTeams(tx: Tx, realm: Realm, email: string) {
  const rows = await tx.$queryRaw<Invitation[]>`
    select i.id invitation,i."locationId",l.name,i.role::text,i."invitedById" inviter,
           i."updatedAt"::text revision
    from "LocationInvitation" i
    join "Location" l on l.id=i."locationId" and l."authRealm"=i."authRealm"
    join "User" u on u.id=i."invitedById" and u."authRealm"=i."authRealm"
    join "_LocationToUser" m on m."A"=l.id and m."B"=u.id
    join "UserLocationRole" p on p."locationId"=l.id and p."userId"=u.id and p.role='ADMIN'
    join access_request a on a.realm=${realm} and a.subject=u."clerkId" and a.state='active'
    where i."authRealm"::text=${realm} and i.email=${email} and i.status='PENDING'
      and i."revokedAt" is null and i."acceptedAt" is null and i."acceptedById" is null
      and i."updatedAt" > (clock_timestamp() at time zone 'UTC') - interval '7 days'
      and nullif(trim(l.name),'') is not null
    order by l.name,i.id for share of i,l,u,m,p,a`;
  return rows.map((row) => ({
    ...row,
    id: createHash("sha256")
      .update(
        JSON.stringify([
          realm,
          email,
          row.invitation,
          row.locationId,
          row.name,
          row.role,
          row.inviter,
          row.revision,
        ]),
      )
      .digest("hex"),
  }));
}

export async function teamChoices(
  realm: Realm,
  email: string,
): Promise<Array<{ id: string; name: string; role: string }>> {
  return (await currentTeams(db, realm, email.trim().toLowerCase())).map(
    ({ id, name, role }) => ({ id, name, role }),
  );
}

export async function hasPendingTeam(tx: Tx, realm: Realm, email: string) {
  return Boolean(
    await tx.locationInvitation.findFirst({
      where: { authRealm: realm, email, status: "PENDING" },
      select: { id: true },
    }),
  );
}

export async function approvedTeam(tx: Tx, r: Entry) {
  return (await currentTeams(tx, r.realm, r.email)).find(
    (team) =>
      team.id === r.team_revision &&
      team.invitation === r.team_id &&
      team.role === r.team_role,
  );
}

export async function validApproval(tx: Tx, r: Entry): Promise<boolean> {
  if (!r.approved_at) return false;
  if (r.intent === "team") return Boolean(await approvedTeam(tx, r));
  return (
    r.intent === "owner" &&
    !r.team_id &&
    !(await hasPendingTeam(tx, r.realm, r.email))
  );
}

// Use the same key as the application form. This also serializes the case
// where no access_request row exists yet.
export async function lockEmail(tx: Tx, realm: Realm, email: string) {
  await tx.$queryRaw`select 1 from pg_advisory_xact_lock(hashtext(${realm + email}))`;
}
