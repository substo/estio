import { Suspense, type ReactNode } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell/app-shell";
import { getAppShellData } from "@/components/app-shell/app-shell-data";
import { AdminContentFrame } from "./_components/admin-content-frame";
import { AnalyticsTracker } from "@/components/analytics/analytics-tracker";
import { LocationPresenceTracker } from "./_components/location-presence-tracker";
import { resolveActiveLocation } from "@/lib/auth/active-location";
import { activateCurrentImpersonation } from "@/lib/auth/impersonation";
import { auth } from "@clerk/nextjs/server";
import { getHostBrandConfig, resolveHostBrand } from "@/lib/auth/host-brand";
import { getRequestAuthRealm } from "@/lib/auth/request-realm";

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const realm = await getRequestAuthRealm();
  const resolution = await resolveActiveLocation();
  if (resolution.status === "unauthenticated") redirect(realm === "substo" ? "/sign-in?redirect_url=%2Fadmin" : "/sign-in");
  if (resolution.status === "selection_required") redirect("/select-location");

  if (resolution.status !== "authorized" || !resolution.location || !resolution.user) {
    if ((await auth()).actor) redirect("/support-access-invalid");
    const brand = resolveHostBrand((await headers()).get("host"), getHostBrandConfig());
    redirect(brand === "tenant" ? "/favorites" : "/studio/access-help");
  }

  const impersonation = (await auth()).actor ? await activateCurrentImpersonation() : null;
  const shell = await getAppShellData({
    app: realm,
    resolution,
    studioLocationId: null,
    impersonation: impersonation ? {
      targetName: impersonation.targetName,
      targetEmail: impersonation.targetEmail,
      locationName: impersonation.locationName,
      sessionId: impersonation.sessionId,
    } : null,
  });

  return (
    <>
      <LocationPresenceTracker />
      <AppShell product="crm" {...shell}>
        <AdminContentFrame>
          {realm === "estio" ? <Suspense fallback={null}><AnalyticsTracker eventName="admin_page_view" /></Suspense> : null}
          {children}
        </AdminContentFrame>
      </AppShell>
    </>
  );
}

export async function generateMetadata() {
  return await getRequestAuthRealm() === "substo" ? { title: "CRM" } : {};
}
