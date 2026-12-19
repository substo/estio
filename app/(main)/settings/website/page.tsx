import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { FormButtonLink } from "@/components/form/button";
import { resolveActiveLocation } from "@/lib/auth/active-location";
import { getWebsiteHostname } from "@/lib/public-site-domains/website-address";
import { WebsiteForm } from "./website-form";

export default async function WebsiteGeneralPage() {
  const { location, role } = await resolveActiveLocation();
  if (!location) return null;

  const substo = location.authRealm === "substo";
  const hostname = await getWebsiteHostname(location);
  const published = substo ? location.websitePublished : Boolean(hostname);
  const live = hostname && published;

  return <>
    <section className="fm-panel grid gap-3 p-4" aria-label="Website status">
      <dl className="grid gap-3">
        <div>
          <dt className="font-semibold">Website address</dt>
          <dd className="break-all">{hostname ?? "No active domain"}</dd>
        </div>
        <div>
          <dt className="font-semibold">Publication</dt>
          <dd>{published ? (live ? "Published" : "Published · no active domain") : "Unpublished"}</dd>
        </div>
      </dl>
      {live && <div>
        <FormButtonLink href={`https://${hostname}/`} target="_blank" rel="noopener noreferrer"
          size="sm" variant="surface" icon={<ExternalLink aria-hidden="true" />}>Visit website</FormButtonLink>
      </div>}
      {!hostname && <div><Link className="fm-link" href="/settings/website/domains">Manage domains</Link></div>}
    </section>
    {substo && role === "ADMIN" && <WebsiteForm key={location.id} locationId={location.id} published={location.websitePublished} />}
    {substo && role !== "ADMIN" && <p className="fm-meta">Only brand admins can change publication.</p>}
    {(!substo || role === "ADMIN") && <div className="flex flex-wrap gap-3">
      <Link className="fm-link" href="/admin/content/website/appearance">Edit appearance</Link>
      <Link className="fm-link" href="/admin/content/website/navigation">Edit menus</Link>
    </div>}
  </>;
}
