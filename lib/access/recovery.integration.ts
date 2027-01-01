import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import * as crypto from "node:crypto";
import ts from "typescript";
import * as ses from "@aws-sdk/client-sesv2";
import db from "@/lib/db";
import * as store from "./store";
import * as policy from "./policy";
import * as launch from "./launch";
import * as team from "./team-review";
import * as provision from "./provision";
import * as application from "./application";

function load<T>(name: string, deps: Record<string, unknown>): T {
  const exports = {};
  const code = ts.transpileModule(readFileSync("lib/access/" + name + ".ts", "utf8"), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
    },
  }).outputText;
  runInNewContext(code, {
    exports,
    process,
    AbortSignal,
    require: (key: string) => {
      assert.ok(key in deps, key);
      return deps[key];
    },
  });
  return exports as T;
}

test("isolated signup, read-only status, replies, invitation retries and mail suppression", async (t) => {
  assert.match(process.env.DATABASE_URL || "", /host=\/tmp\/accesspg\./);
  assert.equal(process.env.NODE_ENV, "test");
  t.after(async () => {
    await db.$disconnect();
  });
  Object.assign(process.env, {
    ACCESS_SES_REGION: "eu-west-1",
    ACCESS_SES_KEY_ID: "fixture",
    ACCESS_SES_SECRET: "fixture",
    ACCESS_OWNER_EMAIL: "test@example.org",
  });
  const emails: { to: string; text: string }[] = [];
  const invites: {
    emailAddress: string;
    redirectUrl: string;
    notify: boolean;
    publicMetadata: Record<string, string>;
  }[] = [];
  let failure = false;
  t.mock.method(ses.SESv2Client.prototype, "send", async (cmd: ses.SendEmailCommand) => {
    if (failure) throw Error("offline");
    const { Destination, Content } = cmd.input;
    emails.push({
      to: Destination!.ToAddresses![0],
      text: Content!.Simple!.Body!.Text!.Data!,
    });
    return { MessageId: "accepted" };
  });
  const clerk = () => ({
    users: {
      getUserList: async ({ emailAddress: [email] }: { emailAddress: string[] }) => ({
        data: email.startsWith("existing")
          ? [
              {
                id: "user",
                primaryEmailAddressId: "a",
                emailAddresses: [
                  { id: "a", emailAddress: email, verification: { status: "verified" } },
                ],
              },
            ]
          : [],
      }),
    },
    invitations: {
      createInvitation: async (input: (typeof invites)[number]) => {
        invites.push(input);
        if (input.emailAddress.startsWith("interrupted")) throw Error("Server response lost");
        return { id: "invitation" };
      },
      getInvitationList: async () => ({
        data: invites.map((i) => ({ ...i, id: "already-accepted" })),
      }),
    },
  });
  const deps = {
    "@/lib/db": db,
    "node:crypto": crypto,
    "@aws-sdk/client-sesv2": ses,
    "./policy": policy,
    "./application": application,
    "./team-review": team,
    "./store": { ...store, clerk },
    "./provision": provision,
  };
  const mail = load<typeof import("./mail")>("mail", deps);
  const { handleRequest } = load<typeof import("./recovery")>("recovery", {
    ...deps,
    "./mail": mail,
    "./launch": launch,
  });
  const applications = () => db.$queryRaw<
    { realm: string; goal: string; consent: boolean; ref: string }[]
  >`
   select realm,details->>'goal' goal,m.request is not null consent,details->>'referral' ref
   from access_request r left join access_marketing m on m.request=r.id
   where applied_at is not null and verified order by realm`;
  const submit = (
    email: string,
    fields: Record<string, string>,
    realm: store.Realm = "estio",
  ) => {
    const form = new FormData();
    form.set("email", email);
    for (const [key, value] of Object.entries(fields)) form.set(key, value);
    return handleRequest(realm, form);
  };
  const issue = async (
    email: string,
    fields: Record<string, string>,
    realm: store.Realm = "estio",
  ) => {
    const before = emails.length;
    assert.equal(await submit(email, fields, realm), "sent");
    assert.equal(emails.length, before + 1);
    const msg = emails.at(-1)!;
    assert.equal(msg.to, email);
    assert.ok(msg.text.includes(mail.site(realm) + "/support"));
    const code = msg.text.match(/code is ([a-f0-9]+)/)?.[1];
    assert.ok(code);
    return code;
  };
  const verify = async (email: string, purpose: string, realm: store.Realm = "estio") => {
    const code = await issue(email, { purpose }, realm);
    const result = await submit(email, { purpose, code }, realm);
    assert.ok(typeof result === "object", String(result));
    return result;
  };
  const get = async (email: string) =>
    (
      await db.$queryRaw<
        store.Entry[]
      >`select * from access_request where email=${email} and realm='estio'`
    )[0];
  const decide = async (email: string, kind: string, body = "") =>
    db.$transaction(async (tx) => {
      const [r] = await tx.$queryRaw<
        store.Entry[]
      >`update access_request set state=${kind},changed=now(),version=version+1 where realm='estio' and email=${email} returning *`;
      return store.record(tx, "estio", r.id, kind, "owner", body);
    });
  const newInvite = async (email: string) =>
    db.$transaction(async (tx) => {
      const [r] = await tx.$queryRaw<
        store.Entry[]
      >`insert into access_request(realm,email,state,intent,approved_at,expires)
     values('estio',${email},'invited','owner',now(),now()+interval '3 days') returning *`;
      await store.record(tx, "estio", r.id, "invited", "owner");
      return r;
    });

  const email = "apply@example.org";
  const fields = { name: "Applicant", goal: "contact", ref: "friend_1", consent: "yes" };
  failure = true;
  assert.match(String(await submit(email, fields)), /couldn’t send/);
  failure = false;
  const code = await issue(email, fields);
  const before = emails.length;
  assert.equal(await submit(email, fields), "sent");
  assert.equal(emails.length, before);
  assert.match(String(await submit(email, { purpose: "reply", code })), /Check the code/);
  assert.match(
    String(await submit(email, { name: "Other", code }, "substo")),
    /Check the code/,
  );
  assert.equal(await submit(email, { ...fields, code: code.toUpperCase() }), "done");
  assert.match(String(await submit(email, { ...fields, code })), /Check the code/);
  const second = { name: "Other", goal: "idea", ref: "https://bad.invalid/" };
  const other = await issue(email, second, "substo");
  assert.equal(await submit(email, { ...second, code: other }, "substo"), "done");
  assert.deepEqual(await applications(), [
    { realm: "estio", goal: "contact", consent: true, ref: "friend_1" },
    { realm: "substo", goal: "idea", consent: false, ref: "" },
  ]);
  assert.deepEqual(
    await db.$queryRaw`select realm,starts,verified from access_verification_daily order by realm`,
    [
      { realm: "estio", starts: 1, verified: 1 },
      { realm: "substo", starts: 1, verified: 1 },
    ],
  );
  await mail.sweep();
  assert.ok(
    emails.some((m) => m.to === email && m.text.includes("https://substo.com/sign-up/status")),
  );
  const applicationRow = await get(email);
  await decide(email, "question", "First question");
  await decide(email, "question", "Current question");
  await db.$transaction((tx) =>
    store.record(tx, "estio", applicationRow.id, "note", "owner", "PRIVATE NOTE"),
  );
  const original = await get(email);
  const status = await verify(email, "status");
  assert.equal(status.state, "question");
  assert.equal(status.proof, undefined);
  assert.equal(status.question, undefined);
  assert.deepEqual(await get(email), original);
  const reply = await verify(email, "reply");
  assert.equal(reply.question, "Current question");
  assert.ok(reply.proof);
  assert.ok(!JSON.stringify(reply).includes("PRIVATE"));
  const answer = {
    purpose: "reply",
    action: "answer",
    answer: "My answer",
    proof: reply.proof,
  };
  assert.match(String(await submit(email, { ...answer, answer: " " })), /Enter your answer/);
  const both = await Promise.all([submit(email, answer), submit(email, answer)]);
  assert.equal(both.filter((v) => v === "done").length, 1);
  const pending = await get(email);
  assert.equal(pending.state, "pending");
  assert.deepEqual(pending.details, applicationRow.details);
  assert.equal(pending.name, applicationRow.name);
  const events = await db.$queryRaw<
    { body: string }[]
  >`select body from access_event where request=${pending.id}::uuid and kind='reply'`;
  assert.deepEqual(events, [{ body: "My answer" }]);
  const marker = emails.length;
  assert.equal((await mail.sweep()).failed, 0);
  assert.ok(
    !emails
      .slice(marker)
      .some((m) => m.text.includes("question") || m.text.includes("PRIVATE")),
  );
  const [suppressed] = await db.$queryRaw<
    { n: number }[]
  >`select count(*)::int n from access_event e join access_delivery d on e.id=d.event where e.kind='question' and d.sent is null and d.suppressed is not null`;
  assert.equal(suppressed.n, 4);
  assert.equal((await applications()).length, 2);

  const invited = "invite@example.org";
  const grant = await newInvite(invited);
  assert.equal((await mail.sweep()).failed, 0);
  assert.equal(invites.length, 1);
  assert.equal(invites[0].notify, true);
  assert.equal(invites[0].redirectUrl, "https://estio.co/sign-up");
  const recovery = await verify(invited, "status");
  assert.ok(recovery.proof);
  assert.equal(invites.length, 1);
  const resend = { purpose: "status", proof: recovery.proof, action: "resend" };
  assert.equal(await submit(invited, { ...resend, action: "" }), "Unavailable");
  assert.equal(((await submit(invited, resend)) as application.Outcome).state, "queued");
  assert.equal(((await submit(invited, resend)) as application.Outcome).state, "changed");
  assert.equal((await mail.sweep()).failed, 0);
  assert.equal(invites.length, 2);
  const same = await get(invited);
  assert.equal(same.version, grant.version);
  assert.equal(same.expires?.getTime(), grant.expires?.getTime());
  assert.equal(same.approved_at?.getTime(), grant.approved_at?.getTime());
  const stale = await verify(invited, "status");
  await decide(invited, "declined");
  assert.equal(
    ((await submit(invited, { ...resend, proof: stale.proof! })) as application.Outcome).state,
    "changed",
  );
  await mail.sweep();
  assert.equal(invites.length, 2);

  const existing = "existing@example.org";
  await newInvite(existing);
  failure = true;
  assert.equal((await mail.sweep()).failed, 2);
  const [failed] = await db.$queryRaw<
    { n: number }[]
  >`select count(*)::int n from access_delivery where failed_at is not null and sent is null and suppressed is null`;
  assert.equal(failed.n, 2);
  failure = false;
  await db.$executeRaw`update access_delivery set due=now() where failed_at is not null`;
  assert.equal((await mail.sweep()).failed, 0);
  assert.ok(
    emails.some((m) => m.to === existing && m.text.includes("https://estio.co/sign-in")),
  );
  assert.equal(invites.length, 2);

  const repeat = "repeat@example.org";
  await db.$executeRaw`insert into access_request(realm,email,state,name) values('estio',${repeat},'expired','Original')`;
  const expiredCode = await issue(repeat, fields);
  const repeatResult = await submit(repeat, { ...fields, code: expiredCode });
  assert.equal((repeatResult as application.Outcome).state, "expired");
  assert.equal((await get(repeat)).name, "Original");
  assert.equal((await applications()).length, 2);

  const staleReply = "stale-reply@example.org";
  await db.$executeRaw`insert into access_request(realm,email,state) values('estio',${staleReply},'pending')`;
  await decide(staleReply, "question", "Question one");
  assert.equal((await mail.sweep()).failed, 0);
  assert.ok(
    emails.some(
      (m) =>
        m.to === staleReply &&
        m.text.includes("https://estio.co/sign-up/reply") &&
        !m.text.includes("Question one"),
    ),
  );
  const older = await verify(staleReply, "reply");
  await decide(staleReply, "question", "Question two");
  assert.equal(
    ((await submit(staleReply, { ...answer, proof: older.proof! })) as application.Outcome)
      .state,
    "changed",
  );
  assert.equal((await get(staleReply)).state, "question");
  const latest = await verify(staleReply, "reply");
  assert.equal(latest.question, "Question two");
  await decide(staleReply, "declined");
  assert.equal(
    ((await submit(staleReply, { ...answer, proof: latest.proof! })) as application.Outcome)
      .state,
    "changed",
  );
  assert.equal((await get(staleReply)).state, "declined");
  await mail.sweep();

  const paused = "paused@example.org";
  await newInvite(paused);
  const resume = await verify(paused, "status");
  await db.$executeRaw`update access_policy set mode='closed' where realm='estio'`;
  assert.equal(
    ((await submit(paused, { ...resend, proof: resume.proof! })) as application.Outcome).state,
    "unavailable",
  );
  assert.equal((await verify(paused, "status")).state, "unavailable");
  assert.equal((await mail.sweep()).failed, 0);
  assert.equal(invites.length, 2);
  await db.$executeRaw`update access_policy set mode='approval' where realm='estio'`;
  await db.$executeRaw`update access_request set expires=now()-interval '1 second' where email=${paused}`;
  assert.equal((await verify(paused, "status")).state, "expired");
  assert.equal((await get(paused)).state, "invited");
  await mail.sweep();
  assert.equal((await get(paused)).state, "expired");
  assert.equal(invites.length, 2);

  const teammate = "teammate@example.org";
  await db.$executeRaw`insert into "Location"(id,name,"authRealm") values ('office','Example Office','estio')`;
  await db.$executeRaw`insert into "_LocationToUser" ("A","B") values ('office','a')`;
  await db.$executeRaw`insert into "UserLocationRole" (id,"userId","locationId",role) values ('owner','a','office','ADMIN')`;
  await db.$executeRaw`insert into "LocationInvitation"(id,"authRealm",email,status,"locationId",role,"invitedById","updatedAt")
   values ('team','estio',${teammate},'PENDING','office','MEMBER','a',now())`;
  const [choice] = await team.teamChoices("estio", teammate);
  const teamRequest = await newInvite(teammate);
  await db.$executeRaw`update access_request set intent='team',team_id='team',team_role='MEMBER',team_revision=${choice.id} where id=${teamRequest.id}::uuid`;
  const granted = await verify(teammate, "status");
  assert.ok(granted.proof);
  assert.equal(granted.team?.name, "Example Office");
  assert.equal(granted.team?.role, "MEMBER");
  await db.$executeRaw`update "LocationInvitation" set role='ADMIN' where id='team'`;
  assert.equal(
    ((await submit(teammate, { ...resend, proof: granted.proof! })) as application.Outcome)
      .state,
    "unavailable",
  );
  await db.$executeRaw`update "LocationInvitation" set status='REVOKED' where id='team'`;
  assert.equal((await verify(teammate, "status")).state, "unavailable");
  assert.equal((await mail.sweep()).failed, 0);
  assert.equal(invites.length, 2);

  const interrupted = "interrupted@example.org";
  await newInvite(interrupted);
  assert.equal((await mail.sweep()).failed, 1);
  assert.equal((await get(interrupted)).invitation, null);
  await db.$executeRaw`update access_delivery set due=now() where failed_at is not null and sent is null`;
  assert.equal((await mail.sweep()).failed, 0);
  assert.equal((await get(interrupted)).invitation, "already-accepted");
  assert.equal(invites.filter((i) => i.emailAddress === interrupted).length, 1);
  const withdrawn = "withdrawn@example.org";
  await newInvite(withdrawn);
  await decide(withdrawn, "declined");
  failure = true;
  assert.equal((await mail.sweep()).failed, 2);
  failure = false;
  await db.$executeRaw`update access_delivery set due=now() where failed_at is not null and sent is null`;
  await mail.sweep();
  assert.equal(invites.filter((i) => i.emailAddress === withdrawn).length, 0);

  const delayed = "late@example.org";
  const old = await issue(delayed, { purpose: "status" });
  await db.$executeRaw`update access_challenge set created=now()-interval '61 seconds' where email=${delayed}`;
  const fresh = await issue(delayed, { purpose: "status" });
  assert.match(
    String(await submit(delayed, { purpose: "status", code: old })),
    /Check the code/,
  );
  await db.$executeRaw`update access_challenge set created=now()-interval '16 minutes' where email=${delayed}`;
  assert.match(
    String(await submit(delayed, { purpose: "status", code: fresh })),
    /Check the code/,
  );
  assert.equal((await verify(delayed, "status")).state, "missing");
  assert.equal(await get(delayed), undefined);
  await db.$transaction(async (tx) => {
    await store.record(
      tx,
      "estio",
      null,
      "setup_failed",
      "unlinked",
      "Review account setup",
      false,
    );
    await store.record(
      tx,
      "estio",
      null,
      "setup_failed",
      "unlinked",
      "Review account setup",
      false,
    );
  });
  assert.deepEqual({ ...(await mail.sweep()) }, { checked: 1, failed: 0 });
  assert.equal(emails.at(-1)?.to, "test@example.org");
  assert.ok(emails.at(-1)?.text.includes("Account setup failed"));
});
