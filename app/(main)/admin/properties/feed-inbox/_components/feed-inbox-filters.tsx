'use client';

import { useEffect, useState, useTransition } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useDebouncedCallback } from 'use-debounce';
import { Filter, RotateCcw } from 'lucide-react';
import { FormButton } from '@/components/form/button';
import { SearchField, SegmentedControl } from '@/components/form/controls';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import type { FeedInboxFeedOption } from '@/lib/properties/feed-inbox-repository';
import { cn } from '@/lib/utils';

const SCOPES = [
    { value: 'needs-review', label: 'Needs review' },
    { value: 'all-feed', label: 'All feed listings' },
] as const;

const MISSING_OPTIONS = [
    { value: 'all', label: 'Any listing' },
    { value: 'any_critical', label: 'Missing any key detail' },
    { value: 'no_price', label: 'No price' },
    { value: 'no_description', label: 'No description' },
    { value: 'no_location', label: 'No location' },
    { value: 'no_images', label: 'No photos' },
];

const STATUS_OPTIONS = [
    { value: 'Active', label: 'Available' },
    { value: 'Reserved', label: 'Under offer' },
    { value: 'Sold', label: 'Sold' },
    { value: 'Rented', label: 'Rented' },
    { value: 'Withdrawn', label: 'Withdrawn' },
];
const PUBLICATION_OPTIONS = [
    { value: 'Published', label: 'On website' },
    { value: 'Pending', label: 'Needs review' },
    { value: 'Draft', label: 'Draft' },
    { value: 'Unlisted', label: 'Hidden' },
];

function shortFeedLabel(feed: FeedInboxFeedOption) {
    try {
        return `${feed.companyName} - ${new URL(feed.url).hostname}`;
    } catch {
        return `${feed.companyName} - Feed`;
    }
}

/** Search, queue and filters on one row; phones get a Filters sheet. All choices live in the URL. */
export function FeedInboxFilters({ feeds }: { feeds: FeedInboxFeedOption[] }) {
    const router = useRouter();
    const pathname = usePathname();
    const searchParams = useSearchParams();
    const [isPending, startTransition] = useTransition();
    const urlQuery = searchParams.get('q') || '';
    const [query, setQuery] = useState(urlQuery);
    useEffect(() => { setQuery(urlQuery); }, [urlQuery]);

    const scope = searchParams.get('scope') === 'all-feed' ? 'all-feed' : 'needs-review';
    const isNeedsReview = scope === 'needs-review';

    const update = (updates: Record<string, string | null>) => {
        const params = new URLSearchParams(searchParams.toString());
        for (const [key, value] of Object.entries(updates)) {
            if (!value || value === 'all') params.delete(key);
            else params.set(key, value);
        }
        params.delete('skip');
        const qs = params.toString();
        startTransition(() => router.push(qs ? `${pathname}?${qs}` : pathname));
    };

    const onSearch = useDebouncedCallback((term: string) => update({ q: term.trim() || null }), 350);
    const changeScope = (value: string) => update({ scope: value, ...(value === 'needs-review' ? { publicationStatus: null } : {}) });

    const filterCount = ['feedId', 'missing', 'status', 'publicationStatus'].filter((k) => searchParams.get(k) && !(k === 'publicationStatus' && isNeedsReview)).length;
    const hasAny = Boolean(urlQuery) || filterCount > 0 || !isNeedsReview;
    const clearAll = () => { setQuery(''); startTransition(() => router.push(pathname)); };
    const trigger = (active: boolean, extra?: string) => cn('h-10 text-xs', !active && 'text-muted-foreground', extra);

    const selects = (full?: boolean) => (
        <>
            <Select value={searchParams.get('feedId') || 'all'} onValueChange={(v) => update({ feedId: v })}>
                <SelectTrigger aria-label="Feed" className={trigger(Boolean(searchParams.get('feedId')), full ? 'w-full' : 'w-[180px]')}><SelectValue placeholder="All feeds" /></SelectTrigger>
                <SelectContent>
                    <SelectItem value="all">All feeds</SelectItem>
                    {feeds.map((feed) => <SelectItem key={feed.id} value={feed.id}>{shortFeedLabel(feed)}</SelectItem>)}
                </SelectContent>
            </Select>
            <Select value={searchParams.get('missing') || 'all'} onValueChange={(v) => update({ missing: v })}>
                <SelectTrigger aria-label="Missing details" className={trigger(Boolean(searchParams.get('missing')), full ? 'w-full' : 'w-[190px]')}><SelectValue /></SelectTrigger>
                <SelectContent>{MISSING_OPTIONS.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
            </Select>
            <Select value={searchParams.get('status') || 'all'} onValueChange={(v) => update({ status: v })}>
                <SelectTrigger aria-label="Listing status" className={trigger(Boolean(searchParams.get('status')), full ? 'w-full' : 'w-[140px]')}><SelectValue placeholder="Any status" /></SelectTrigger>
                <SelectContent>
                    <SelectItem value="all">Any status</SelectItem>
                    {STATUS_OPTIONS.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                </SelectContent>
            </Select>
            <Select value={isNeedsReview ? 'Pending' : (searchParams.get('publicationStatus') || 'all')} onValueChange={(v) => update({ publicationStatus: v })} disabled={isNeedsReview}>
                <SelectTrigger aria-label={isNeedsReview ? 'Website visibility (fixed to Needs review in this queue)' : 'Website visibility'} className={trigger(!isNeedsReview && Boolean(searchParams.get('publicationStatus')), full ? 'w-full' : 'w-[160px]')}>
                    <SelectValue placeholder="Any visibility" />
                </SelectTrigger>
                <SelectContent>
                    <SelectItem value="all">Any visibility</SelectItem>
                    {PUBLICATION_OPTIONS.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                </SelectContent>
            </Select>
        </>
    );

    const queue = (
        <div className="max-w-full overflow-x-auto">
            <SegmentedControl label="Queue" value={scope} onChange={changeScope} options={SCOPES} />
        </div>
    );

    return (
        <div className="grid gap-3" aria-busy={isPending || undefined}>
            <div className="fm-toolbar flex-wrap lg:flex-nowrap">
                <SearchField
                    label="Search feed listings"
                    placeholder="Title, reference or feed ID"
                    value={query}
                    onChange={(e) => { setQuery(e.target.value); onSearch(e.target.value); }}
                    slashShortcut
                    className="min-w-0 flex-1 lg:max-w-[20rem]"
                />
                <div className="hidden lg:block">{queue}</div>
                <div className="hidden lg:flex items-center gap-2 flex-wrap">
                    {selects()}
                    {hasAny && <FormButton variant="ghost" onClick={clearAll} icon={<RotateCcw className="h-4 w-4" aria-hidden="true" />}>Clear</FormButton>}
                </div>
                <div className="lg:hidden shrink-0">
                    <Sheet>
                        <SheetTrigger asChild>
                            <FormButton variant="surface" icon={<Filter className="h-4 w-4" aria-hidden="true" />}>Filters{filterCount > 0 ? ` (${filterCount})` : ''}</FormButton>
                        </SheetTrigger>
                        <SheetContent side="bottom" className="h-[85vh] p-0 flex flex-col">
                            <SheetHeader className="p-4 pb-2"><SheetTitle className="text-left">Filter feed listings</SheetTitle></SheetHeader>
                            <div className="flex-1 overflow-y-auto p-4 space-y-6">
                                <div className="space-y-3"><h4 className="fm-label"><span>Queue</span></h4>{queue}</div>
                                <div className="space-y-3"><h4 className="fm-label"><span>Narrow down</span></h4><div className="grid gap-3">{selects(true)}</div></div>
                                {isNeedsReview && <p className="fm-meta">The Needs review queue only shows listings waiting for review, so website visibility is fixed. Choose All feed listings to filter by it.</p>}
                            </div>
                            <div className="p-4 mt-auto flex justify-between gap-2">
                                {hasAny ? <FormButton variant="ghost" onClick={clearAll}>Clear all</FormButton> : <span />}
                                <SheetTrigger asChild><FormButton variant="primary">Show results</FormButton></SheetTrigger>
                            </div>
                        </SheetContent>
                    </Sheet>
                </div>
            </div>
        </div>
    );
}
