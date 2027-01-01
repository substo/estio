import type { Realm, Tx, Entry } from "./store";
import { defaultLocationName } from "@/lib/locations/location-policy";
import { approvedTeam, currentTeams, validApproval } from "./team-review";

export type Identity = {
  id: string;
  primaryEmailAddressId: string | null;
  emailAddresses: {
    id: string;
    emailAddress: string;
    verification?: { status?: string | null } | null;
  }[];
  firstName: string | null;
  lastName: string | null;
  publicMetadata?: Record<string, unknown>;
  unsafeMetadata?: Record<string, unknown>;
  banned?: boolean;
  locked?: boolean;
};

export function businessEmail(user: Identity) {
  if (
    user.banned ||
    user.locked ||
    user.unsafeMetadata?.locationId ||
    user.unsafeMetadata?.locationToken
  )
    return null;
  const primary = user.emailAddresses.find(
    (e) =>
      e.id === user.primaryEmailAddressId &&
      e.verification?.status === "verified",
  );
  return primary?.emailAddress.trim().toLowerCase() || null;
}

// A saved access decision cannot stand in for live CRM and Studio membership.
// Estio Platform can operate without a selected Location.
export async function accountAccess(tx: Tx, realm: Realm, subject: string) {
  const [row] = await tx.$queryRaw<
    { id: string; state: string; usable: boolean }[]
  >`
    select a.id,a.state,coalesce((a.realm='estio' and u."platformRole"='PLATFORM_ADMIN') or exists (
      select 1 from "_LocationToUser" m
      join "Location" l on l.id=m."A" and l."authRealm"=u."authRealm"
      join "UserLocationRole" p on p."locationId"=l.id and p."userId"=m."B"
      where m."B"=u.id and p.role in ('ADMIN','MEMBER')
    ),false) usable
    from access_request a left join "User" u on u."clerkId"=a.subject and u."authRealm"::text=a.realm
    where a.realm=${realm} and a.subject=${subject}`;
  return row;
}

export async function joinBusiness(
  tx: Tx,
  userId: string,
  locationId: string,
  role: "ADMIN" | "MEMBER",
  invitedById: string | null,
) {
  await tx.user.update({
    where: { id: userId },
    data: { locations: { connect: { id: locationId } } },
    select: { id: true },
  });
  // Never update a pre-existing role, even on a duplicate callback.
  await tx.userLocationRole.create({
    data: {
      userId,
      locationId,
      role,
      invitedById,
      invitedAt: invitedById ? new Date() : null,
    },
    select: { id: true },
  });
}

// Caller holds the policy, address and request locks. Any exception rolls back
// the account, both membership records, invitation claim and activation together.
export async function provision(
  tx: Tx,
  realm: Realm,
  email: string,
  identity: Identity,
  r?: Entry,
) {
  const metadata = identity.publicMetadata;
  const invitationSource =
    metadata?.source === "location_invite" ||
    metadata?.source === "team_invite";
  let team;
  if (r?.intent === "team" && r.approved_at) {
    team = await approvedTeam(tx, r);
    if (!team) throw Error("Team approval changed");
  } else if (r) {
    if (invitationSource || !(await validApproval(tx, r)))
      throw Error("Owner approval changed");
  } else if (invitationSource) {
    // Older Substo tickets can still identify a live server invitation.
    // Historical Estio metadata alone has no persisted authority.
    team = (await currentTeams(tx, realm, email)).find(
      (t) => t.invitation === metadata.locationInvitationId,
    );
    if (!team) throw Error("Invitation unavailable");
  } else if (
    metadata?.source === "beta" ||
    (await tx.locationInvitation.findFirst({
      where: { authRealm: realm, email },
      select: { id: true },
    }))
  ) {
    throw Error("Unresolved invitation history");
  }

  // Never relink a placeholder, a former member or a different account by email.
  const existing = await tx.user.findFirst({
    where: {
      OR: [
        { clerkId: identity.id },
        { authRealm: realm, email: { equals: email, mode: "insensitive" } },
      ],
    },
    select: { id: true },
  });
  if (existing) throw Error("Account needs individual review");

  const user = await tx.user.create({
    data: {
      authRealm: realm,
      email,
      clerkId: identity.id,
      platformRole: "STANDARD",
      firstName: identity.firstName,
      lastName: identity.lastName,
    },
    select: { id: true },
  });
  let locationId: string;
  if (team) {
    const accepted = await tx.locationInvitation.updateMany({
      where: {
        id: team.invitation,
        authRealm: realm,
        email,
        locationId: team.locationId,
        status: "PENDING",
        role: team.role,
        invitedById: team.inviter,
      },
      data: {
        status: "ACCEPTED",
        acceptedById: user.id,
        acceptedAt: new Date(),
      },
    });
    if (accepted.count !== 1) throw Error("Team invitation changed");
    locationId = team.locationId;
    await joinBusiness(tx, user.id, locationId, team.role, team.inviter);
  } else {
    const firstName =
      identity.firstName?.trim() || r?.name.trim().split(/\s+/)[0];
    const name =
      realm === "substo"
        ? defaultLocationName({ firstName, email })
        : firstName
          ? `${firstName}'s agency`.slice(0, 100)
          : "My agency";
    const location = await tx.location.create({
      data: { authRealm: realm, name, autoCreatedForUserId: user.id },
      select: { id: true },
    });
    locationId = location.id;
    await joinBusiness(tx, user.id, locationId, "ADMIN", null);
  }

  const [row] = r
    ? await tx.$queryRaw<
        { id: string }[]
      >`update access_request set subject=${identity.id},state='active',
          location_id=${locationId},verified=true,expires=null,changed=now(),version=version+1
        where id=${r.id}::uuid and state='invited' and expires>clock_timestamp() and subject is null returning id`
    : await tx.$queryRaw<{ id: string }[]>`insert into access_request
        (realm,email,name,subject,state,verified,intent,approved_at,location_id,team_id,team_role,team_revision,team_direct)
        values (${realm},${email},${[identity.firstName, identity.lastName].filter(Boolean).join(" ")},
        ${identity.id},'active',true,${team ? "team" : "owner"},now(),${locationId},${team?.invitation ?? null},
        ${team?.role ?? null},${team?.id ?? null},${Boolean(team)}) returning id`;
  if (!row || !(await accountAccess(tx, realm, identity.id))?.usable)
    throw Error("Membership unavailable");
  return { id: row.id, team: Boolean(team) };
}
