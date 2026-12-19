import { getWebsiteHostname } from "@/lib/public-site-domains/website-address";
import { notFound } from "next/navigation";
import { resolveActiveLocation } from "@/lib/auth/active-location";
import { listPublicSiteDomains } from "@/lib/public-site-domains/service";
import { PublicSiteDomainManager } from "./public-site-domain-manager";
import { WebsiteForm } from "./website-form";
import { FormPage } from "@/components/form/content";
import { FormButtonLink } from "@/components/form/button";
import { ExternalLink } from "lucide-react";
import { ContentHead } from "../_components/content-head";

export default async function WebsiteSettingsPage() {
  const { location, role } = await resolveActiveLocation();
  if (!location) notFound();
  const substo = location.authRealm === "substo";
  const admin = role === "ADMIN";
  const [hostname, domains] = await Promise.all([
    getWebsiteHostname(location),
    admin && !location.isPlatformMaster ? listPublicSiteDomains(location.id) : [],
  ]);
  return <FormPage width="form" frame={false}>
    <ContentHead title="Website publishing" lead={location.isPlatformMaster
      ? `${hostname} is permanently assigned to this Location.`
      : "Manage the verified domains for your website."}
      actions={hostname && (!substo || location.websitePublished)
        ? <FormButtonLink href={`https://${hostname}/`} target="_blank" rel="noopener noreferrer" variant="surface" icon={<ExternalLink aria-hidden="true" />}>View website</FormButtonLink>
        : undefined} />
    {admin && !location.isPlatformMaster && <PublicSiteDomainManager locationId={location.id}
      initialDomains={domains.map(({ id, hostname, role, status, verificationToken, provisioningError, verifiedAt, activatedAt }) => ({
        id, hostname, role, status, verificationToken, provisioningError,
        verifiedAt: verifiedAt?.toISOString() ?? null, activatedAt: activatedAt?.toISOString() ?? null,
      }))} />}
    {substo && admin && <WebsiteForm key={location.id} published={location.websitePublished} />}
    {!admin && <p className="fm-meta">Only Location admins can manage website publishing.</p>}
  </FormPage>;
}
