import db from "@/lib/db";
import { record, type Realm } from "./store";

export type Progress = {
  id: string;
  membership: boolean;
  failed: boolean;
  setup: boolean;
  reply: boolean;
  accepted: boolean;
  opened_at: Date | null;
  first_result_at: Date | null;
};
export async function progress(ids: string[]) {
  return db.$queryRaw<Progress[]>`
    select r.id,r.opened_at,r.first_result_at,
    exists(select from "User" u join "_LocationToUser" m on m."B"=u.id
      join "Location" l on l.id=m."A" and l."authRealm"=u."authRealm"
      join "UserLocationRole" p on p."locationId"=l.id and p."userId"=u.id
      where u."authRealm"::text=r.realm and u."clerkId"=r.subject and p.role in ('ADMIN','MEMBER')
        and (r.location_id is null or l.id=r.location_id)) membership,
    exists(select from access_event e join access_delivery d on d.event=e.id where e.request=r.id
      and d.failed_at is not null and d.sent is null and d.suppressed is null) failed,
    exists(select from access_event e where e.request=r.id and e.kind='setup_failed'
      and e.created>=r.changed) setup,
    exists(select from access_event e where e.request=r.id and e.kind='reply' and e.created=r.changed) reply,
    exists(select from access_event e join access_delivery d on d.event=e.id where e.request=r.id
      and d.audience='applicant' and d.sent is not null and e.created>=r.changed) accepted
    from access_request r where r.id::text=any(${ids}::text[])`;
}
export type Summary = {
  realm: Realm;
  intent: "owner" | "team";
  approved: number;
  opened: number;
  saved: number;
  eligible: number;
  activated: number;
  observed: number;
  returned: number;
  unclaimed: number;
};
export async function summary(realm: string) {
  return db.$queryRaw<Summary[]>`
    select realm,intent,count(*)::int approved,count(opened_at)::int opened,count(first_result_at)::int saved,
      count(*) filter(where approved_at<=now()-interval '7 days')::int eligible,
      count(*) filter(where approved_at<=now()-interval '7 days' and first_result_at>=approved_at
        and first_result_at<approved_at+interval '7 days')::int activated,
      count(*) filter(where opened_at<=now()-interval '14 days')::int observed,
      count(*) filter(where opened_at<=now()-interval '14 days' and returned_at is not null)::int returned,
      count(*) filter(where subject is null and state in ('invited','expired'))::int unclaimed
    from access_request where intent is not null and approved_at is not null and (${realm}='' or realm=${realm})
    group by realm,intent order by 1,2`;
}
export async function funnel(realm: string) {
  return db.$queryRaw<
    {
      realm: Realm;
      starts: number;
      verified: number;
      referred: number;
      requests: number;
      decisions: number;
      hours: number | null;
      missing: number;
    }[]
  >`
    select p.realm,
      (select coalesce(sum(starts),0)::int from access_verification_daily v where v.realm=p.realm
        and day >= (now() at time zone 'UTC')::date-29) starts,
      (select coalesce(sum(verified),0)::int from access_verification_daily v where v.realm=p.realm
        and day >= (now() at time zone 'UTC')::date-29) verified,
      count(*) filter(where r.applied_at>=(date_trunc('day',now() at time zone 'UTC') at time zone 'UTC')-interval '29 days'
         and nullif(r.details->>'referral','') is not null)::int referred,
      count(*) filter(where r.applied_at>=(date_trunc('day',now() at time zone 'UTC') at time zone 'UTC')-interval '29 days')::int requests,
      count(first_decision)::int decisions,
      round(avg(extract(epoch from first_decision-r.applied_at)/3600))::int hours,
      count(*) filter(where r.state='active' and not exists(
        select from "User" u where u."authRealm"::text=r.realm and u."clerkId"=r.subject and
        (u."platformRole"='PLATFORM_ADMIN' or exists(select from "_LocationToUser" m
         join "Location" l on l.id=m."A" and l."authRealm"=u."authRealm"
         join "UserLocationRole" ur on ur."locationId"=l.id and ur."userId"=u.id
         where m."B"=u.id and ur.role in ('ADMIN','MEMBER') and (r.location_id is null or l.id=r.location_id)))))::int missing
    from access_policy p left join access_request r on r.realm=p.realm
    left join lateral (select min(e.created) first_decision from access_event e where e.request=r.id
      and e.created>=r.applied_at and e.kind in ('invited','waitlisted','question','declined','blocked')) decision on true
    where (${realm}='' or p.realm=${realm}) group by p.realm order by p.realm`;
}

// Persist once per approved identity. Never store customer content or record identifiers.
// Recheck the live membership and decision after the operation, including concurrent removal.
export async function milestone(
  realm: Realm,
  subject: string,
  locationId: string,
  saved: boolean,
) {
  return db.$transaction(async (tx) => {
    const [r] = await tx.$queryRaw<
      { id: string; opened_at: Date | null; first_result_at: Date | null }[]
    >`
      select r.id,r.opened_at,r.first_result_at from access_request r
      join "User" u on u."clerkId"=r.subject and u."authRealm"::text=r.realm
      join "_LocationToUser" m on m."B"=u.id and m."A"=r.location_id
      join "Location" l on l.id=m."A" and l."authRealm"=u."authRealm"
      join "UserLocationRole" p on p."locationId"=l.id and p."userId"=u.id
      where r.realm=${realm} and r.subject=${subject} and r.location_id=${locationId} and r.state='active'
        and r.intent is not null and r.approved_at is not null and p.role in ('ADMIN','MEMBER')
        and (r.opened_at is null or (${saved} and r.first_result_at is null)
         or (r.returned_at is null and now()>=r.opened_at+interval '7 days' and now()<r.opened_at+interval '14 days'))
      for update of r for share of u,p,m,l`;
    if (!r) return;
    await tx.$executeRaw`update access_request set opened_at=coalesce(opened_at,now()),
      first_result_at=case when ${saved} then coalesce(first_result_at,now()) else first_result_at end,
      returned_at=case when now()>=opened_at+interval '7 days' and now()<opened_at+interval '14 days'
        then coalesce(returned_at,now()) else returned_at end where id=${r.id}::uuid`;
    if (!r.opened_at) await record(tx, realm, r.id, "opened");
    if (saved && !r.first_result_at)
      await record(tx, realm, r.id, "first_result", null, "", false);
  });
}
