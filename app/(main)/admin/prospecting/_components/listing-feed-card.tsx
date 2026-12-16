'use client';

import { type ScrapedListingRow } from '@/lib/leads/scraped-listing-repository';
import { Building2, Home } from 'lucide-react';
import { cn } from '@/lib/utils';
import { prospectingReviewLabel, resolveProspectingReviewState, sellerTypeLabel } from '@/lib/leads/prospecting-status';
import { StudioTime } from '@/app/(main)/studio/_components/studio-time';

interface ListingFeedCardProps {
  listing: ScrapedListingRow;
  isSelected: boolean;
  onClick: () => void;
  isBulkSelected?: boolean;
  onBulkSelect?: (checked: boolean) => void;
}

export function ListingFeedCard({ listing, isSelected, onClick, isBulkSelected, onBulkSelect }: ListingFeedCardProps) {
  const reviewState = resolveProspectingReviewState({ listingStatus: listing.status, prospectStatus: listing.prospectStatus });
  const isNew = reviewState === 'new';
  const thumb = listing.thumbnails?.[0] || listing.images?.[0];
  const title = listing.title || 'Untitled listing';

  return (
    <div
      className={cn('flex items-start gap-2 rounded-[var(--form-radius-field)] p-2.5 transition-colors', isSelected ? 'bg-form-soft' : 'hover:bg-form-soft', !isNew && !isSelected && 'opacity-70')}
      data-selected={isSelected || undefined}
    >
      <input
        type="checkbox"
        className="mt-6 h-4 w-4 shrink-0"
        style={{ accentColor: 'var(--form-ink)' }}
        checked={Boolean(isBulkSelected)}
        onChange={(e) => onBulkSelect?.(e.target.checked)}
        aria-label={`Select listing ${title}`}
      />

      <button
        type="button"
        onClick={onClick}
        aria-current={isSelected ? 'true' : undefined}
        aria-label={`Review listing ${title}`}
        className="flex min-w-0 flex-1 items-start gap-3 rounded-[var(--form-radius-chip)] text-left focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--form-focus)]"
      >
        <span className="fm-thumb" style={{ width: '4.5rem', height: '3.75rem' }}>
          {thumb ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={thumb} alt="" loading="lazy" />
          ) : (
            <span className="fm-property-media-empty" aria-hidden="true"><Home className="h-4 w-4" /></span>
          )}
        </span>

        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="flex items-start justify-between gap-2">
            <span className="line-clamp-1 text-[length:var(--form-text-control)] font-[var(--form-weight-heading)]">{title}</span>
            <span className="flex shrink-0 gap-1">
              {listing.isExpired && <span className="fm-tag fm-tag--warn">Expired</span>}
              {!isNew && <span className={cn('fm-tag', reviewState === 'accepted' && 'fm-tag--ok', reviewState === 'rejected' && 'fm-tag--warn')}>{prospectingReviewLabel(reviewState)}</span>}
            </span>
          </span>
          <span className="fm-meta truncate">
            <strong style={{ color: 'var(--form-ink)' }}>{listing.price ? `€${listing.price.toLocaleString('en-GB')}` : 'Price on request'}</strong>
            {' · '}{listing.locationText || 'No location'}
            {listing.bedrooms !== null && listing.bedrooms !== undefined ? ` · ${listing.bedrooms} ${listing.bedrooms === 1 ? 'bed' : 'beds'}` : ''}
            {listing.propertyArea !== null && listing.propertyArea !== undefined ? ` · ${listing.propertyArea} m²` : ''}
          </span>
          <span className="fm-meta flex items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-1">
              <Building2 className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{listing.prospectName || 'Unknown seller'} · {sellerTypeLabel(listing.effectiveSellerType)}</span>
            </span>
            <span className="shrink-0"><StudioTime value={listing.createdAt} style="date" /></span>
          </span>
        </span>
      </button>
    </div>
  );
}
