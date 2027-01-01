import { notFound, redirect } from "next/navigation";
import { getPlatformAdminContext } from "@/lib/auth/platform-access";
import { path } from "@/lib/platform-backups/policy";
import { requestBackup, status } from "@/lib/platform-backups/state";
import db from "@/lib/db";
import { Backups } from "./view";

export const dynamic = "force-dynamic";
export const metadata = { title: "Backups & recovery" };

async function queue() {
  "use server";
  if (!await getPlatformAdminContext()) notFound();
  const ok = await requestBackup().catch(() => false);
  redirect(path + (ok ? "?result=queued" : "?result=busy"));
}

async function testAlert() {
  "use server";
  const actor = await getPlatformAdminContext();
  if (!actor) notFound();
  const roles = await db.userLocationRole.findMany({
    where: { userId: actor.internalUserId, location: {authRealm:"estio"} }, select: {locationId:true},
  });
  const result = await db.userNotification.createMany({
    skipDuplicates:true,
    data:roles.map(({locationId})=>({
      id:["backup-test",actor.internalUserId,locationId,Math.floor(Date.now()/600000)].join("-"),
      type:"platform_backup", userId:actor.internalUserId, locationId, deepLinkUrl:path,
      title:"Backup notification test",body:"Your Estio admin notification is working. This test did not run a backup.",
    })),
  });
  redirect(path + "?result=" + (!roles.length ? "nomember" : result.count ? "sent" : "recent"));
}

export default async function Page({searchParams}:{searchParams:Promise<{result?:string}>}) {
  if (!await getPlatformAdminContext()) notFound();
  return <Backups {...await status()} now={Date.now()} queue={queue} testAlert={testAlert} result={(await searchParams).result} />;
}
