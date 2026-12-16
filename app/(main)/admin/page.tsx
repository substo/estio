import { getRequestAuthRealm } from "@/lib/auth/request-realm";
import { appIdentity } from "@/lib/branding/app-identity";
import Link from "next/link";
import { ArrowRight, BarChart3, ShieldCheck } from "lucide-react";
import { GlobalAiUsageWidget } from "./_components/global-ai-usage-widget";
import { FormPage } from "@/components/form/content";
import { auth } from "@clerk/nextjs/server";
import { getLocationContext } from "@/lib/auth/location-context";
import { verifyUserIsLocationAdmin } from "@/lib/auth/permissions";
import { getPlatformAdminContext } from "@/lib/auth/platform-access";
import { redirect } from "next/navigation";
import { onboardingRedirectFor } from "@/lib/onboarding/auto-open";

function DashboardTile({ href, icon, title, text }: { href: string; icon: React.ReactNode; title: string; text: string }) {
  return (
    <Link href={href} className="fm-panel" style={{ gridAutoFlow: "column", gridTemplateColumns: "auto 1fr auto", alignItems: "start", gap: "0.9rem", padding: "1.1rem 1.25rem", textDecoration: "none", color: "inherit" }}>
      <span aria-hidden="true" style={{ color: "var(--form-muted)" }}>{icon}</span>
      <span style={{ display: "grid", gap: "0.2rem" }}>
        <span className="fm-h3">{title}</span>
        <span className="fm-meta">{text}</span>
      </span>
      <ArrowRight aria-hidden="true" style={{ width: "1rem", height: "1rem", marginTop: "0.25rem", color: "var(--form-muted)" }} />
    </Link>
  );
}

export default async function Dashboard() {
  const realm = await getRequestAuthRealm();
  const [{ userId }, location, platformAdmin] = await Promise.all([
    auth(),
    getLocationContext(),
    getPlatformAdminContext(),
  ]);
  const isLocationAdmin = Boolean(
    userId &&
    location?.id &&
    await verifyUserIsLocationAdmin(userId, location.id)
  );
  // Until the business profile is finished, an admin lands on onboarding ("Later" defers it for the session).
  const onboarding = location?.id && isLocationAdmin ? await onboardingRedirectFor(location.id, "crm") : null;
  if (onboarding) redirect(onboarding);

  return (
    <FormPage width="page">
      <header className="fm-page-head">
        <div style={{ display: "grid", gap: "0.25rem" }}>
          <h1 className="fm-title fm-title--compact">Dashboard</h1>
          <p className="fm-meta">Welcome to {appIdentity(realm).name}.</p>
        </div>
      </header>

      {(isLocationAdmin || platformAdmin) && (
        <div style={{ display: "grid", gap: "0.75rem", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 20rem), 1fr))" }}>
          {isLocationAdmin && realm === "estio" ? (
            <DashboardTile href="/admin/analytics" icon={<BarChart3 style={{ width: "1.4rem", height: "1.4rem" }} />} title="Analytics"
              text="Visitors, sessions, listing views, traffic sources, leads and team usage." />
          ) : null}
          {platformAdmin ? (
            <DashboardTile href="/admin/platform" icon={<ShieldCheck style={{ width: "1.4rem", height: "1.4rem" }} />} title="Platform overview"
              text="A simple breakdown of Locations, memberships, contacts, properties and recent activity." />
          ) : null}
        </div>
      )}

      <GlobalAiUsageWidget canViewLocationUsage={isLocationAdmin} />
    </FormPage>
  );
}
