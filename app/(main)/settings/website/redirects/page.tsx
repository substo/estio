import { resolveActiveLocation } from "@/lib/auth/active-location";
import db from "@/lib/db";
import { RedirectManager } from "./redirect-manager";

export default async function WebsiteRedirectsPage() {
  const { location, role } = await resolveActiveLocation();
  if (!location) return null;
  const redirects = await db.websiteRedirect.findMany({
    where: { locationId: location.id, location: { authRealm: location.authRealm } },
    orderBy: { source: "asc" },
    select: { id: true, source: true, destination: true, status: true, enabled: true },
  });

  return <RedirectManager key={location.id} locationId={location.id}
    canManage={role === "ADMIN"} redirects={redirects} />;
}
