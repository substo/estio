'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState, useTransition } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import { ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react';
import { FormButton, formButtonClass } from '@/components/form/button';
import { EmptyState } from '@/components/form/content';
import { StudioTime } from '@/app/(main)/studio/_components/studio-time';
import { bulkUpdateFeedInboxPropertiesAction } from '@/app/(main)/admin/properties/actions';
import type { FeedInboxPropertyRow } from '@/lib/properties/feed-inbox-repository';
import {
    feedSyncLabel, formatPropertyPrice, propertyPublicationLabel, propertyStatusLabel, propertyStatusTone,
} from '@/lib/properties/property-labels';

type BulkAction = 'publish' | 'draft' | 'pending' | 'withdraw';

interface FeedInboxTableProps {
    items: FeedInboxPropertyRow[];
    total: number;
    limit: number;
    skip: number;
    locationId: string;
    timeZone?: string | null;
    hasFilters?: boolean;
    hasFeeds?: boolean;
    scope?: 'needs-review' | 'all-feed';
}

function shortFeedName(row: FeedInboxPropertyRow) {
    if (!row.feedUrl) return row.feedCompanyName || 'Unknown feed';
    try {
        return `${row.feedCompanyName || 'Feed'} · ${new URL(row.feedUrl).hostname}`;
    } catch {
        return row.feedCompanyName || row.feedUrl;
    }
}

function missingDetails(row: FeedInboxPropertyRow) {
    const list: string[] = [];
    if (!row.price) list.push('No price');
    if (!row.propertyLocation) list.push('No location');
    if (row.imageCount === 0) list.push('No photos');
    return list;
}

const DONE_WORDS: Record<BulkAction, string> = {
    publish: 'published on the website',
    draft: 'moved to draft',
    pending: 'marked as needing review',
    withdraw: 'withdrawn and hidden from the website',
};

export function FeedInboxTable({ items, total, limit, skip, locationId, timeZone, hasFilters = false, hasFeeds = true, scope = 'needs-review' }: FeedInboxTableProps) {
    const router = useRouter();
    const searchParams = useSearchParams();
    const [isPending, startTransition] = useTransition();
    const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
    const [error, setError] = useState<string | null>(null);

    useEffect(() => { setSelectedIds(new Set()); }, [items]);

    const totalPages = Math.max(1, Math.ceil(total / limit));
    const currentPage = Math.floor(skip / limit) + 1;
    const allSelected = items.length > 0 && selectedIds.size === items.length;
    const selectedCount = selectedIds.size;
    const selectedArray = useMemo(() => Array.from(selectedIds), [selectedIds]);

    const handlePageChange = (page: number) => {
        const params = new URLSearchParams(searchParams.toString());
        params.set('skip', String((page - 1) * limit));
        router.push(`?${params.toString()}`);
    };

    const toggleRow = (id: string, checked: boolean) => {
        setSelectedIds((prev) => {
            const next = new Set(prev);
            if (checked) next.add(id); else next.delete(id);
            return next;
        });
    };
    const toggleAll = (checked: boolean) => setSelectedIds(checked ? new Set(items.map((item) => item.id)) : new Set());

    const runBulkAction = (action: BulkAction, ids = selectedArray) => {
        if (ids.length === 0) return;
        setError(null);
        startTransition(async () => {
            try {
                const result = await bulkUpdateFeedInboxPropertiesAction({ propertyIds: ids, locationId, action });
                if (result.updatedCount === 0) {
                    toast.message('Nothing changed. These listings may no longer be from a feed.');
                } else {
                    toast.success(`${result.updatedCount} ${result.updatedCount === 1 ? 'property' : 'properties'} ${DONE_WORDS[action]}.`);
                }
                setSelectedIds(new Set());
                router.refresh();
            } catch (err) {
                console.error('Feed inbox bulk action failed:', err);
                setError('The change was not saved. Check your connection and try again.');
            }
        });
    };

    if (items.length === 0) {
        return (
            <EmptyState
                title={hasFilters ? 'No feed listings match these filters' : scope === 'needs-review' ? 'Nothing is waiting for review' : 'No feed listings yet'}
                action={hasFilters
                    ? <Link href="/admin/properties/feed-inbox" className={formButtonClass({ variant: 'surface' })}>Clear filters</Link>
                    : !hasFeeds
                        ? <Link href="/admin/companies" className={formButtonClass({ variant: 'surface' })}>Open companies</Link>
                        : undefined}
            >
                {hasFilters
                    ? 'Change or clear the search and filters to see more listings.'
                    : !hasFeeds
                        ? 'You have not connected an XML feed. Add one on a company page, and its listings will arrive here for review.'
                        : scope === 'needs-review'
                            ? 'New listings from your XML feeds will appear here. Choose All feed listings to see the ones you already reviewed.'
                            : 'Your feeds have not brought in any listings yet. They arrive here after the next feed check.'}
            </EmptyState>
        );
    }

    const rowButtons = (row: FeedInboxPropertyRow) => (
        <>
            <FormButton variant="ghost" size="sm" disabled={isPending} onClick={() => runBulkAction('publish', [row.id])} aria-label={`Publish ${row.title}`}>Publish</FormButton>
            <FormButton variant="ghost" size="sm" disabled={isPending} onClick={() => runBulkAction('withdraw', [row.id])} aria-label={`Withdraw ${row.title}`}>Withdraw</FormButton>
            <Link href={`/admin/properties/${row.id}/view`} className={formButtonClass({ variant: 'ghost', size: 'sm' })} aria-label={`Open ${row.title}`}>
                <ExternalLink className="h-4 w-4" aria-hidden="true" />Open
            </Link>
        </>
    );

    const tags = (row: FeedInboxPropertyRow) => {
        const tone = propertyStatusTone(row.status);
        return (
            <div className="flex flex-wrap gap-1">
                <span className={`fm-tag${tone === 'ok' ? ' fm-tag--ok' : tone === 'warn' ? ' fm-tag--warn' : ''}`}>{propertyStatusLabel(row.status)}</span>
                <span className="fm-tag">{propertyPublicationLabel(row.publicationStatus)}</span>
            </div>
        );
    };

    return (
        <div className="grid gap-4" aria-busy={isPending || undefined}>
            <div className="fm-panel" style={{ gridAutoFlow: 'row' }}>
                <div className="fm-split">
                    <label className="fm-check" style={{ alignItems: 'center' }}>
                        <input type="checkbox" checked={allSelected} onChange={(e) => toggleAll(e.target.checked)} />
                        <span>{selectedCount > 0 ? `${selectedCount} selected` : `Select all ${items.length} on this page`}</span>
                    </label>
                    <div className="flex flex-wrap gap-2">
                        <FormButton size="sm" variant="surface" disabled={selectedCount === 0 || isPending} onClick={() => runBulkAction('draft')}>Move to draft</FormButton>
                        <FormButton size="sm" variant="surface" disabled={selectedCount === 0 || isPending} onClick={() => runBulkAction('pending')}>Needs review</FormButton>
                        <FormButton size="sm" variant="surface" disabled={selectedCount === 0 || isPending} onClick={() => runBulkAction('withdraw')}>Withdraw</FormButton>
                        <FormButton size="sm" variant="primary" loading={isPending} disabled={selectedCount === 0} onClick={() => runBulkAction('publish')}>Publish selected</FormButton>
                    </div>
                </div>
                {selectedCount === 0 && <p className="fm-meta">Select listings to publish, draft or withdraw them together. Publish puts a listing on your website. Withdraw hides it.</p>}
                {error && <p className="fm-panel fm-panel--danger" role="alert">{error}</p>}
            </div>

            <div className="fm-table-wrap fm-table-wrap--cards">
                <table className="fm-table min-w-[900px]">
                    <caption className="fm-sr">Listings from XML feeds in the active Location</caption>
                    <thead>
                        <tr>
                            <th scope="col"><span className="fm-sr">Select</span></th>
                            <th scope="col">Listing</th>
                            <th scope="col">Feed</th>
                            <th scope="col">Needs attention</th>
                            <th scope="col">State</th>
                            <th scope="col">Price</th>
                            <th scope="col">Photos</th>
                            <th scope="col">Last seen in feed</th>
                            <th scope="col"><span className="fm-sr">Actions</span></th>
                        </tr>
                    </thead>
                    <tbody>
                        {items.map((row) => {
                            const missing = missingDetails(row);
                            return (
                                <tr key={row.id}>
                                    <td>
                                        <input type="checkbox" className="h-4 w-4" style={{ accentColor: 'var(--form-ink)' }} checked={selectedIds.has(row.id)} onChange={(e) => toggleRow(row.id, e.target.checked)} aria-label={`Select ${row.title}`} />
                                    </td>
                                    <td>
                                        <div className="max-w-[260px]">
                                            <Link href={`/admin/properties/${row.id}/view`} className="fm-link-strong" title={row.title}>{row.title}</Link>
                                            <div className="fm-meta truncate">{row.reference || row.slug}</div>
                                        </div>
                                    </td>
                                    <td>
                                        <div className="max-w-[200px] truncate" title={row.feedUrl || undefined}>{shortFeedName(row)}</div>
                                        <div className="fm-meta">{feedSyncLabel(row.feedSyncStatus)}</div>
                                    </td>
                                    <td>
                                        {missing.length === 0 ? <span className="fm-meta">Complete</span> : (
                                            <div className="flex flex-wrap gap-1">{missing.map((tag) => <span key={tag} className="fm-tag fm-tag--warn">{tag}</span>)}</div>
                                        )}
                                    </td>
                                    <td>{tags(row)}</td>
                                    <td className="whitespace-nowrap">{formatPropertyPrice(row.price, row.currency, row.goal)}</td>
                                    <td>{row.imageCount}</td>
                                    <td className="whitespace-nowrap">{row.feedLastSeenAt ? <StudioTime value={row.feedLastSeenAt} timeZone={timeZone} style="date" /> : <span className="fm-meta">Never</span>}</td>
                                    <td><div className="flex justify-end gap-1">{rowButtons(row)}</div></td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>

            <ul className="fm-phone-cards" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                {items.map((row) => {
                    const missing = missingDetails(row);
                    return (
                        <li key={row.id} className="fm-panel" style={{ gap: '0.6rem' }}>
                            <label className="fm-check" style={{ alignItems: 'flex-start' }}>
                                <input type="checkbox" checked={selectedIds.has(row.id)} onChange={(e) => toggleRow(row.id, e.target.checked)} />
                                <span>
                                    <span className="fm-link-strong" style={{ fontWeight: 'var(--form-weight-heading)' }}>{row.title}</span>
                                    <span className="fm-meta" style={{ display: 'block' }}>{row.reference || row.slug} · {shortFeedName(row)}</span>
                                </span>
                            </label>
                            <div className="flex flex-wrap items-center gap-1.5">
                                {tags(row)}
                                {missing.map((tag) => <span key={tag} className="fm-tag fm-tag--warn">{tag}</span>)}
                            </div>
                            <p className="fm-meta">{formatPropertyPrice(row.price, row.currency, row.goal)} · {row.imageCount} {row.imageCount === 1 ? 'photo' : 'photos'}</p>
                            <div className="flex flex-wrap gap-1">{rowButtons(row)}</div>
                        </li>
                    );
                })}
            </ul>

            {totalPages > 1 && (
                <nav className="fm-split" aria-label="Feed inbox pages">
                    <p className="fm-meta">Showing {skip + 1} to {Math.min(skip + limit, total)} of {total}</p>
                    <div className="flex flex-wrap items-center gap-2">
                        <FormButton variant="surface" size="sm" onClick={() => handlePageChange(currentPage - 1)} disabled={currentPage <= 1} icon={<ChevronLeft className="h-4 w-4" aria-hidden="true" />}>Previous</FormButton>
                        <span className="fm-meta" aria-current="page">Page {currentPage} of {totalPages}</span>
                        <FormButton variant="surface" size="sm" onClick={() => handlePageChange(currentPage + 1)} disabled={currentPage >= totalPages}>Next<ChevronRight className="h-4 w-4" aria-hidden="true" /></FormButton>
                    </div>
                </nav>
            )}
        </div>
    );
}
