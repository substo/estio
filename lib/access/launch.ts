import db from "@/lib/db";
import { record, type Entry, type Realm, type Tx } from "./store";
import { hasPendingTeam } from "./team-review";

// No live path to the sandbox. Never use a public deployment flag.
export function sandbox() {
  return (
    process.env.NODE_ENV !== "production" && process.env.ACCESS_LAUNCH_SANDBOX === "isolated"
  );
}
export async function onVerificationStart(realm: Realm) {
  await db.$executeRaw`insert into access_verification_daily(realm) values(${realm})
    on conflict(realm,day) do update set starts=access_verification_daily.starts+1`;
}
export type Launch = {
  realm: Realm;
  automatic: boolean;
  marketing: boolean;
  rewards: boolean;
  revision: number;
};
export async function launchSettings(tx: Tx, realm: Realm) {
  const [settings] = await tx.$queryRaw<
    Launch[]
  >`select * from access_launch where realm=${realm} for share`;
  return settings;
}
// Called under the policy and email locks only on the first successful verification.
export async function onApplication(
  tx: Tx,
  requestId: string,
  consent: boolean,
  referral: string,
): Promise<void> {
  const [r] = await tx.$queryRaw<Entry[]>`update access_request set applied_at=now()
    where id=${requestId}::uuid and applied_at is null and verified and state='pending'
    and version=1 and subject is null and intent is null returning *`;
  if (!r) return;
  if (consent)
    await tx.$executeRaw`insert into access_marketing(request,consent_version)
    values(${r.id}::uuid,'signup-v1') on conflict do nothing`;
  if (!sandbox()) return;
  const settings = await launchSettings(tx, r.realm);
  if (settings.rewards && /^[a-f0-9]{32}$/.test(referral)) {
    await tx.$executeRaw`insert into access_reward(request,sponsor)
      select ${r.id}::uuid,a.id from access_partner p join access_request a on a.id=p.request
      where p.code=${referral} and a.realm=${r.realm} and a.email<>${r.email}
        and a.state='active' and a.intent='owner' and a.opened_at is not null on conflict do nothing`;
  }
  if (!settings.automatic || (await hasPendingTeam(tx, r.realm, r.email))) return;
  // No invitation history, provisioned user, existing restriction, or previous decision can be overridden.
  const admitted =
    await tx.$executeRaw`update access_request set state='invited', intent='owner',
      approved_at=now(),changed=now(),expires=now()+interval '7 days',version=version+1
    where id=${r.id}::uuid and exists(select from access_policy where realm=${r.realm} and mode='approval')
    and not exists(select from "User" where "authRealm"::text=${r.realm} and lower(trim(email))=${r.email})
    and not exists(select from "LocationInvitation" where "authRealm"::text=${r.realm} and lower(trim(email))=${r.email})
    and not exists(select from access_event where request=${r.id}::uuid and kind<>'pending')`;
  if (admitted)
    await record(tx, r.realm, r.id, "invited", null, "Automatic approval in isolated sandbox");
}
export async function unsubscribe(realm: Realm, token: string) {
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(token)) return;
  await db.$transaction(async (tx) => {
    const [row] = await tx.$queryRaw<
      { request: string }[]
    >`update access_marketing m set stopped_at=coalesce(stopped_at,now())
      from access_request r where r.id=m.request and r.realm=${realm} and m.token=${token}::uuid returning m.request`;
    if (row)
      await tx.$executeRaw`delete from access_marketing_preview where request=${row.request}::uuid`;
  });
}
export async function simulate(tx: Tx, realm: Realm) {
  if (!sandbox()) throw Error("Isolated sandbox required");
  const s = await launchSettings(tx, realm);
  if (s.marketing) {
    // Lock consent through enqueue. Unsubscribe serializes with this query and removes outstanding previews.
    await tx.$executeRaw`with eligible as (
        select m.request,r.first_result_at from access_marketing m join access_request r on r.id=m.request
        where r.realm=${realm} and m.stopped_at is null and r.state='active' and r.intent='owner'
          and r.opened_at is not null for update of m)
      insert into access_marketing_preview(request,stage)
      select request,case when first_result_at is null then 'welcome' else 'next_step' end from eligible
      on conflict do nothing`;
  }
  if (s.rewards) {
    await tx.$executeRaw`update access_reward w set qualified_at=now()
    from access_request r,access_request sponsor
    where w.request=r.id and w.sponsor=sponsor.id and w.qualified_at is null
      and r.realm=${realm} and sponsor.realm=r.realm and sponsor.state='active' and r.state='active'
      and r.intent='owner' and sponsor.intent='owner' and sponsor.subject<>r.subject
      and sponsor.location_id<>r.location_id and r.first_result_at is not null`;
  }
}
export function journeyCopy(realm: Realm, stage: string) {
  const first = stage === "welcome";
  const name = realm === "estio" ? "Estio" : "Substo";
  const task =
    realm === "estio"
      ? first
        ? "Save an enquiry and choose the next call date."
        : "Review your upcoming follow-ups with your team."
      : first
        ? "Write down one idea and save it in Content."
        : "Open your saved idea and write the opening line.";
  return {
    subject: name + (first ? " · Get started" : " · Pick up where you left off"),
    task,
    path: realm === "estio" ? "/admin/contacts" : "/studio/content",
  };
}
