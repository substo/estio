import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import db from "@/lib/db";
import { clerk, record, type Entry, type Realm } from "./store";
export const site = (realm: Realm) =>
  realm === "estio" ? "https://estio.co" : "https://substo.com";
export const review = "https://estio.co/admin/platform/access";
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
    region &&
      owner &&
      process.env.ACCESS_SES_KEY_ID &&
      process.env.ACCESS_SES_SECRET,
  );
}

let ses: SESv2Client | undefined;

export async function send(
  realm: Realm,
  to: string,
  subject: string,
  text: string,
) {
  const { region } = mailConfig();
  const accessKeyId = process.env.ACCESS_SES_KEY_ID;
  const secretAccessKey = process.env.ACCESS_SES_SECRET;
  if (!region || !accessKeyId || !secretAccessKey)
    throw Error("Access email unavailable");
  ses ??= new SESv2Client({
    region,
    maxAttempts: 1,
    credentials: { accessKeyId, secretAccessKey },
  });
  await ses.send(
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
}
const message: Record<string, string> = {
  pending: "We received your request. We will email you after review.",
  waitlisted:
    "You are on the waiting list. We will contact you when space becomes available.",
  declined: "We cannot offer access at this time.",
  expired: "Your invitation expired. You can request access again.",
  question: "We need more information. Submit your answer on the request page.",
  suspended: "Your access is suspended.",
  revoked: "Your access has been revoked.",
  restored: "Your access has been restored.",
  active: "Your account is active.",
  invited: "You have access. Sign in with this email within seven days.",
};
type Job = {
  event: string;
  request: string;
  audience: string;
  realm: Realm;
  kind: string;
  body: string;
  email: string;
  subject: string;
  state: string;
  current: boolean;
  attempts: number;
  created: Date;
};
async function deliver(j: Job) {
  const { realm, kind, email, request } = j;
  const origin = site(realm);
  if (j.audience === "sessions") {
    if (j.state === "active") return;
    const client = clerk(realm);
    for (let i = 0; i < 20; i++) {
      const sessions = await client.sessions.getSessionList({
        userId: j.subject,
        status: "active",
        limit: 50,
      });
      if (!sessions.data.length) return;
      await Promise.all(
        sessions.data.map((s) => client.sessions.revokeSession(s.id)),
      );
    }
    throw Error("More sessions");
  }
  if (kind === "invited") {
    if (j.state !== "invited" || !j.current) return;
    const client = clerk(realm);
    const existing = await client.users.getUserList({
      emailAddress: [email],
      limit: 1,
    });
    if (!existing.data.length) {
      const invitation = await client.invitations.createInvitation({
        emailAddress: email,
        redirectUrl: origin + "/sign-up",
        expiresInDays: 7,
        notify: true,
        ignoreExisting: true,
        publicMetadata: { source: "beta", request },
      });
      await db.$executeRaw`update access_request set invitation=${invitation.id} where id=${request}::uuid and state='invited'`;
      return;
    }
  }
  if ((kind === "restored" ? "active" : kind) !== j.state) return;
  await send(
    realm,
    email,
    realm + " · " + kind,
    [
      message[kind],
      kind === "question" ? j.body : "",
      origin +
        (["active", "restored", "invited"].includes(kind)
          ? "/sign-in"
          : kind === "question"
            ? "/sign-up?reply=1"
            : "/sign-up"),
    ]
      .filter(Boolean)
      .join("\n\n"),
  );
}
export async function sweep() {
  await db.$transaction(async (tx) => {
    const expired = await tx.$queryRaw<
      Entry[]
    >`update access_request set state='expired',changed=now(),version=version+1 where state='invited' and expires<=now() returning *`;
    for (const r of expired) await record(tx, r.realm, r.id, "expired");
    await tx.$executeRaw`delete from access_challenge where created<now()-interval '15 minutes'`;
    await tx.$executeRaw`delete from access_rate where until_at<now()`;
  });
  const jobs = await db.$queryRaw<
    Job[]
  >`with batch as (select event,audience from access_delivery where sent is null and due<=now() order by (audience='sessions') desc,due limit 30 for update skip locked),
 claimed as (update access_delivery d set due=now()+interval '5 minutes',attempts=attempts+1 from batch b where d.event=b.event and d.audience=b.audience returning d.*)
 select c.event,c.audience,c.attempts,e.realm,e.request,e.kind,e.body,e.created,r.email,r.subject,r.state,r.changed=e.created as current from claimed c join access_event e on e.id=c.event left join access_request r on r.id=e.request order by e.created`;
  const finish = async (j: Job) =>
    db.$executeRaw`update access_delivery set sent=now() where event=${j.event}::uuid and audience=${j.audience}`;
  let failed = 0;
  for (const realm of ["estio", "substo"] as const) {
    const owners = jobs.filter(
      (job) => job.audience === "owner" && job.realm === realm,
    );
    if (!owners.length) continue;
    try {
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
        throw Error(
          "Access owner email must match an Estio platform administrator",
        );
      const body = owners
        .map((j) =>
          [
            j.realm,
            j.email,
            j.kind,
            j.body,
            review + (j.request ? "?id=" + j.request : ""),
            j.kind === "pending"
              ? ["Approve", "Waitlist", "Decline"]
                  .map(
                    (a, i) =>
                      a +
                      " " +
                      review +
                      "?id=" +
                      j.request +
                      "&choice=" +
                      ["invited", "waitlisted", "declined"][i],
                  )
                  .join("\n")
              : "",
          ]
            .filter(Boolean)
            .join(" · "),
        )
        .join("\n\n");
      await send(
        realm,
        owner,
        owners.length === 1
          ? owners[0].realm + " · " + owners[0].kind
          : realm + " · " + owners.length + " access updates",
        body,
      );
      await Promise.all(owners.map(finish));
    } catch {
      failed += owners.length;
    }
  }
  for (const j of jobs.filter((j) => j.audience !== "owner"))
    try {
      await deliver(j);
      await finish(j);
    } catch {
      failed++;
    }
  return { checked: jobs.length, failed };
}
