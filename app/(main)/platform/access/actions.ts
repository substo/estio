"use server";
import db from "@/lib/db";
import { getPlatformAdminContext } from "@/lib/auth/platform-access";
import { record, policy, type Entry } from "@/lib/access/store";
import {
  currentTeams,
  hasPendingTeam,
  lockEmail,
} from "@/lib/access/team-review";
import { accountAccess } from "@/lib/access/provision";
import { actions, modes, notices } from "@/lib/access/policy";
import { sweep } from "@/lib/access/mail";
import { after } from "next/server";
import { revalidatePath } from "next/cache";
async function owner() {
  const actor = await getPlatformAdminContext();
  if (!actor) throw Error("Platform administrator required");
  return actor.internalUserId;
}
function refresh() {
  revalidatePath("/platform", "layout");
  after(async () => {
    await sweep();
    revalidatePath("/platform/access");
  });
}
export async function settings(data: FormData) {
  const actor = await owner();
  const realm = data.get("realm");
  const mode = String(data.get("mode"));
  if (
    (realm !== "estio" && realm !== "substo") ||
    !modes.some((m) => m === mode)
  )
    throw Error("Invalid settings");
  const digest = notices.filter((k) => data.getAll("digest").includes(k));
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`update access_policy set mode=${mode},digest=${digest}::text[] where realm=${realm}`;
    await record(
      tx,
      realm,
      null,
      "mode",
      actor,
      mode + " · daily: " + digest.join(", "),
    );
  });
  refresh();
}
export async function decide(data: FormData) {
  const actor = await owner();
  const kind = String(data.get("decision"));
  const ids = [...new Set(data.getAll("entry").map(String))].sort();
  const teamId = String(data.get("teamId") || "");
  const body = String(data.get("body") || "")
    .trim()
    .slice(0, 1000);
  if (
    !ids.length ||
    data.getAll("teamId").length > 1 ||
    (teamId && (ids.length !== 1 || kind !== "invited")) ||
    ids.length > 50 ||
    (ids.length > 1 && kind !== "invited") ||
    (["question", "note"].includes(kind) && !body)
  )
    throw Error("Check selection and message");
  await db.$transaction(async (tx) => {
    for (const value of ids) {
      const [id, version] = value.split(":");
      const [r] = await tx.$queryRaw<
        Entry[]
      >`select * from access_request where id=${id}::uuid for update`;
      if (
        !r ||
        r.version !== Number(version) ||
        !actions(r.state, Boolean(r.subject)).includes(kind)
      )
        throw Error("Request changed. Refresh before deciding.");
      if (
        r.subject &&
        kind !== "note" &&
        (await tx.user.findFirst({
          select: { id: true },
          where: {
            authRealm: r.realm,
            clerkId: r.subject,
            platformRole: "PLATFORM_ADMIN",
          },
        }))
      )
        throw Error("Protected account");
      if (
        kind === "restored" &&
        (!r.subject || !(await accountAccess(tx, r.realm, r.subject))?.usable)
      )
        throw Error(
          "Review this account's membership before restoring access.",
        );
      if (kind === "invited") {
        await tx.$queryRaw`select realm from access_policy where realm=${r.realm} for share`;
        if ((await policy(r.realm, tx)).mode === "closed")
          throw Error("Registration is closed");
        const team = teamId
          ? (await currentTeams(tx, r.realm, r.email)).find(
              (t) => t.id === teamId,
            )
          : null;
        if (
          r.subject ||
          (teamId && !team) ||
          (!team &&
            (r.intent === "team" ||
              (await hasPendingTeam(tx, r.realm, r.email))))
        )
          throw Error(
            "Team invitation changed. Review the current business and role.",
          );
        await tx.$executeRaw`update access_request set state='invited',changed=now(),version=version+1,
          intent=${team ? "team" : "owner"},team_id=${team?.invitation ?? null},team_role=${team?.role ?? null},
          team_revision=${team?.id ?? null},team_direct=false,
          approved_at=case when intent=${team ? "team" : "owner"} and team_id is not distinct from ${team?.invitation ?? null}
            and team_role is not distinct from ${team?.role ?? null} then coalesce(approved_at,now()) else now() end,
          expires=now()+interval '7 days' where id=${id}::uuid`;
      } else if (kind !== "note") {
        const state = kind === "restored" ? "active" : kind;
        await tx.$executeRaw`update access_request set state=${state},changed=now(),version=version+1,expires=null where id=${id}::uuid`;
      }
      const event = await record(
        tx,
        r.realm,
        id,
        kind,
        actor,
        body,
        kind === "pending" && r.subject
          ? false
          : !["suspended", "revoked"].includes(kind) || data.has("notify"),
      );
      if (r.subject && ["pending", "suspended", "revoked"].includes(kind))
        await tx.$executeRaw`insert into access_delivery(event,audience) values(${event}::uuid,'sessions')`;
    }
  });
  refresh();
}
export async function invite(data: FormData) {
  const actor = await owner();
  const realm = data.get("realm");
  const email = String(data.get("email") || "")
    .trim()
    .toLowerCase();
  if (
    (realm !== "estio" && realm !== "substo") ||
    !/^\S+@\S+\.\S+$/.test(email) ||
    email.length > 254
  )
    throw Error("Invalid invitation");
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`select realm from access_policy where realm=${realm} for share`;
    await lockEmail(tx, realm, email);
    if (await hasPendingTeam(tx, realm, email))
      throw Error("Review the current team invitation first.");
    const [r] = await tx.$queryRaw<
      Entry[]
    >`insert into access_request(realm,email,state,intent,approved_at,expires) select ${realm},${email},'invited','owner',now(),now()+interval '7 days' from access_policy where realm=${realm} and mode<>'closed' on conflict do nothing returning *`;
    if (!r)
      throw Error(
        "Registration closed or address already listed. Review the existing entry.",
      );
    await record(tx, realm, r.id, "invited", actor);
  });
  refresh();
}
