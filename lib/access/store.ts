import db from "@/lib/db";
import type { Prisma } from "@prisma/client";
import type { AuthRealm } from "@/lib/auth/auth-realm";
import { createClerkClient } from "@clerk/nextjs/server";
import { getClerkBrandKeys } from "@/lib/auth/clerk-runtime";
import { admit, type State, type modes } from "./policy";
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
  >`insert into access_event(realm,request,kind,actor,body) values(${realm},${id}::uuid,${kind},${actor},${body}) returning id`;
  if (kind === "note") return e.id;
  const daily = (await policy(realm, tx)).digest.includes(kind);
  await tx.$executeRaw`insert into access_delivery(event,audience,due) values(${e.id}::uuid,'owner',case when ${daily} then date_trunc('day',now())+interval '1 day' else now() end)`;
  if (notify && id && !["reply", "blocked"].includes(kind))
    await tx.$executeRaw`insert into access_delivery(event,audience) values(${e.id}::uuid,'applicant')`;
  return e.id;
}
type Identity = {
  id: string;
  primaryEmailAddressId: string | null;
  emailAddresses: {
    id: string;
    emailAddress: string;
    verification: { status: string | null } | null;
  }[];
  firstName: string | null;
  lastName: string | null;
  publicMetadata: Record<string, unknown>;
};
export async function allowed(
  realm: Realm,
  subject: string,
  lookup: () => Promise<Identity> = () => clerk(realm).users.getUser(subject),
) {
  const [known] = await db.$queryRaw<
    Entry[]
  >`select state from access_request where realm=${realm} and subject=${subject}`;
  if (known) return known.state === "active";
  const user = await lookup();
  if (user.id !== subject) return false;
  const primary = user.emailAddresses.find(
    (e) =>
      e.id === user.primaryEmailAddressId &&
      e.verification?.status === "verified",
  );
  if (!primary) return false;
  const email = primary.emailAddress.trim().toLowerCase();
  const source = user.publicMetadata.source;
  const team =
    realm === "estio" ? source === "team_invite" : source === "location_invite";
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`select realm from access_policy where realm=${realm} for share`;
    await tx.$queryRaw`select 1 from pg_advisory_xact_lock(hashtext(${realm + email}))`;
    const [r] = await tx.$queryRaw<
      (Entry & { valid: boolean })[]
    >`select *,expires>now() as valid from access_request where realm=${realm} and email=${email} for update`;
    if (r?.subject) return r.subject === subject && r.state === "active";
    if (!admit((await policy(realm, tx)).mode, r?.state, team, r?.valid))
      return false;
    const [row] = await tx.$queryRaw<
      Entry[]
    >`insert into access_request(realm,email,name,subject,state,verified) values(${realm},${email},${[user.firstName, user.lastName].filter(Boolean).join(" ")},${subject},'active',true)
 on conflict(realm,email) do update set subject=excluded.subject,state='active',verified=true,expires=null,changed=now(),version=access_request.version+1 returning id`;
    await record(
      tx,
      realm,
      row.id,
      "active",
      subject,
      team ? "Team invitation" : r ? "Invitation accepted" : "Open signup",
    );
    return true;
  });
}
