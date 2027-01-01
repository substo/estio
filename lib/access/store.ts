import db from "@/lib/db";
import type { Prisma } from "@prisma/client";
import type { AuthRealm } from "@/lib/auth/auth-realm";
import { createClerkClient } from "@clerk/nextjs/server";
import { getClerkBrandKeys } from "@/lib/auth/clerk-runtime";
import { admit, type State, type modes } from "./policy";
import {
  accountAccess,
  businessEmail,
  provision,
  type Identity,
} from "./provision";
import { lockEmail } from "./team-review";

export type Realm = AuthRealm;
export type Tx = Prisma.TransactionClient;
export type Entry = {
  id: string;
  realm: Realm;
  subject: string | null;
  email: string;
  state: State;
  verified: boolean;
  name: string;
  details: Record<string, string>;
  created: Date;
  changed: Date;
  expires: Date | null;
  version: number;
  invitation: string | null;
  intent: "owner" | "team" | null;
  location_id: string | null;
  approved_at: Date | null;
  team_id: string | null;
  team_role: "ADMIN" | "MEMBER" | null;
  team_revision: string | null;
  team_direct: boolean;
};
export type Policy = {
  realm: Realm;
  mode: (typeof modes)[number];
  digest: string[];
};
export function clerk(realm: Realm) {
  const keys = getClerkBrandKeys(realm);
  if (!keys) throw Error("Missing realm configuration");
  return createClerkClient(keys);
}
export async function policy(realm: Realm, tx: Tx = db) {
  const [p] = await tx.$queryRaw<
    Policy[]
  >`select * from access_policy where realm=${realm}`;
  if (!p) throw Error("Missing registration policy");
  return p;
}
export async function record(
  tx: Tx,
  realm: Realm,
  id: string | null,
  kind: string,
  actor: string | null = null,
  body = "",
  notify = true,
) {
  const [e] = await tx.$queryRaw<
    { id: string }[]
  >`insert into access_event(realm,request,kind,actor,body) values(${realm},${id}::uuid,${kind},${actor},${body}) on conflict do nothing returning id`;
  if (!e && kind === "setup_failed") return null;
  if (kind === "note") return e.id;
  const daily = (await policy(realm, tx)).digest.includes(kind);
  await tx.$executeRaw`insert into access_delivery(event,audience,due) values(${e.id}::uuid,'owner',case when ${daily} then date_trunc('day',now())+interval '1 day' else now() end)`;
  if (notify && id && !["reply", "blocked", "setup_failed"].includes(kind))
    await tx.$executeRaw`insert into access_delivery(event,audience) values(${e.id}::uuid,'applicant')`;
  return e.id;
}

export type AccessResult = "granted" | "denied" | "restricted" | "setup_failed";

// Only an authenticated first-party business entry may initiate setup. All
// other consumers (including tenant hosts and impersonation) read existing grants.
export async function accessResult(
  realm: Realm,
  subject: string,
  lookup: () => Promise<Identity> = () => clerk(realm).users.getUser(subject),
  canProvision = true,
): Promise<AccessResult> {
  let requestId: string | null = null;
  try {
    const known = await accountAccess(db, realm, subject);
    if (known) {
      if (known.state !== "active") return "restricted";
      if (known.usable) return "granted";
      requestId = known.id;
      // Preserve previously active identities, including removed members.
      // No missing connection can authorize another owner grant.
      if (!canProvision) return "restricted";
      throw Error("No business membership");
    }
    if (!canProvision) return "denied";
    const user = await lookup();
    const email = businessEmail(user);
    if (user.id !== subject || !email) return "denied";
    return await db.$transaction(async (tx): Promise<AccessResult> => {
      const [settings] = await tx.$queryRaw<
        Policy[]
      >`select mode from access_policy where realm=${realm} for share`;
      await lockEmail(tx, realm, email);
      const [r] = await tx.$queryRaw<(Entry & { valid: boolean })[]>`
        select *,expires>clock_timestamp() as valid from access_request
        where realm=${realm} and email=${email} for update`;
      if (r?.subject) {
        if (r.subject !== subject || r.state !== "active") return "restricted";
        return (await accountAccess(tx, realm, subject))?.usable
          ? "granted"
          : "restricted";
      }
      const team =
        user.publicMetadata?.source === "location_invite" ||
        user.publicMetadata?.source === "team_invite";
      if (!admit(settings.mode, r?.state, team, r?.valid)) return "denied";
      if (
        realm === "estio" &&
        (await tx.contact.findUnique({
          where: { clerkUserId: subject },
          select: { id: true },
        }))
      )
        return "denied";
      requestId = r?.id ?? null;
      const grant = await provision(tx, realm, email, user, r);
      await record(
        tx,
        realm,
        grant.id,
        "active",
        subject,
        grant.team
          ? "Team invitation"
          : r
            ? "Invitation accepted"
            : "Open signup",
        false, // The applicant receives confirmation only after the business opens.
      );
      return "granted";
    });
  } catch {
    // The failed transaction is gone. Deduplicate alerts in PostgreSQL, even
    // when several tabs fail at once. A database outage must still deny entry.
    if (canProvision) {
      try {
        await db.$transaction(async (tx) => {
          await record(
            tx,
            realm,
            requestId,
            "setup_failed",
            subject,
            "Review account setup and business membership.",
            false,
          );
        });
      } catch {
        console.error("[Access] Unable to save setup alert", realm);
      }
    }
    return "setup_failed";
  }
}

export async function allowed(
  realm: Realm,
  subject: string,
  lookup?: () => Promise<Identity>,
  canProvision = true,
) {
  return (
    (await accessResult(realm, subject, lookup, canProvision)) === "granted"
  );
}
