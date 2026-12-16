import Link from 'next/link';
import { EmptyState } from '@/components/form/content';
import { isGhlIntegrationEnabled } from '@/lib/ghl/integration-gate';
import { SettingsCard, SettingsPage } from '../_components/settings-ui';
import db from '@/lib/db';
import { getActiveContactsAccess } from '@/lib/contacts/active-location-access';
import { selectLocationRows } from '@/lib/location-backup/service';
import { buildLocationClearPreview, LOCATION_CLEAR_MODELS } from '@/lib/location-clear/preview';
import { ResetAnalyticsCard } from './reset-analytics-card';

const storedMediaExamples = [
  'Property photos',
  'Contact and deal documents',
  'Message attachments',
  'Voice notes and recordings',
  'Generated or imported media',
] as const;

const allConnectedServices = [
  {
    name: 'GoHighLevel',
    ghlOnly: true,
    description: 'May contain contacts, conversations, appointments, tasks, and property information.',
    note: 'External copies are kept unless separately removed from GoHighLevel.',
    links: [{ href: '/settings/integrations/ghl', label: 'Review GoHighLevel connection' }],
  },
  {
    name: 'Google Workspace',
    description: 'May contain contacts, calendar events, tasks, Gmail messages, or synchronized information.',
    note: 'External copies are kept unless separately removed from Google.',
    links: [{ href: '/settings/integrations/google', label: 'Review Google connection' }],
  },
  {
    name: 'Microsoft Outlook',
    description: 'May contain contacts, calendar events, and email.',
    note: 'External copies are kept unless separately removed from Microsoft.',
    links: [{ href: '/settings/integrations/microsoft', label: 'Review Microsoft connection' }],
  },
  {
    name: 'WhatsApp',
    description: 'Messages remain in the connected WhatsApp account and linked devices.',
    note: 'Removing Estio data does not erase the user’s WhatsApp history.',
    links: [{ href: '/settings/integrations/whatsapp', label: 'Review WhatsApp connection' }],
  },
  {
    name: 'Property feeds and prospecting imports',
    description: 'Active feeds, scraping, or imports may add records back to Estio.',
    note: 'Review each source before removing information from Estio.',
    links: [
      { href: '/settings/prospecting', label: 'Review automatic imports' },
      { href: '/settings/integrations/provider-sync', label: 'Review property feed connections' },
    ],
  },
] as const;

export const dynamic = 'force-dynamic';

export default async function LocationDataPage() {
  const access = await getActiveContactsAccess();
  if (!access || access.role !== 'ADMIN') {
    return <SettingsPage title="Location data"><EmptyState title="Admins only">A current ADMIN role is required to review location data.</EmptyState></SettingsPage>;
  }

  const location = await db.location.findUnique({
    where: { id: access.locationId },
    select: { id: true, name: true },
  });
  if (!location) return <SettingsPage title="Location data"><EmptyState title="Location not found">The active location could not be loaded. Select a location and try again.</EmptyState></SettingsPage>;

  const selected = await selectLocationRows(db, location.id, LOCATION_CLEAR_MODELS);
  const rowCounts = Object.fromEntries(
    [...selected.entries()].map(([model, rows]) => [model, rows.size]),
  );
  const preview = buildLocationClearPreview(rowCounts);
  const [events, sessions, visitors, dailyRollups] = await Promise.all([
    db.analyticsEvent.count({ where: { locationId: location.id } }),
    db.analyticsSession.count({ where: { locationId: location.id } }),
    db.analyticsVisitor.count({ where: { locationId: location.id } }),
    db.analyticsDailyRollup.count({ where: { locationId: location.id } }),
  ]);
  const ghlEnabled = isGhlIntegrationEnabled();
  const connectedServices = allConnectedServices.filter((service) => !('ghlOnly' in service) || ghlEnabled);

  return (
    <SettingsPage title="Location data" lead={`What is stored for ${location.name || 'this location'}. Connected services may keep their own copies.`}>
      <SettingsCard id="business-data" title="Business information in Estio"
        help="Records and references, grouped by the work they support."
        actions={<span className="fm-tag" aria-label={`${preview.totalRows.toLocaleString()} total records in this preview`}>{preview.totalRows.toLocaleString()} records</span>}>
        <div className="fm-set-grid">
          {preview.groups.map((group) => (
            <article key={group.key} className="fm-set-stat" style={{ alignContent: "start" }}>
              <div className="fm-set-head-row">
                <h3 className="fm-h4">{group.label}</h3>
                <span className="fm-tag" aria-label={`${group.count.toLocaleString()} records in ${group.label}`}>{group.count.toLocaleString()}</span>
              </div>
              <ul className="fm-meta" style={{ margin: 0, paddingLeft: "1.1rem" }}>
                {group.details.map((detail) => <li key={detail}>{detail}</li>)}
              </ul>
            </article>
          ))}
        </div>
        <p className="fm-meta">Full business-data deletion is not available from this page yet. Nothing in this section will be deleted unless a separate deletion feature is added and confirmed later.</p>
      </SettingsCard>

      <SettingsCard id="files-media" title="Files and media"
        help="Photos, documents, voice notes and attachments can be stored apart from their records. Deleting a record does not always delete the uploaded file. The counts above are records, not files."
        actions={<Link href="/settings/media" className="fm-link">Manage stored media</Link>}>
        <ul className="fm-body" style={{ margin: 0, paddingLeft: "1.1rem", display: "grid", gap: "0.2rem" }}>
          {storedMediaExamples.map((example) => <li key={example}>{example}</li>)}
        </ul>
      </SettingsCard>

      <SettingsCard id="connected-services" title="Connected services and automatic imports"
        help="Connected services may keep their own copies of contacts, messages, calendar events, tasks or property information. They may also add information back to Estio after a reset.">
        <div className="fm-set-grid">
          {connectedServices.map((service) => (
            <article key={service.name} className="fm-set-stat" style={{ alignContent: "start" }}>
              <h3 className="fm-h4">{service.name}</h3>
              <p className="fm-body">{service.description}</p>
              <p className="fm-meta">{service.note}</p>
              <div style={{ display: "grid", gap: "0.35rem", marginTop: "0.35rem" }}>
                {service.links.map((link) => (
                  <Link key={link.href} href={link.href} className="fm-link">{link.label}</Link>
                ))}
              </div>
            </article>
          ))}
        </div>
      </SettingsCard>

      <SettingsCard id="retained" title="Account and settings kept safe" help="These are never removed by a cleanup.">
        <ul className="fm-body" style={{ margin: 0, paddingLeft: "1.1rem", display: "grid", gap: "0.2rem" }}>
          {preview.retained.map((entry) => <li key={entry}>{entry}</li>)}
        </ul>
      </SettingsCard>

      <ResetAnalyticsCard counts={{ events, sessions, visitors, dailyRollups }} />
    </SettingsPage>
  );
}
