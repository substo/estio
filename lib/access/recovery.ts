import { createHash, randomBytes } from "node:crypto";
import db from "@/lib/db";
import { policy, record, type Entry, type Realm, type Tx } from "./store";
import { accountAccess } from "./provision";
import { validApproval, approvedTeam, lockEmail } from "./team-review";
import { onApplication, onVerificationStart } from "./launch";
import { send, site } from "./mail";
import {
  appName,
  goals,
  safeReferral,
  type Purpose,
  type Result,
  type Outcome,
} from "./application";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const closed = "Requests are currently closed.";
const invalidCode = "Check the code. Use the latest code for this step within 15 minutes.";
const instructions = {
  apply: "request access",
  status: "check your request",
  reply: "reply to a question",
};

async function challenge(realm: Realm, email: string, purpose: Purpose) {
  const token = randomBytes(6).toString("hex");
  const digest = hash(token);
  const sent = await db.$executeRaw`insert into access_challenge(realm,email,purpose,digest)
    select ${realm},${email},${purpose},${digest}
    where not exists(select 1 from access_request where realm=${realm} and email=${email} and state='blocked')
    on conflict(realm,email,purpose) do update set digest=excluded.digest,created=now()
    where access_challenge.created<=now()-interval '1 minute'`;
  // Return the same result for a blocked address or an outstanding cooldown.
  if (!sent) return "sent";
  try {
    await send(
      realm,
      email,
      appName[realm] + " · Verify your email",
      `Your ${appName[realm]} code is ${token}. Enter it to ${instructions[purpose]}.\n\nIt expires in 15 minutes. Use the newest code for this step. Do not share it. If you did not request it, ignore this email.\n\nGet help at ${site(realm)}/support`,
    );
  } catch {
    await db.$executeRaw`delete from access_challenge where realm=${realm} and email=${email} and purpose=${purpose} and digest=${digest}`;
    return "We couldn’t send your code. Try again later.";
  }
  // Recording a metric cannot invalidate an accepted verification email.
  if (purpose === "apply") await onVerificationStart(realm).catch(() => {});
  return "sent";
}

type Request = Entry & { valid: boolean };
async function proof(tx: Tx, r: Entry, action: "answer" | "resend") {
  const token = randomBytes(32).toString("hex");
  await tx.$executeRaw`insert into access_proof(digest,request,version,action)
    values(${hash(token)},${r.id}::uuid,${r.version},${action})`;
  return token;
}

async function current(
  tx: Tx,
  r: Request | undefined,
  purpose: Purpose,
  mode: string,
): Promise<Outcome> {
  if (!r) return { state: "missing" };
  if (
    r.state === "active" &&
    (!r.subject || !(await accountAccess(tx, r.realm, r.subject))?.usable)
  )
    return { state: "unavailable" };
  if (r.state === "question" && purpose === "reply") {
    // Never use the latest event indiscriminately. A later note is private.
    const [q] = await tx.$queryRaw<
      { body: string }[]
    >`select e.body from access_event e join access_request a on a.id=e.request
      where a.id=${r.id}::uuid and e.realm=${r.realm} and e.kind='question' and e.created=a.changed
      limit 1`;
    if (!q?.body) return { state: "unavailable" };
    return { state: "question", question: q.body, proof: await proof(tx, r, "answer") };
  }
  if (r.state === "invited") {
    if (!r.valid) return { state: "expired" };
    if (r.subject || mode === "closed" || !(await validApproval(tx, r)))
      return { state: "unavailable" };
    const choice = r.intent === "team" ? await approvedTeam(tx, r) : undefined;
    if (r.intent === "team" && !choice) return { state: "unavailable" };
    return {
      state: "invited",
      team: choice && { name: choice.name, role: choice.role },
      proof: purpose === "status" ? await proof(tx, r, "resend") : undefined,
    };
  }
  return { state: r.state };
}

async function followUp(
  tx: Tx,
  r: Request | undefined,
  mode: string,
  action: "answer" | "resend",
  token: string,
  answer: string,
): Promise<Result> {
  if (!r) return { state: "changed" };
  const used = await tx.$executeRaw`delete from access_proof where digest=${hash(token)}
    and request=${r.id}::uuid and version=${r.version} and action=${action} and expires>now()`;
  if (!used) return { state: "changed" };
  if (action === "answer") {
    if (r.state !== "question") return { state: "changed" };
    await tx.$executeRaw`update access_request set state='pending',verified=true,changed=now(),version=version+1 where id=${r.id}::uuid`;
    await record(tx, r.realm, r.id, "reply", null, answer);
    return "done";
  }
  if (
    r.state !== "invited" ||
    !r.valid ||
    r.subject ||
    mode === "closed" ||
    !(await validApproval(tx, r))
  )
    return { state: "unavailable" };
  // Reuse a queued retry. Never extend the grant or record another approval.
  const [pending] = await tx.$queryRaw<
    { event: string }[]
  >`select d.event from access_delivery d join access_event e on e.id=d.event join access_request a on a.id=e.request
    where e.request=${r.id}::uuid and d.audience='applicant' and d.sent is null and d.suppressed is null
    and ((e.kind='invited' and e.created=a.changed) or (e.kind='invitation_resend' and e.request_version=${r.version})) limit 1`;
  if (!pending) {
    await tx.$executeRaw`with e as (insert into access_event(realm,request,kind,request_version)
      values(${r.realm},${r.id}::uuid,'invitation_resend',${r.version}) returning id)
      insert into access_delivery(event,audience) select id,'applicant' from e`;
  }
  return { state: "queued" };
}

export async function handleRequest(realm: Realm, data: FormData): Promise<Result> {
  const read = (key: string) => String(data.get(key) || "").trim();
  const email = read("email").toLowerCase();
  const purpose = read("purpose") || "apply";
  if (
    !/^[^\s@\x00-\x1f]+@[^\s@\x00-\x1f]+\.[^\s@\x00-\x1f]+$/.test(email) ||
    email.length > 254 ||
    read("fax")
  )
    return "Check your email address.";
  if (purpose !== "apply" && purpose !== "reply" && purpose !== "status") return "Unavailable";
  const code = read("code").toLowerCase().replace(/\s/g, "");
  const token = read("proof");
  const answer = read("answer");
  const name = read("name");
  const goal = read("goal");
  const referral = safeReferral(read("ref"));
  const action = read("action");
  // A status verification is always read-only. Require a separate, explicit submission.
  if (token || action) {
    if (
      !token ||
      code ||
      !(
        (purpose === "reply" && action === "answer") ||
        (purpose === "status" && action === "resend")
      )
    )
      return "Unavailable";
  }
  if (token && purpose === "reply" && (!answer || answer.length > 1000))
    return "Enter your answer in 1 to 1,000 characters.";
  if (purpose === "apply") {
    if (!name || name.length > 150) return "Enter your name in 1 to 150 characters.";
    if (goal && !Object.hasOwn(goals[realm], goal)) return "Choose a goal from the list.";
    if ((await policy(realm)).mode !== "approval") return closed;
  }
  const verifying = Boolean(code || token);
  if (!verifying) {
    // A refresh during the cooldown must not spend another delivery attempt.
    const [recent] = await db.$queryRaw<
      { present: number }[]
    >`select 1 as present from access_challenge
      where realm=${realm} and email=${email} and purpose=${purpose} and created>now()-interval '1 minute'`;
    if (recent) return "sent";
  }
  for (const [key, limit] of [
    [email, verifying ? 10 : 4],
    ["global", verifying ? 1000 : 200],
  ] as const) {
    const ok =
      await db.$executeRaw`insert into access_rate values(${hash(realm + verifying + key)},1,now()+interval '1 hour')
      on conflict(key) do update set attempts=case when access_rate.until_at<now() then 1 else access_rate.attempts+1 end,
      until_at=case when access_rate.until_at<now() then excluded.until_at else access_rate.until_at end
      where access_rate.attempts<${limit} or access_rate.until_at<now()`;
    if (!ok) return "Please try again in one hour.";
  }
  if (!verifying) return challenge(realm, email, purpose);
  return db.$transaction(async (tx): Promise<Result> => {
    if (!token) {
      const [used] = await tx.$queryRaw<
        { created: Date }[]
      >`delete from access_challenge where realm=${realm} and email=${email} and purpose=${purpose}
        and digest=${hash(code)} and created>now()-interval '15 minutes' returning created`;
      if (!used) return invalidCode;
      if (purpose === "apply")
        await tx.$executeRaw`update access_verification_daily set verified=verified+1
        where realm=${realm} and day=(${used.created}::timestamptz at time zone 'UTC')::date`;
    }
    await tx.$queryRaw`select realm from access_policy where realm=${realm} for share`;
    const { mode } = await policy(realm, tx);
    await lockEmail(tx, realm, email);
    const [r] = await tx.$queryRaw<
      Request[]
    >`select *,expires>clock_timestamp() as valid from access_request where realm=${realm} and email=${email} for update`;
    if (token)
      return followUp(tx, r, mode, purpose === "reply" ? "answer" : "resend", token, answer);
    if (purpose !== "apply" || r) return current(tx, r, purpose, mode);
    if (mode !== "approval") return closed;
    const details = JSON.stringify({ goal, referral });
    const [row] = await tx.$queryRaw<
      { id: string }[]
    >`insert into access_request(realm,email,name,details,state,verified)
      values(${realm},${email},${name},${details}::jsonb,'pending',true) returning id`;
    await record(tx, realm, row.id, "pending");
    await onApplication(tx, row.id, data.get("consent") === "yes", referral);
    const [approved] = await tx.$queryRaw<
      unknown[]
    >`select 1 from access_request where id=${row.id}::uuid and state='invited'`;
    return approved ? { state: "queued" } : "done";
  });
}
