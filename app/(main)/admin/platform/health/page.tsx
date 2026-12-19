import { agentReceipt } from "@/lib/platform-health/agent";
import { headers } from "next/headers";
import { getHostBrandConfig, resolveHostBrand } from "@/lib/auth/host-brand";
import { notFound, redirect } from "next/navigation";
import { getPlatformAdminContext } from "@/lib/auth/platform-access";
import db from "@/lib/db";
import { status } from "@/lib/platform-backups/state";
import { mediaReport, delivery, rehearsal, phoneStatus } from "@/lib/platform-health/evidence";
import { loadReport, read, folder } from "@/lib/platform-health/state";
import { configure, identity, preferences, soleOwner } from "@/lib/platform-health/owner";
import { allowance } from "@/lib/platform-health/subscriptions";
import { Health } from "./view";

export const dynamic = "force-dynamic";
export const metadata = { title: "System Health" };
const path = "/admin/platform/health";

async function requireAdministrator() {
  const requestHeaders = await headers();
  if (resolveHostBrand(requestHeaders.get("host"), getHostBrandConfig()) !== "estio") notFound();
  const context = await getPlatformAdminContext();
  if (!context) notFound();
  return context;
}

async function owner(actor: string) {
  const users = await db.user.findMany({
    where: { authRealm: "estio", platformRole: "PLATFORM_ADMIN" },
    take: 2,
    select: { id: true, email: true, googleSyncEnabled: true },
  });
  return soleOwner(users, actor);
}
async function channels(actor: string) {
  const user = await owner(actor);
  if (!user) return null;
  const scoped = { authRealm: "estio" as const, userRoles: { some: { userId: actor } } };
  const [token, sms, whatsapp, setting, smsLog, waLog] = await Promise.all([
    db.settingsSecret.count({
      where: {
        scopeType: "USER",
        scopeId: actor,
        domain: "user.integrations.google",
        secretKey: "google_refresh_token",
      },
    }),
    db.smsRelayDevice.count({
      where: {
        location: { ...scoped, smsRelayEnabled: true },
        paired: true,
        status: "online",
        capabilities: { hasSome: ["sms_relay", "interactive_sms"] },
      },
    }),
    db.whatsAppWebBridgeSession.count({ where: { location: scoped, status: "ready" } }),
    preferences(),
    read(phoneStatus, folder + "/sms.json"),
    read(phoneStatus, folder + "/whatsapp.json"),
  ]);
  const matched = setting?.identity === identity(user);
  return {
    agent: matched ? await read(agentReceipt,folder+"/agent.json",1024) : undefined,
    allowance: matched ? await read(allowance, folder + "/allowance.json", 1024) : undefined,
    google: user.googleSyncEnabled && token === 1,
    sms,
    whatsapp,
    enabled: !!setting?.enabled && matched,
    phone: process.env.HEALTH_PHONE === "approved",
    smsLog,
    waLog,
    external: process.env.HEALTH_WATCHER === "approved",
  };
}
async function change(form: FormData) {
  "use server";
  const actor = await requireAdministrator();
  const user = await owner(actor.internalUserId);
  const choice = form.get("choice");
  if (!user || (choice !== "enable" && choice !== "disable" && choice !== "test")) notFound();
  const readiness = await channels(actor.internalUserId);
  if (!readiness || readiness.external || (!readiness.google && choice !== "disable")) notFound();
  const ok = await configure(user, choice).catch(() => false);
  redirect(path + "?result=" + (ok ? choice : "failure") + "#alerts");
}

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ range?: string; result?: string }>;
}) {
  const actor = await requireAdministrator();
  const [report, backup, media, watcher, gmail, drill, ownerState, params] = await Promise.all([
    loadReport(),
    status(),
    read(mediaReport, folder + "/inventory.json"),
    read(delivery, folder + "/watcher.json"),
    read(delivery, folder + "/gmail.json"),
    read(rehearsal, folder + "/rehearsal.json"),
    channels(actor.internalUserId).catch(() => null),
    searchParams,
  ]);
  return (
    <Health
      {...{ report, media, watcher, gmail, ownerState, change }}
      now={Date.now()}
      range={params.range}
      result={params.result}
      backup={backup.data}
      drill={drill && drill.digest === backup.data?.latest?.sha256 ? drill : null}
    />
  );
}
