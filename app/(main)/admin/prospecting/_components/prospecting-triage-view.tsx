'use client';

import { useState, useEffect, useCallback, useTransition, useMemo } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { type ScrapedListingRow } from '@/lib/leads/scraped-listing-repository';
import { type ProspectInboxRow } from '@/lib/leads/prospect-repository';
import {
  acceptScrapedListing, rejectScrapedListing, bulkAcceptListings, bulkRejectListings,
  rejectProspectWithListings, acceptProspectWithListings, bulkReject,
  type ProspectCompanyLinkApplyInput,
  type ProspectCompanyLinkOptionsResponse,
} from '../actions';
import { toast } from 'sonner';
import { ListingFeedCard } from './listing-feed-card';
import { ContactFeedCard } from './contact-feed-card';
import { ProspectDetailPanel } from './prospect-detail-panel';
import { ContactDetailPanel } from './contact-detail-panel';
import { CompanyLinkDialog } from './company-link-dialog';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Filter, Home, Users, Sparkles, CheckCircle2, XCircle } from 'lucide-react';
import { useDebouncedCallback } from 'use-debounce';
import { FormButton } from '@/components/form/button';
import { SearchField, SegmentedControl } from '@/components/form/controls';
import { cn } from '@/lib/utils';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { type ProspectSellerTypeFilter } from '@/lib/leads/seller-type';
import { resolveProspectingReviewState } from '@/lib/leads/prospecting-status';

type FeedView = 'properties' | 'contacts';

const SELLER_TYPE_FILTERS: Array<{ value: ProspectSellerTypeFilter; label: string }> = [
  { value: 'all', label: 'All Types' },
  { value: 'private', label: 'Private' },
  { value: 'agency', label: 'Agency' },
  { value: 'management', label: 'Management' },
  { value: 'developer', label: 'Developer' },
  { value: 'other', label: 'Other' },
];

interface ProspectingTriageViewProps {
  listings: ScrapedListingRow[];
  listingsTotal: number;
  prospects: ProspectInboxRow[];
  prospectsTotal: number;
  locationId: string;
  selectedProspectId?: string;
  initialView?: FeedView;
}

export function ProspectingTriageView({
  listings,
  listingsTotal,
  prospects,
  prospectsTotal,
  locationId,
  selectedProspectId,
  initialView = 'properties',
}: ProspectingTriageViewProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();
  const [selectedBulkIds, setSelectedBulkIds] = useState<string[]>([]);
  const [companySelectionFlow, setCompanySelectionFlow] = useState<{
    prospectId: string;
    options: ProspectCompanyLinkOptionsResponse;
  } | null>(null);

  // --- View mode from URL ---
  const currentView: FeedView = (searchParams.get('view') as FeedView) || initialView;

  // --- URL-synced selected item ---
  const urlListingId = searchParams.get('listingId');
  const urlContactId = searchParams.get('contactId');

  // Compute selectedIndex from URL param
  const selectedIndex = useMemo<number | null>(() => {
    if (currentView === 'properties') {
      if (urlListingId) {
        const idx = listings.findIndex(l => l.id === urlListingId);
        return idx >= 0 ? idx : null;
      }
      return listings.length > 0 ? 0 : null;
    } else {
      if (urlContactId) {
        const idx = prospects.findIndex(p => p.id === urlContactId);
        return idx >= 0 ? idx : null;
      }
      return prospects.length > 0 ? 0 : null;
    }
  }, [currentView, urlListingId, urlContactId, listings, prospects]);

  const selectedListing = currentView === 'properties' && selectedIndex !== null
    ? (listings[selectedIndex] ?? null)
    : null;
  const selectedProspect = currentView === 'contacts' && selectedIndex !== null
    ? (prospects[selectedIndex] ?? null)
    : null;

  // --- Helper to push URL params without losing existing ones ---
  const pushParam = useCallback((key: string, value: string | null, removeKeys?: string[]) => {
    const params = new URLSearchParams(searchParams.toString());
    if (value) {
      params.set(key, value);
    } else {
      params.delete(key);
    }
    if (removeKeys) removeKeys.forEach(k => params.delete(k));
    router.push(`?${params.toString()}`, { scroll: false });
  }, [searchParams, router]);

  const selectItem = useCallback((index: number) => {
    if (currentView === 'properties') {
      const item = listings[index];
      if (item) pushParam('listingId', item.id, ['contactId']);
    } else {
      const item = prospects[index];
      if (item) pushParam('contactId', item.id, ['listingId']);
    }
  }, [currentView, listings, prospects, pushParam]);

  // --- View toggle ---
  const switchView = useCallback((v: FeedView) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set('view', v);
    params.delete('listingId');
    params.delete('contactId');
    if (v === 'contacts') {
      params.delete('prospectId');
    }
    setSelectedBulkIds([]);
    router.push(`?${params.toString()}`, { scroll: false });
  }, [searchParams, router]);

  // --- Listing Actions ---
  const handleAcceptListing = useCallback((id: string) => {
    startTransition(async () => {
      const res = await acceptScrapedListing(id);
      if (res.success) {
        toast.success(`Owner converted to Contact (${(res as any).propertiesImported || 1} properties imported)`);
        router.refresh();
      } else if ((res as any).code === 'selection_required' && (res as any).prospectId && (res as any).companyLinkOptions) {
        setCompanySelectionFlow({
          prospectId: String((res as any).prospectId),
          options: (res as any).companyLinkOptions as ProspectCompanyLinkOptionsResponse,
        });
        toast.message('Select company link details to continue acceptance.');
      } else {
        toast.error(res.message);
      }
    });
  }, [router]);

  const handleRejectListing = useCallback((id: string) => {
    startTransition(async () => {
      const res = await rejectScrapedListing(id);
      if (res.success) {
        toast.success('Listing rejected');
        router.refresh();
      } else {
        toast.error((res as any).message);
      }
    });
  }, [router]);

  // --- Contact Actions (cascade) ---
  const handleAcceptContact = useCallback((id: string) => {
    startTransition(async () => {
      const res = await acceptProspectWithListings(id);
      if (res.success) {
        toast.success(`Contact accepted (${(res as any).propertiesImported || 1} properties imported)`);
        router.refresh();
      } else if ((res as any).code === 'selection_required' && (res as any).prospectId && (res as any).companyLinkOptions) {
        setCompanySelectionFlow({
          prospectId: String((res as any).prospectId),
          options: (res as any).companyLinkOptions as ProspectCompanyLinkOptionsResponse,
        });
        toast.message('Select company link details to continue acceptance.');
      } else {
        toast.error(res.message);
      }
    });
  }, [router]);

  const handleRejectContact = useCallback((id: string) => {
    startTransition(async () => {
      const res = await rejectProspectWithListings(id);
      if (res.success) {
        toast.success(`Contact rejected (${(res as any).listingsRejected} listings removed)`);
        router.refresh();
      } else {
        toast.error(res.message);
      }
    });
  }, [router]);

  const handleConfirmCompanySelection = useCallback((selection: ProspectCompanyLinkApplyInput) => {
    const flow = companySelectionFlow;
    if (!flow) return;
    startTransition(async () => {
      const res = await acceptProspectWithListings(flow.prospectId, { companySelection: selection });
      if (res.success) {
        toast.success(`Contact accepted (${(res as any).propertiesImported || 1} properties imported)`);
        setCompanySelectionFlow(null);
        router.refresh();
        return;
      }

      if ((res as any).code === 'selection_required' && (res as any).companyLinkOptions) {
        setCompanySelectionFlow({
          prospectId: flow.prospectId,
          options: (res as any).companyLinkOptions as ProspectCompanyLinkOptionsResponse,
        });
        return;
      }

      toast.error(res.message);
    });
  }, [companySelectionFlow, router]);

  // --- Bulk Actions ---
  const handleBulkAccept = useCallback(() => {
    if (selectedBulkIds.length === 0) return;
    startTransition(async () => {
      const res = await bulkAcceptListings(selectedBulkIds);
      if (res.success) {
        toast.success(`Accepted ${res.count} listings`);
        setSelectedBulkIds([]);
        router.refresh();
      } else {
        toast.error(res.message);
      }
    });
  }, [selectedBulkIds, router]);

  const handleBulkReject = useCallback(() => {
    if (selectedBulkIds.length === 0) return;
    startTransition(async () => {
      const res = currentView === 'properties'
        ? await bulkRejectListings(selectedBulkIds)
        : await bulkReject(selectedBulkIds);
      if (res.success) {
        toast.success(`Rejected ${res.count} ${currentView === 'properties' ? 'listings' : 'prospects'}`);
        setSelectedBulkIds([]);
        router.refresh();
      } else {
        toast.error(res.message);
      }
    });
  }, [currentView, selectedBulkIds, router]);

  const toggleBulkSelect = (id: string, checked: boolean) => {
    if (checked) {
      setSelectedBulkIds(prev => [...prev, id]);
    } else {
      setSelectedBulkIds(prev => prev.filter(x => x !== id));
    }
  };

  const selectAllRendered = (checked: boolean) => {
    if (checked) {
      if (currentView === 'properties') {
        setSelectedBulkIds(listings.map(l => l.id));
      } else {
        setSelectedBulkIds(prospects.map(p => p.id));
      }
    } else {
      setSelectedBulkIds([]);
    }
  };

  // --- Keyboard shortcuts ---
  useEffect(() => {
    const feedItems = currentView === 'properties' ? listings : prospects;
    const handler = (e: KeyboardEvent) => {
      // Never act on a shortcut when a modifier is held (Cmd+R reloads the page), while typing, in a menu or dialog, or on a control that uses the key.
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable) return;
      if (target.closest('[role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"]')) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;

      switch (e.key) {
        case 'a':
        case 'A':
          e.preventDefault();
          if (currentView === 'properties' && selectedListing) {
            const reviewState = resolveProspectingReviewState({
              listingStatus: selectedListing.status,
              prospectStatus: selectedListing.prospectStatus,
            });
            if (reviewState !== 'accepted') {
              handleAcceptListing(selectedListing.id);
            }
          } else if (currentView === 'contacts' && selectedProspect) {
            const reviewState = resolveProspectingReviewState({ prospectStatus: selectedProspect.status });
            if (reviewState !== 'accepted') {
              handleAcceptContact(selectedProspect.id);
            }
          }
          break;
        case 'r':
          e.preventDefault();
          if (currentView === 'properties' && selectedListing) {
            handleRejectListing(selectedListing.id);
          } else if (currentView === 'contacts' && selectedProspect) {
            handleRejectContact(selectedProspect.id);
          }
          break;
        case 'ArrowDown':
        case 'j':
          e.preventDefault();
          if (feedItems.length === 0) break;
          selectItem(Math.min((selectedIndex ?? -1) + 1, feedItems.length - 1));
          break;
        case 'ArrowUp':
        case 'k':
          e.preventDefault();
          if (feedItems.length === 0) break;
          selectItem(Math.max((selectedIndex ?? 0) - 1, 0));
          break;
      }
    };

    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [currentView, selectedListing, selectedProspect, selectedIndex, listings, prospects, handleAcceptListing, handleRejectListing, handleAcceptContact, handleRejectContact, selectItem]);

  // --- URL-synced Filters ---
  const handleSellerFilter = (value: string) => {
    const params = new URLSearchParams(searchParams.toString());
    if (value === 'all') {
      params.delete('prospectId');
    } else {
      params.set('prospectId', value);
    }
    params.delete('listingId');
    router.push(`?${params.toString()}`);
  };

  const handleScopeFilter = (value: string) => {
    const params = new URLSearchParams(searchParams.toString());
    if (value === 'new') {
      params.delete('scope');
    } else {
      params.set('scope', value);
    }
    params.delete('listingId');
    params.delete('contactId');
    router.push(`?${params.toString()}`);
  };

  const handleSearch = (q: string) => {
    const params = new URLSearchParams(searchParams.toString());
    if (q) {
      params.set('q', q);
    } else {
      params.delete('q');
    }
    params.delete('listingId');
    params.delete('contactId');
    router.push(`?${params.toString()}`);
  };

  const handleSellerTypeFilter = (value: string) => {
    const params = new URLSearchParams(searchParams.toString());
    if (!value || value === 'all') {
      params.delete('sellerType');
    } else {
      params.set('sellerType', value);
    }
    params.delete('listingId');
    params.delete('contactId');
    router.push(`?${params.toString()}`);
  };

  const onSearch = useDebouncedCallback((term: string) => handleSearch(term.trim()), 350);

  const currentScope = searchParams.get('scope') || 'new';
  const currentSearch = searchParams.get('q') || '';
  const currentSellerType = (searchParams.get('sellerType') as ProspectSellerTypeFilter) || 'all';

  // Build seller options from prospects (for properties view filter)
  const sellerOptions = prospects
    .filter(p => p.name)
    .map(p => ({ id: p.id, name: p.name!, count: p.scrapedListingsCount }));

  const feedItems = currentView === 'properties' ? listings : prospects;
  const feedTotal = currentView === 'properties' ? listingsTotal : prospectsTotal;
  const bulkItemLabel = currentView === 'properties' ? 'listings' : 'sellers';
  const allRenderedSelected = feedItems.length > 0 && feedItems.every((item) => selectedBulkIds.includes(item.id));
  const selectAllLabel = allRenderedSelected ? `Deselect all ${bulkItemLabel}` : `Select all ${bulkItemLabel} shown`;
  const hasCriteria = Boolean(currentSearch || currentSellerType !== 'all' || selectedProspectId || currentScope !== 'new');

  return (
    <>
      <div className="sr-only" role="status" aria-live="polite">
        {isPending ? 'Updating prospecting records' : ''}
      </div>
      <CompanyLinkDialog
        prospectId={companySelectionFlow?.prospectId || null}
        open={Boolean(companySelectionFlow)}
        onOpenChange={(open) => {
          if (!open) setCompanySelectionFlow(null);
        }}
        optionsOverride={companySelectionFlow?.options || null}
        onSubmitSelection={handleConfirmCompanySelection}
        submitLabel="Continue accepting"
      />
      <div className="flex min-w-0 flex-col gap-3 px-3 pb-3 md:h-full md:min-h-0 md:flex-row md:overflow-hidden md:px-4">
        {/* Left pane: the feed */}
        <section aria-label="Items to review" className="flex max-h-[70vh] min-h-0 w-full shrink-0 flex-col overflow-hidden rounded-[var(--form-radius-block)] bg-form-soft md:h-full md:max-h-none md:w-[clamp(320px,26vw,380px)]">
          <div className="grid gap-2 p-2.5">
            <SegmentedControl
              label="What to review"
              value={currentView}
              onChange={(v) => switchView(v as FeedView)}
              className="fm-segmented--fill"
              options={[
                { value: 'properties', label: <span className="inline-flex items-center gap-1.5"><Home className="h-3.5 w-3.5" aria-hidden="true" />Properties</span> },
                { value: 'contacts', label: <span className="inline-flex items-center gap-1.5"><Users className="h-3.5 w-3.5" aria-hidden="true" />Sellers</span> },
              ]}
            />

            <SearchField
              key={currentView}
              label={currentView === 'properties' ? 'Search listings' : 'Search sellers'}
              placeholder={currentView === 'properties' ? 'Search listings' : 'Search sellers'}
              defaultValue={currentSearch}
              onChange={(e) => onSearch(e.target.value)}
            />

            <div className="grid grid-cols-2 gap-2">
              <Select value={currentScope} onValueChange={handleScopeFilter}>
                <SelectTrigger className="h-10 text-xs" aria-label="Which to show">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="new">New</SelectItem>
                  <SelectItem value="accepted">Accepted</SelectItem>
                  <SelectItem value="rejected">Rejected</SelectItem>
                  <SelectItem value="all">All</SelectItem>
                </SelectContent>
              </Select>
              <Select value={currentSellerType} onValueChange={handleSellerTypeFilter}>
                <SelectTrigger className="h-10 text-xs" aria-label="Seller type">
                  <SelectValue placeholder="All sellers" />
                </SelectTrigger>
                <SelectContent>
                  {SELLER_TYPE_FILTERS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>{option.value === 'all' ? 'All seller types' : option.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {currentView === 'properties' && (
              <Select value={selectedProspectId || 'all'} onValueChange={handleSellerFilter}>
                <SelectTrigger className="h-10 text-xs" aria-label="Seller">
                  <Filter className="mr-1.5 h-3 w-3 text-form-muted" aria-hidden="true" />
                  <SelectValue placeholder="All sellers" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All sellers</SelectItem>
                  {sellerOptions.map(s => (
                    <SelectItem key={s.id} value={s.id}>{s.name} ({s.count})</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>

          {/* Count, or bulk actions when something is selected */}
          <div className="flex shrink-0 items-center justify-between gap-2 px-3 py-1.5">
            {selectedBulkIds.length > 0 ? (
              <>
                <label className="fm-check" style={{ alignItems: 'center' }}>
                  <input type="checkbox" checked={allRenderedSelected} onChange={(e) => selectAllRendered(e.target.checked)} aria-label={selectAllLabel} />
                  <span>{selectedBulkIds.length} selected</span>
                </label>
                <div className="flex items-center gap-1">
                  <FormButton variant="ghost" size="sm" onClick={handleBulkReject} disabled={isPending} icon={<XCircle className="h-4 w-4" aria-hidden="true" />} aria-label={`Reject selected ${bulkItemLabel}`}>Reject</FormButton>
                  {currentView === 'properties' && (
                    <FormButton variant="surface" size="sm" onClick={handleBulkAccept} disabled={isPending} icon={<CheckCircle2 className="h-4 w-4" aria-hidden="true" />} aria-label="Accept selected listings">Accept</FormButton>
                  )}
                </div>
              </>
            ) : (
              <>
                <span className="fm-meta">{feedTotal} {currentView === 'properties' ? (feedTotal === 1 ? 'listing' : 'listings') : (feedTotal === 1 ? 'seller' : 'sellers')}</span>
                {feedItems.length > 0 && (
                  <label className="fm-check" style={{ alignItems: 'center' }}>
                    <input type="checkbox" checked={false} onChange={(e) => selectAllRendered(e.target.checked)} aria-label={selectAllLabel} />
                    <span className="fm-meta">Select all {feedItems.length}</span>
                  </label>
                )}
              </>
            )}
          </div>

          {/* Cards */}
          <ScrollArea className="min-h-0 flex-1">
            {feedItems.length === 0 ? (
              <div className="grid justify-items-center gap-1 p-8 text-center">
                <Sparkles className="mb-2 h-8 w-8 text-form-muted" aria-hidden="true" />
                <h2 className="fm-h4">{hasCriteria ? 'Nothing matches' : 'You are all caught up'}</h2>
                <p className="fm-meta">
                  {hasCriteria
                    ? `No ${currentView === 'properties' ? 'listings' : 'sellers'} match these filters. Change the filters, or choose All.`
                    : `No ${currentView === 'properties' ? 'listings' : 'sellers'} are waiting for review. New ones appear after the next scrape.`}
                </p>
              </div>
            ) : (
              <ul className="grid gap-0.5 px-1.5 pb-2" style={{ listStyle: 'none', margin: 0 }}>
                {currentView === 'properties'
                  ? listings.map((item, idx) => (
                    <li key={item.id}>
                      <ListingFeedCard
                        listing={item}
                        isSelected={idx === selectedIndex}
                        onClick={() => selectItem(idx)}
                        isBulkSelected={selectedBulkIds.includes(item.id)}
                        onBulkSelect={(checked) => toggleBulkSelect(item.id, checked === true)}
                      />
                    </li>
                  ))
                  : prospects.map((item, idx) => (
                    <li key={item.id}>
                      <ContactFeedCard
                        prospect={item}
                        isSelected={idx === selectedIndex}
                        onClick={() => selectItem(idx)}
                        isBulkSelected={selectedBulkIds.includes(item.id)}
                        onBulkSelect={(checked) => toggleBulkSelect(item.id, checked === true)}
                      />
                    </li>
                  ))}
              </ul>
            )}
          </ScrollArea>
          <p className="fm-meta hidden shrink-0 px-3 py-2 md:block">
            Keys: J and K move, A accepts, R rejects.
          </p>
        </section>

        {/* Right pane: the detail */}
        <section aria-label="Details" className="flex h-[78vh] min-w-0 flex-1 flex-col overflow-hidden rounded-[var(--form-radius-block)] bg-form-surface md:h-full md:min-h-0">
          {currentView === 'properties' ? (
            <ProspectDetailPanel
              listing={selectedListing}
              onAccept={handleAcceptListing}
              onReject={handleRejectListing}
              isPending={isPending}
            />
          ) : (
            <ContactDetailPanel
              prospect={selectedProspect}
              onAccept={handleAcceptContact}
              onReject={handleRejectContact}
              isPending={isPending}
              locationId={locationId}
            />
          )}
        </section>
      </div>
    </>
  );
}
