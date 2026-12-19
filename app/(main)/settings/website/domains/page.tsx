import { resolveActiveLocation } from "@/lib/auth/active-location";
import { SERVER_IP, listPublicSiteDomains } from "@/lib/public-site-domains/service";
import { getWebsiteHostname } from "@/lib/public-site-domains/website-address";
import { PublicSiteDomainManager } from "../public-site-domain-manager";

export default async function WebsiteDomainsPage() {
  const { location, role } = await resolveActiveLocation();
  if (!location) return null;

  if (location.isPlatformMaster) {
    const hostname = await getWebsiteHostname(location);
    return <section className="fm-panel grid gap-2 p-4">
      <p className="fm-meta">{hostname} is permanently assigned to this Location.</p>
      <p className="fm-meta">Current TLS status is unknown.</p>
      {location.websitePublished && <a className="fm-link" href={`https://${hostname}/`} target="_blank" rel="noopener noreferrer">Visit website</a>}
    </section>;
  }
  if (role !== "ADMIN") return <p className="fm-meta">Only Location admins can manage domains.</p>;

  const domains = await listPublicSiteDomains(location.id);
  return <PublicSiteDomainManager key={location.id} locationId={location.id} published={location.websitePublished} serverIp={SERVER_IP}
    initialDomains={domains.map(({ id, hostname, role, status, verificationToken, provisioningError, verifiedAt, activatedAt, lastHealthCheckAt }) => ({
      id, hostname, role, status, verificationToken, provisioningError,
      verifiedAt: verifiedAt?.toISOString() ?? null, activatedAt: activatedAt?.toISOString() ?? null,
      lastHealthCheckAt: lastHealthCheckAt?.toISOString() ?? null,
    }))} />;
}
