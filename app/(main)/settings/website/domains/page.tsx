import { resolveActiveLocation } from "@/lib/auth/active-location";
import { listPublicSiteDomains } from "@/lib/public-site-domains/service";
import { getWebsiteHostname } from "@/lib/public-site-domains/website-address";
import { PublicSiteDomainManager } from "../public-site-domain-manager";

export default async function WebsiteDomainsPage() {
  const { location, role } = await resolveActiveLocation();
  if (!location) return null;

  if (location.isPlatformMaster) {
    const hostname = await getWebsiteHostname(location);
    return <p className="fm-meta">{hostname} is permanently assigned to this Location.</p>;
  }
  if (role !== "ADMIN") return <p className="fm-meta">Only Location admins can manage domains.</p>;

  const domains = await listPublicSiteDomains(location.id);
  return <PublicSiteDomainManager key={location.id} locationId={location.id}
    initialDomains={domains.map(({ id, hostname, role, status, verificationToken, provisioningError, verifiedAt, activatedAt }) => ({
      id, hostname, role, status, verificationToken, provisioningError,
      verifiedAt: verifiedAt?.toISOString() ?? null, activatedAt: activatedAt?.toISOString() ?? null,
    }))} />;
}
