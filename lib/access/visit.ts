import "server-only";
import { auth } from "@clerk/nextjs/server";
import { headers } from "next/headers";
import { getHostBrandConfig, resolveHostBrand } from "@/lib/auth/host-brand";
import { resolveActiveLocation } from "@/lib/auth/active-location";
import { milestone } from "./reporting";

export async function capture(locationId: string, saved: boolean) {
  const { userId, actor } = await auth();
  const app = resolveHostBrand((await headers()).get("host"), getHostBrandConfig());
  if (!userId || actor || app === "tenant") return;
  const active = await resolveActiveLocation();
  if (
    active.status !== "authorized" ||
    active.location?.id !== locationId ||
    active.location.authRealm !== app
  )
    return;
  await milestone(app, userId, locationId, saved);
}
export async function savedResult(locationId: string) {
  await capture(locationId, true);
}
