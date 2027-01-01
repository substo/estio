import { test } from "node:test";
import assert from "node:assert/strict";
import { SESv2Client, type SendEmailCommand } from "@aws-sdk/client-sesv2";
import db from "@/lib/db";
import { allowed, record, type Entry, type Realm } from "./store";
import { sweep } from "./mail";
import {
  launchSettings,
  onApplication,
  onVerificationStart,
  sandbox,
  simulate,
  unsubscribe,
} from "./launch";
import { milestone, summary, funnel, progress } from "./reporting";
import { inviteMember } from "./team-invitations";

async function apply(realm: Realm, email: string, consent: boolean, referral = "") {
  const [r] = await db.$queryRaw<
    Entry[]
  >`insert into access_request(realm,email,state,verified)
    values(${realm},${email},'pending',true) returning *`;
  await db.$transaction(async (tx) => {
    await record(tx, realm, r.id, "pending");
    await onApplication(tx, r.id, consent, referral);
  });
  const [row] = await db.$queryRaw<
    Entry[]
  >`select * from access_request where id=${r.id}::uuid`;
  return row;
}
async function claim(r: Entry, id: string) {
  assert.equal(
    await allowed(r.realm, id, async () => ({
      id,
      primaryEmailAddressId: "email",
      emailAddresses: [
        { emailAddress: r.email, id: "email", verification: { status: "verified" } },
      ],
      firstName: "Test",
      lastName: "Owner",
      publicMetadata: { source: "beta" },
    })),
    true,
  );
  const [granted] = await db.$queryRaw<
    Entry[]
  >`select * from access_request where id=${r.id}::uuid`;
  return granted.location_id!;
}

test("launch sandbox, same-app consent, first result, observed cohorts and team review", async (t) => {
  assert.match(process.env.DATABASE_URL || "", /host=\/tmp\/accesspg\./);
  assert.equal(process.env.NODE_ENV, "test");
  t.after(() => db.$disconnect());
  delete process.env.ACCESS_LAUNCH_SANDBOX;
  assert.equal(sandbox(), false);
  const messages: string[] = [];
  Object.assign(process.env, {
    ACCESS_SES_REGION: "eu-west-1",
    ACCESS_SES_KEY_ID: "fixture",
    ACCESS_SES_SECRET: "fixture",
    ACCESS_OWNER_EMAIL: "test@example.org",
  });
  t.mock.method(SESv2Client.prototype, "send", async (cmd: SendEmailCommand) => {
    messages.push(cmd.input.Content?.Simple?.Body?.Text?.Data || "");
    return { MessageId: "fixture" };
  });
  for (const realm of ["estio", "substo"] as const) {
    const other = realm === "estio" ? "substo" : "estio";
    assert.equal((await launchSettings(db, realm)).automatic, false);
    await onVerificationStart(realm);
    await db.$executeRaw`update access_launch set automatic=true,marketing=true,rewards=true where realm=${realm}`;
    delete process.env.ACCESS_LAUNCH_SANDBOX;
    assert.equal((await apply(realm, "manual@example.org", false)).state, "pending");
    process.env.ACCESS_LAUNCH_SANDBOX = "isolated";
    const sponsor = await apply(realm, "sponsor@example.org", false);
    assert.equal(sponsor.state, "invited");
    const location = await claim(sponsor, "sponsor_" + realm);
    await milestone(realm, "sponsor_" + realm, location, false);
    const [partner] = await db.$queryRaw<
      { code: string }[]
    >`insert into access_partner(request) values(${sponsor.id}::uuid) returning code`;
    const r = await apply(realm, "owner@example.org", true, partner.code);
    const subject = "owner_" + realm;
    const target = await claim(r, subject);
    const run = () => db.$transaction((tx) => simulate(tx, realm));
    await milestone(other, subject, target, true);
    await milestone(realm, subject, location, true);
    assert.equal((await progress([r.id]))[0].opened_at, null);
    const readyMail = () => db.$queryRaw<{ kind: string }[]>`
      select e.kind from access_event e join access_delivery d on d.event=e.id
      where e.request=${r.id}::uuid and d.audience='applicant' and e.kind in ('active','opened')`;
    assert.deepEqual(await readyMail(), []);
    await Promise.all([
      milestone(realm, subject, target, false),
      milestone(realm, subject, target, false),
    ]);
    assert.deepEqual(await readyMail(), [{ kind: "opened" }]);
    await run();
    const [m] = await db.$queryRaw<
      { token: string }[]
    >`select token from access_marketing where request=${r.id}::uuid`;
    await unsubscribe(other, m.token);
    await Promise.all([
      milestone(realm, subject, target, true),
      milestone(realm, subject, target, true),
    ]);
    await run();
    await run();
    const [counts] = await db.$queryRaw<{ n: number; steps: number; results: number }[]>`select
      (select count(*)::int from access_reward where request=${r.id}::uuid and qualified_at is not null) n,
      (select count(*)::int from access_marketing_preview where request=${r.id}::uuid) steps,
      (select count(*)::int from access_event where request=${r.id}::uuid and kind='first_result') results`;
    assert.deepEqual(counts, { n: 1, steps: 2, results: 1 });
    await unsubscribe(realm, m.token);
    await unsubscribe(realm, m.token);
    await run();
    assert.equal(
      (
        (await db.$queryRaw`select * from access_marketing_preview where request=${r.id}::uuid`) as unknown[]
      ).length,
      0,
    );
    assert.equal((await summary(realm))[0].eligible, 0);
    await db.$executeRaw`update access_request set approved_at=now()-interval '16 days',opened_at=now()-interval '10 days',
      first_result_at=now()-interval '10 days' where id=${r.id}::uuid`;
    await milestone(realm, subject, target, false);
    await db.$executeRaw`update access_request set opened_at=now()-interval '15 days',returned_at=now()-interval '5 days'
      where id=${r.id}::uuid and returned_at is not null`;
    await db.$executeRaw`update access_request set approved_at=now()-interval '8 days' where id=${sponsor.id}::uuid`;
    const [cohort] = await summary(realm);
    assert.deepEqual(
      [cohort.activated, cohort.eligible, cohort.observed, cohort.returned],
      [1, 2, 1, 1],
    );
    assert.equal((await funnel(realm))[0].starts, 1);
    await db.$executeRaw`update access_request set state='suspended' where id=${sponsor.id}::uuid`;
    await milestone(realm, "sponsor_" + realm, location, true);
    assert.equal((await progress([sponsor.id]))[0].first_result_at, null);
    const owner = await db.user.findUniqueOrThrow({
      where: { clerkId: subject },
      select: { id: true },
    });
    const actor = { userId: owner.id, locationId: target, role: "ADMIN" as const };
    assert.ok(
      (
        await inviteMember(
          db,
          realm,
          actor,
          { email: "manual@example.org", role: "MEMBER" },
          async () => null,
        )
      ).ok,
    );
    // Retain two success messages. Suppress the suspended account and send only to the current member.
    const before = messages.length;
    await db.$executeRaw`delete from access_delivery where event in (select id from access_event where kind not in ('team_review','opened'))`;
    assert.equal((await sweep()).failed, 0);
    assert.equal(
      messages
        .slice(before)
        .filter((text) => text.includes("Sign in to return to your business.")).length,
      1,
    );

    assert.ok(
      messages.some(
        (text) =>
          text.includes("Review team invitation") && text.includes("?realm=" + realm + "&id="),
      ),
    );
    await db.$executeRaw`insert into "LocationInvitation"(id,"authRealm","locationId",email,role,status)
      values(${"history_" + realm},${realm}::"AuthRealm",${target},'past@example.org','ADMIN','REVOKED')`;
    assert.equal((await apply(realm, "past@example.org", false)).state, "pending");
  }
});
