"use server";
import db from "@/lib/db";
import { getPlatformAdminContext } from "@/lib/auth/platform-access";
import { record, policy, type Entry } from "@/lib/access/store";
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
  revalidatePath("/admin/platform", "layout");
  after(async () => {
    await sweep();
    revalidatePath("/admin/platform/access");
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
  const body = String(data.get("body") || "")
    .trim()
    .slice(0, 1000);
  if (
    !ids.length ||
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
      if (kind === "invited" && (await policy(r.realm, tx)).mode === "closed")
        throw Error("Registration is closed");
      if (kind !== "note") {
        const state = kind === "restored" ? "active" : kind;
        await tx.$executeRaw`update access_request set state=${state},changed=now(),version=version+1,expires=case when ${kind}='invited' then now()+interval '7 days' end where id=${id}::uuid`;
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
    const [r] = await tx.$queryRaw<
      Entry[]
    >`insert into access_request(realm,email,state,expires) select ${realm},${email},'invited',now()+interval '7 days' from access_policy where realm=${realm} and mode<>'closed' on conflict do nothing returning *`;
    if (!r)
      throw Error(
        "Registration closed or address already listed. Review the existing entry.",
      );
    await record(tx, realm, r.id, "invited", actor);
  });
  refresh();
}
