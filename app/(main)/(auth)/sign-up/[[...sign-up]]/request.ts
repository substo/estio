"use server";
import db from "@/lib/db";
import { headers } from "next/headers";
import { after } from "next/server";
import { createHash, randomBytes } from "node:crypto";
import { getHostBrandConfig, resolveHostBrand } from "@/lib/auth/host-brand";
import { policy, record, type Entry } from "@/lib/access/store";
import { send, sweep } from "@/lib/access/mail";
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export async function requestAccess(_: string, data: FormData) {
  const h = await headers();
  const realm = resolveHostBrand(h.get("host"), getHostBrandConfig());
  if (realm === "tenant") return "Unavailable";
  const read = (key: string) =>
    String(data.get(key) || "")
      .trim()
      .slice(0, 500);
  const email = read("email").toLowerCase();
  if (
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    email.length > 254 ||
    read("fax")
  )
    return "Check your email address.";
  const code = read("code");
  if ((await policy(realm)).mode !== "approval") {
    const [pending] = await db.$queryRaw<
      Entry[]
    >`select state from access_request where realm=${realm} and email=${email} and state='question'`;
    if (!pending) return "Requests are currently closed.";
  }
  for (const [key, limit] of [
    [email, code ? 10 : 4],
    ["global", code ? 1000 : 200],
  ] as const) {
    const ok =
      await db.$executeRaw`insert into access_rate values(${hash(realm + !!code + key)},1,now()+interval '1 hour')
 on conflict(key) do update set attempts=case when access_rate.until_at<now() then 1 else access_rate.attempts+1 end,
 until_at=case when access_rate.until_at<now() then excluded.until_at else access_rate.until_at end
 where access_rate.attempts<${limit} or access_rate.until_at<now()`;
    if (!ok) return "Please try again in one hour.";
  }
  if (!code) {
    const token = randomBytes(6).toString("hex");
    const sent =
      await db.$executeRaw`insert into access_challenge(realm,email,digest) select ${realm},${email},${hash(token)}
 where not exists(select 1 from access_request where realm=${realm} and email=${email} and state='blocked')
 on conflict(realm,email) do update set digest=excluded.digest,created=now() where access_challenge.created<now()-interval '1 minute'`;
    if (sent)
      try {
        await send(
          email,
          realm + " · Verify your email",
          "Your access request code is " +
            token +
            ". It expires in 15 minutes. If you did not request this, ignore this email.",
          hash(token),
        );
      } catch {
        await db.$executeRaw`delete from access_challenge where realm=${realm} and email=${email} and digest=${hash(token)}`;
        return "Email delivery is unavailable. Please try again later.";
      }
    return "sent";
  }
  if (!read("name")) return "Enter your name.";
  const result = await db.$transaction(async (tx) => {
    const used =
      await tx.$executeRaw`delete from access_challenge where realm=${realm} and email=${email} and digest=${hash(code.toLowerCase())} and created>now()-interval '15 minutes'`;
    if (!used) return "Check the code or request a new one.";
    await tx.$queryRaw`select realm from access_policy where realm=${realm} for share`;
    await tx.$queryRaw`select 1 from pg_advisory_xact_lock(hashtext(${realm + email}))`;
    const [r] = await tx.$queryRaw<
      Entry[]
    >`select * from access_request where realm=${realm} and email=${email} for update`;
    if (r && !["expired", "question"].includes(r.state))
      return "Current access status: " + r.state;
    if (
      (await policy(realm, tx)).mode !== "approval" &&
      r?.state !== "question"
    )
      return "Requests are currently closed.";
    const details = JSON.stringify(
      Object.fromEntries(
        ["business", "website", "country", "referral", "purpose"].map((k) => [
          k,
          read(k),
        ]),
      ),
    );
    const [row] = await tx.$queryRaw<
      Entry[]
    >`insert into access_request(realm,email,name,details,state,verified) values(${realm},${email},${read("name")},${details}::jsonb,'pending',true)
 on conflict(realm,email) do update set state='pending',verified=true,name=excluded.name,details=access_request.details||jsonb_strip_nulls(excluded.details),version=access_request.version+1,changed=now() returning id`;
    await record(
      tx,
      realm,
      row.id,
      r?.state === "question" ? "reply" : "pending",
      null,
      read("purpose"),
    );
    return "done";
  });
  if (result === "done")
    after(async () => {
      await sweep();
    });
  return result;
}
