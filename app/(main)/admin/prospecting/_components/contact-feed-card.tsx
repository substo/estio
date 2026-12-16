'use client';

import { type ProspectInboxRow } from '@/lib/leads/prospect-repository';
import { Home, Phone } from 'lucide-react';
import { cn } from '@/lib/utils';
import { prospectingReviewLabel, resolveProspectingReviewState, sellerTypeLabel } from '@/lib/leads/prospecting-status';
import { StudioTime } from '@/app/(main)/studio/_components/studio-time';

interface ContactFeedCardProps {
  prospect: ProspectInboxRow;
  isSelected: boolean;
  onClick: () => void;
  isBulkSelected?: boolean;
  onBulkSelect?: (checked: boolean) => void;
}

export function ContactFeedCard({ prospect, isSelected, onClick, isBulkSelected, onBulkSelect }: ContactFeedCardProps) {
  const reviewState = resolveProspectingReviewState({ prospectStatus: prospect.status });
  const isNew = reviewState === 'new';
  const thumb = prospect.scrapedListings?.[0]?.thumbnails?.[0] || prospect.scrapedListings?.[0]?.images?.[0];
  const name = prospect.name || 'Unknown seller';
  const count = prospect.scrapedListingsCount;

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
        aria-label={`Select seller ${name}`}
      />

      <button
        type="button"
        onClick={onClick}
        aria-current={isSelected ? 'true' : undefined}
        aria-label={`Review seller ${name}`}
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
            <span className="line-clamp-1 text-[length:var(--form-text-control)] font-[var(--form-weight-heading)]">{name}</span>
            {!isNew && <span className={cn('fm-tag shrink-0', reviewState === 'accepted' && 'fm-tag--ok', reviewState === 'rejected' && 'fm-tag--warn')}>{prospectingReviewLabel(reviewState)}</span>}
          </span>
          <span className="fm-meta truncate">{sellerTypeLabel(prospect.effectiveSellerType)} · {count} {count === 1 ? 'listing' : 'listings'}</span>
          <span className="fm-meta flex items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-1">
              {prospect.phone ? <><Phone className="h-3 w-3 shrink-0" aria-hidden="true" /><span className="truncate">{prospect.phone}</span></> : <span>No phone number</span>}
            </span>
            <span className="shrink-0"><StudioTime value={prospect.createdAt} style="date" /></span>
          </span>
        </span>
      </button>
    </div>
  );
}
