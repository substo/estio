import { getLocationContext } from '@/lib/auth/location-context';
import { listProspectInbox, type ProspectInboxScope } from '@/lib/leads/prospect-repository';
import { listScrapedListings } from '@/lib/leads/scraped-listing-repository';
import { type ProspectSellerTypeFilter } from '@/lib/leads/seller-type';
import { EmptyState } from '@/components/form/content';
import { formButtonClass } from '@/components/form/button';
import Link from 'next/link';
import { ProspectingTriageView } from './_components/prospecting-triage-view';

export const dynamic = 'force-dynamic';

export default async function ProspectingHubPage({ searchParams }: { searchParams: Promise<{ [key: string]: string | undefined }> }) {
  const location = await getLocationContext();
  if (!location) {
    return (
      <div className="p-4">
        <EmptyState title="Prospecting cannot open">
          The app could not find your Location. Sign out and sign in again, or choose a Location first.
        </EmptyState>
      </div>
    );
  }

  const params = await searchParams;
  const prospectId = params.prospectId;
  const scope = (params.scope as ProspectInboxScope) || 'new';
  const view = (params.view as 'properties' | 'contacts') || 'properties';
  const sellerType = (params.sellerType as ProspectSellerTypeFilter) || 'all';

  try {
    // Prospects feed the Sellers view and the seller filter. Listings feed the Properties view.
    const prospectsResult = await listProspectInbox(location.id, {
      limit: 100,
      scope: scope as ProspectInboxScope,
      q: view === 'contacts' ? params.q : undefined,
      sellerType,
    });
    const listingsResult = await listScrapedListings(location.id, {
      ...(prospectId ? { prospectLeadId: prospectId } : {}),
      scope,
      q: view === 'properties' ? params.q : undefined,
      limit: 100,
      sellerType,
    });

    return (
      <ProspectingTriageView
        listings={listingsResult.items as any}
        listingsTotal={listingsResult.total}
        prospects={prospectsResult.items}
        prospectsTotal={prospectsResult.total}
        locationId={location.id}
        selectedProspectId={prospectId}
        initialView={view}
      />
    );
  } catch (error) {
    console.error('Prospecting failed to load:', error);
    return (
      <div className="p-4">
        <div className="fm-panel fm-panel--danger" role="alert">
          <h2 className="fm-h3">Could not load prospecting</h2>
          <p className="fm-body">Reload the page. If it keeps happening, try again later.</p>
          <div><Link href="/admin/prospecting" className={formButtonClass({ variant: 'surface', size: 'sm' })}>Try again</Link></div>
        </div>
      </div>
    );
  }
}
