import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import db from "@/lib/db";
import { clerk, record, type Entry, type Realm, type Tx } from "./store";
import { accountAccess, businessEmail } from "./provision";
import { validApproval, approvedTeam, currentTeams } from "./team-review";
import { appName, receipt } from "./application";
import { eventNames } from "./policy";
export const site = (realm: Realm) =>
  realm === "estio" ? "https://estio.co" : "https://substo.com";
export const review = "https://estio.co/platform/access";
export const accessSender = {
  estio: "Estio <notifications@estio.co>",
  substo: "Substo <notifications@substo.com>",
} satisfies Record<Realm, string>;

export const mailConfig = () => ({
  region: process.env.ACCESS_SES_REGION?.trim(),
  owner: process.env.ACCESS_OWNER_EMAIL?.trim().toLowerCase(),
});

export function ready() {
  const { region, owner } = mailConfig();
  return Boolean(
    region && owner && process.env.ACCESS_SES_KEY_ID && process.env.ACCESS_SES_SECRET,
  );
}

let ses: SESv2Client | undefined;

export async function send(realm: Realm, to: string, subject: string, text: string) {
  const { region } = mailConfig();
  const accessKeyId = process.env.ACCESS_SES_KEY_ID;
  const secretAccessKey = process.env.ACCESS_SES_SECRET;
  if (!region || !accessKeyId || !secretAccessKey) throw Error("Access email unavailable");
  ses ??= new SESv2Client({
    region,
    maxAttempts: 1,
    credentials: { accessKeyId, secretAccessKey },
  });
  const response = await ses.send(
    new SendEmailCommand({
      FromEmailAddress: accessSender[realm],
      Destination: { ToAddresses: [to] },
      Content: {
        Simple: {
          Subject: { Data: subject, Charset: "UTF-8" },
          Body: { Text: { Data: text, Charset: "UTF-8" } },
        },
      },
    }),
    { abortSignal: AbortSignal.timeout(8000) },
  );
  if (!response.MessageId) throw Error("SES did not accept the email");
}

type Job = {
  event: string;
  request: string | null;
  audience: "sessions" | "applicant" | "owner";
  realm: Realm;
  kind: string;
  body: string;
  actor: string | null;
  attempts: number;
};
type Current = Entry & { current: boolean; valid: boolean; mode: string };

async function latest(tx: Tx, j: Job) {
  const [r] = await tx.$queryRaw<Current[]>`
    select r.*,p.mode,r.expires>clock_timestamp() as valid,
      case when e.kind='invitation_resend' then e.request_version=r.version
           when e.kind in ('opened','first_result') then e.created>=r.changed
           else e.created=r.changed end as current
    from access_request r join access_event e on e.request=r.id and e.realm=r.realm
    join access_policy p on p.realm=r.realm
    where e.id=${j.event}::uuid and r.realm=${j.realm} for update of r for share of p`;
  return r;
}

const messages: Record<string, [string, string]> = {
  waitlisted: [
    "You’re on the waiting list",
    "We’ll contact you when a place opens. You don’t need to apply again.",
  ],
  declined: [
    "Your access request",
    "We can’t offer access at this time. Contact support if you have a question.",
  ],
  expired: ["Your invitation expired", "Contact support to request a new invitation."],
  question: [
    "Please reply to a question",
    "Verify your email to read the question and send your answer.",
  ],
  suspended: ["Access suspended", "Contact support if you need help with your account."],
  revoked: [
    "Access withdrawn",
    "You can no longer use this account. Contact support if you need help.",
  ],
  restored: ["Access restored", "Sign in to return to your account."],
  opened: ["Your account is ready", "Sign in to return to your business."],
};

async function applicable(tx: Tx, j: Job, r: Current) {
  if (j.kind === "opened" || j.kind === "first_result") {
    if (!r.current || r.state !== "active" || !r.subject || !r.location_id) return false;
    const [membership] = await tx.$queryRaw<{ present: number }[]>`
      select 1 as present from "User" u join "_LocationToUser" m on m."B"=u.id
      join "Location" l on l.id=m."A" and l."authRealm"=u."authRealm"
      join "UserLocationRole" p on p."locationId"=l.id and p."userId"=u.id
      where u."authRealm"::text=${r.realm} and u."clerkId"=${r.subject}
        and l.id=${r.location_id} and p.role in ('ADMIN','MEMBER') for share of u,m,l,p`;
    return Boolean(membership);
  }
  const expected =
    (
      { reply: "pending", restored: "active", invitation_resend: "invited" } as Record<
        string,
        string
      >
    )[j.kind] ?? j.kind;
  if (!r.current || r.state !== expected) return false;
  if (expected === "invited")
    return !r.subject && r.mode !== "closed" && r.valid && (await validApproval(tx, r));
  if (expected === "active")
    return Boolean(r.subject && (await accountAccess(tx, r.realm, r.subject))?.usable);
  return true;
}

async function notifyApplicant(tx: Tx, j: Job, r: Current) {
  const { realm, email } = r;
  const name = appName[realm];
  const origin = site(realm);
  let copy = messages[j.kind];
  let path = "/sign-up/status";
  let label = "Check your request";
  if (j.kind === "pending") copy = ["Request received", receipt(realm)];
  if (j.kind === "question") {
    path = "/sign-up/reply";
    label = "Reply to the question";
  }
  if (r.state === "active" || r.state === "invited") {
    path = "/sign-in";
    label = "Sign in";
  }
  if (r.state === "invited") {
    const client = clerk(realm);
    const existing = await client.users.getUserList({ emailAddress: [email], limit: 2 });
    const team = r.intent === "team" ? await approvedTeam(tx, r) : null;
    if (r.intent === "team" && !team) return false;
    const invitation = team
      ? `Join ${team.name} as ${team.role === "ADMIN" ? "an administrator" : "a member"}.`
      : "Your request has been approved.";
    const expires = r.expires!;
    const days = Math.ceil((expires.getTime() - Date.now()) / 86400000);
    if (days <= 0) return false;
    if (!existing.data.length) {
      // A retry after an interrupted response must not issue another ticket.
      const previous =
        j.attempts > 1
          ? (
              await client.invitations.getInvitationList({
                status: "pending",
                query: email,
                limit: 100,
              })
            ).data.find(
              (i) =>
                i.emailAddress.toLowerCase() === email &&
                i.publicMetadata?.delivery === j.event &&
                i.publicMetadata.request === r.id,
            )
          : null;
      const invite =
        previous ??
        (await client.invitations.createInvitation({
          emailAddress: email,
          redirectUrl: origin + "/sign-up",
          expiresInDays: Math.min(7, days),
          notify: true,
          ignoreExisting: true,
          publicMetadata: {
            source: "beta",
            request: r.id,
            delivery: j.event,
            app: name,
            supportUrl: origin + "/support",
          },
        }));
      if (!invite.id) throw Error("Clerk did not accept the invitation");
      await tx.$executeRaw`update access_request set invitation=${invite.id} where id=${r.id}::uuid`;
      return true;
    }
    if (existing.data.length !== 1 || businessEmail(existing.data[0]) !== email)
      throw Error("Check the verified primary email");
    copy = [
      "Sign in to accept access",
      `${invitation} Sign in with this email address before ${expires.toUTCString()}. If another account is open, sign out first.`,
    ];
  }
  if (!copy) return false;
  await send(
    realm,
    email,
    name + " · " + copy[0],
    [copy[1], label + " at " + origin + path, "Get help at " + origin + "/support"].join(
      "\n\n",
    ),
  );
  return true;
}

async function deliver(j: Job) {
  if (j.audience === "sessions") {
    const r = await latest(db, j);
    if (!r?.subject || r.state === "active") return false;
    const client = clerk(j.realm);
    for (let i = 0; i < 20; i++) {
      const sessions = await client.sessions.getSessionList({
        userId: r.subject,
        status: "active",
        limit: 50,
      });
      if (!sessions.data.length) return true;
      await Promise.all(sessions.data.map((s) => client.sessions.revokeSession(s.id)));
    }
    throw Error("More sessions");
  }
  // Serialize the final eligibility check and the provider call with decisions.
  return db.$transaction(
    async (tx) => {
      const [lease] = await tx.$queryRaw<
        { attempts: number }[]
      >`select attempts from access_delivery
      where event=${j.event}::uuid and audience=${j.audience} and sent is null and suppressed is null for update`;
      if (lease?.attempts !== j.attempts) return false;
      const r = await latest(tx, j);
      if (!r || !(await applicable(tx, j, r))) return false;
      return notifyApplicant(tx, j, r);
    },
    { timeout: 25000 },
  );
}

async function ownerLine(j: Job) {
  const r = j.request ? await latest(db, j) : null;
  if (j.kind === "setup_failed") {
    if (r && !["invited", "active"].includes(r.state)) return null;
    if (j.actor && (await accountAccess(db, j.realm, j.actor))?.usable) return null;
  } else if (j.kind === "team_review") {
    if (
      !r ||
      r.subject ||
      !["pending", "waitlisted", "question", "expired", "invited"].includes(r.state) ||
      !(await currentTeams(db, r.realm, r.email)).length
    )
      return null;
    const [current] = await db.$queryRaw<
      { id: string }[]
    >`select id from access_event where request=${r.id}::uuid and kind='team_review'
      and created>=(select changed from access_request where id=${r.id}::uuid) order by created desc,id desc limit 1`;
    if (current?.id !== j.event) return null;
  } else if (j.kind === "mode") {
    const [newer] = await db.$queryRaw<
      unknown[]
    >`select 1 from access_event where kind='mode' and realm=${j.realm} and created>(select created from access_event where id=${j.event}::uuid) limit 1`;
    if (newer) return null;
  } else if (!r || !(await applicable(db, j, r))) return null;
  const url = review + "?realm=" + j.realm + (j.request ? "&id=" + j.request : "");
  const title =
    j.kind === "setup_failed"
      ? "Account setup failed"
      : j.kind === "invited"
        ? "Invitation approved"
        : (eventNames[j.kind] ?? j.kind);
  // Keep applicant-provided text on the authenticated review page.
  return [
    appName[j.realm] + " · " + title,
    r?.email,
    j.kind === "mode" ? j.body : "",
    "Review in Platform " + url,
  ]
    .filter(Boolean)
    .join("\n");
}

async function finish(j: Job, outcome: "accepted" | "suppressed" | "failed") {
  await db.$executeRaw`update access_delivery set
    sent=case when ${outcome}='accepted' then now() end,
    suppressed=case when ${outcome}='suppressed' then now() end,
    failed_at=case when ${outcome}='failed' then now() else failed_at end,
    attempts=attempts-case when ${outcome}='suppressed' then 1 else 0 end
    where event=${j.event}::uuid and audience=${j.audience} and attempts=${j.attempts}
      and sent is null and suppressed is null`;
}

export async function sweep() {
  await db.$transaction(async (tx) => {
    const expired = await tx.$queryRaw<
      Entry[]
    >`update access_request set state='expired',changed=now(),version=version+1 where state='invited' and expires<=now() returning *`;
    for (const r of expired) await record(tx, r.realm, r.id, "expired");
    await tx.$executeRaw`delete from access_challenge where created<now()-interval '15 minutes'`;
    await tx.$executeRaw`delete from access_proof where expires<=now()`;
    await tx.$executeRaw`delete from access_rate where until_at<now()`;
  });
  const jobs = await db.$queryRaw<Job[]>`
    with batch as (select event,audience from access_delivery where sent is null and suppressed is null and due<=now() order by (audience='sessions') desc,due limit 30 for update skip locked),
    claimed as (update access_delivery d set due=now()+interval '5 minutes',attempts=attempts+1 from batch b where d.event=b.event and d.audience=b.audience returning d.*)
    select c.event,c.audience,c.attempts,e.realm,e.request,e.kind,e.body,e.actor from claimed c join access_event e on e.id=c.event order by e.created`;
  let failed = 0;
  for (const realm of ["estio", "substo"] as const) {
    const owners = jobs.filter((j) => j.audience === "owner" && j.realm === realm);
    if (!owners.length) continue;
    const unresolved = new Set(owners);
    const live: Job[] = [];
    const lines: string[] = [];
    try {
      for (const j of owners) {
        const line = await ownerLine(j);
        if (!line) {
          await finish(j, "suppressed");
          unresolved.delete(j);
          continue;
        }
        live.push(j);
        lines.push(line);
      }
      if (!live.length) continue;
      const { owner } = mailConfig();
      if (
        !owner ||
        !(await db.user.findFirst({
          where: {
            authRealm: "estio",
            platformRole: "PLATFORM_ADMIN",
            email: { equals: owner, mode: "insensitive" },
          },
          select: { id: true },
        }))
      )
        throw Error("Access owner email must match an Estio platform administrator");
      await send(
        realm,
        owner,
        live.length === 1
          ? lines[0].split("\n")[0]
          : appName[realm] + " · " + live.length + " access updates",
        lines.join("\n\n") + "\n\nGet help at " + site(realm) + "/support",
      );
      await Promise.all(live.map((j) => finish(j, "accepted")));
    } catch {
      failed += unresolved.size;
      await Promise.all([...unresolved].map((j) => finish(j, "failed")));
    }
  }
  for (const j of jobs.filter((j) => j.audience !== "owner")) {
    try {
      await finish(j, (await deliver(j)) ? "accepted" : "suppressed");
    } catch {
      failed++;
      await finish(j, "failed");
    }
  }
  return { checked: jobs.length, failed };
}
