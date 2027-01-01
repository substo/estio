import type { Prisma } from "@prisma/client";
import db from "@/lib/db";
import type { AuthRealm } from "@/lib/auth/auth-realm";
import {
  BillingError,
  command,
  configuration,
  transition,
  type BillingEvent,
  type Plan,
  type Sandbox,
} from "./billing";

type Tx = Prisma.TransactionClient;
export type Business = {
  realm: AuthRealm;
  location: string;
  actor: string;
  subject: string;
};
export type Owner = { internalUserId: string; clerkUserId: string };

async function requireOwner(tx: Tx, owner: Owner) {
  const [row] = await tx.$queryRaw<{ id: string }[]>`
    select u.id from "User" u join access_request a on a.subject=u."clerkId" and a.realm='estio'
    where u.id=${owner.internalUserId} and u."clerkId"=${owner.clerkUserId} and u."authRealm"='estio'
      and u."platformRole"='PLATFORM_ADMIN' and a.state='active' for share of u,a`;
  if (!row) throw new BillingError("Platform administrator access required.");
}

async function requireAdmin(tx: Tx, b: Business) {
  // Recheck both membership edges and account admission under the same lock as the write.
  const [row] = await tx.$queryRaw<{ id: string }[]>`
    select u.id from "User" u
    join access_request a on a.subject=u."clerkId" and a.realm=u."authRealm"::text
    join "_LocationToUser" m on m."B"=u.id
    join "UserLocationRole" r on r."locationId"=m."A" and r."userId"=u.id
    join "Location" l on l.id=m."A" and l."authRealm"=u."authRealm"
    where u.id=${b.actor} and u."clerkId"=${b.subject} and u."authRealm"=${b.realm}::"AuthRealm"
      and l.id=${b.location} and r.role='ADMIN' and a.state='active'
    for share of u,a,m,r,l`;
  if (!row)
    throw new BillingError(
      "Your business access changed. Refresh and try again.",
    );
}

async function sandbox(tx: Tx, realm: AuthRealm, edit = false) {
  const [row] = edit
    ? await tx.$queryRaw<
        Sandbox[]
      >`select * from billing_sandbox where realm=${realm}::"AuthRealm" for update`
    : await tx.$queryRaw<
        Sandbox[]
      >`select * from billing_sandbox where realm=${realm}::"AuthRealm" for share`;
  if (!row) throw new BillingError("Sandbox unavailable.");
  return row;
}
function plans(
  tx: Tx,
  realm: AuthRealm,
  all = false,
  current: string | null = null,
) {
  return tx.$queryRaw<Plan[]>`
    select id,name,amount::text,currency,period_days,trial_days,offered from billing_plan
    where realm=${realm}::"AuthRealm" and (${all} or offered or id=${current}::uuid)
    order by offered desc,created desc,id`;
}

export async function overview(owner: Owner, realm: AuthRealm) {
  return db.$transaction(async (tx) => {
    await requireOwner(tx, owner);
    const settings = await sandbox(tx, realm);
    const offers = await plans(tx, realm, true);
    const events = await tx.$queryRaw<
      (BillingEvent & { business: string | null })[]
    >`
      select e.kind,e.plan,e.revision,e.created,e.ends_at,e.state,l.name as business
      from billing_event e join "Location" l on l.id=e.location_id and l."authRealm"=e.realm
      where e.realm=${realm}::"AuthRealm" order by e.created desc,e.revision desc limit 25`;
    return { settings, offers, events };
  });
}

const stale =
  "The settings or subscription changed. Refresh before continuing.";
export async function configure(owner: Owner, data: FormData) {
  const parsed = configuration.safeParse(Object.fromEntries(data));
  if (!parsed.success)
    throw new BillingError(
      "Check the plan name, currency, decimal places and whole days.",
    );
  const c = parsed.data;
  return db.$transaction(async (tx) => {
    await requireOwner(tx, owner);
    const settings = await sandbox(tx, c.realm, true);
    if (c.version !== settings.version) throw new BillingError(stale);
    let enabled = settings.enabled;
    let id: string | null = null;
    if (c.kind === "create") {
      const [created] = await tx.$queryRaw<{ id: string }[]>`
        insert into billing_plan(realm,name,amount,currency,period_days,trial_days)
        values (${c.realm}::"AuthRealm",${c.name},${c.amount}::numeric,${c.currency},${c.period_days},${c.trial_days}) returning id`;
      id = created.id;
    } else if ("plan" in c) {
      const changed =
        await tx.$executeRaw`update billing_plan set offered=${c.kind === "offer"}
        where realm=${c.realm}::"AuthRealm" and id=${c.plan}::uuid and offered<>${c.kind === "offer"}`;
      if (!changed) throw new BillingError(stale);
      id = c.plan;
    } else {
      enabled = c.kind === "enable";
      if (enabled === settings.enabled) throw new BillingError(stale);
    }
    await tx.$executeRaw`update billing_sandbox set enabled=${enabled},version=version+1 where realm=${c.realm}::"AuthRealm"`;
    await tx.$executeRaw`insert into billing_setting_change(realm,version,actor,kind,plan)
      values(${c.realm}::"AuthRealm",${c.version + 1},${owner.internalUserId},${c.kind},${id}::uuid)`;
  });
}

async function history(tx: Tx, b: Business) {
  const events = await tx.$queryRaw<(BillingEvent & { plan_name: string })[]>`
    select e.kind,e.plan,e.revision,e.state,e.ends_at,e.created,p.name as plan_name
    from billing_event e join billing_plan p on p.realm=e.realm and p.id=e.plan
    where e.realm=${b.realm}::"AuthRealm" and location_id=${b.location}
    order by revision desc limit 20`;
  const [clock] = await tx.$queryRaw<{ now: Date; used: boolean }[]>`
    select clock_timestamp() as now, exists(select 1 from billing_event
      where realm=${b.realm}::"AuthRealm" and location_id=${b.location} and kind='trial') as used`;
  return { events, ...clock };
}

// Serialise even the first checkout, before an event exists. Reads see a coherent history.
async function lockBusiness(tx: Tx, b: Business) {
  await tx.$queryRaw`select 1 from pg_advisory_xact_lock(hashtextextended(${"billing:" + b.location},0))`;
  await requireAdmin(tx, b);
  return sandbox(tx, b.realm);
}

export async function subscription(b: Business) {
  return db.$transaction(async (tx) => {
    const settings = await lockBusiness(tx, b);
    const result = await history(tx, b);
    const offers = settings.enabled
      ? await plans(tx, b.realm, false, result.events[0]?.plan)
      : [];
    return { settings, offers, ...result };
  });
}

export async function checkout(b: Business, data: FormData) {
  const parsed = command.safeParse(Object.fromEntries(data));
  if (!parsed.success)
    throw new BillingError("Invalid checkout. Refresh and try again.");
  const c = parsed.data;
  if (c.realm !== b.realm || c.location !== b.location || c.actor !== b.actor)
    throw new BillingError(
      "The active business or account changed. Refresh and try again.",
    );
  return db.$transaction(async (tx) => {
    const settings = await lockBusiness(tx, b);
    const [existing] = await tx.$queryRaw<
      { matches: boolean; revision: number }[]
    >`
      select (realm=${b.realm}::"AuthRealm" and location_id=${b.location} and actor=${b.actor}
        and kind=${c.kind} and plan=${c.plan}::uuid and settings_version=${c.version}
        and revision=${c.revision + 1}) as matches,revision
      from billing_event where request_id=${c.request}::uuid`;
    if (existing) {
      if (!existing.matches)
        throw new BillingError(
          "This request was already used. Refresh and try again.",
        );
      return { revision: existing.revision, replay: true };
    }
    if (!settings.enabled || c.version !== settings.version)
      throw new BillingError(stale);
    const { events, used, now } = await history(tx, b);
    const current = events[0];
    if ((current?.revision ?? 0) !== c.revision) throw new BillingError(stale);
    const plan = (await plans(tx, b.realm, false, current?.plan)).find(
      (p) => p.id === c.plan,
    );
    if (!plan) throw new BillingError(stale);
    const next = transition(c.kind, plan, current, used, now);
    await tx.$executeRaw`insert into billing_event(realm,location_id,actor,request_id,revision,settings_version,kind,plan,state,ends_at,created)
      values(${b.realm}::"AuthRealm",${b.location},${b.actor},${c.request}::uuid,${c.revision + 1},${c.version},
        ${c.kind},${plan.id}::uuid,${next.state},${next.ends_at},${now})`;
    return { revision: c.revision + 1, replay: false };
  });
}
