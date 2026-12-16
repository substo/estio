'use client';

import { useRouter, useSearchParams, usePathname } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import { useDebouncedCallback } from 'use-debounce';
import { ChevronDown, Filter, LayoutGrid, List, RotateCcw } from 'lucide-react';
import { FormButton } from '@/components/form/button';
import { SearchField, SegmentedControl } from '@/components/form/controls';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/select';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { PRICE_RANGES, PROPERTY_CONDITIONS, PROPERTY_SOURCES, PROPERTY_FILTERS } from '@/lib/properties/filter-constants';
import { cn } from '@/lib/utils';
import { PropertyTypeFilter } from './property-type-filter';
import { LocationFilter } from './location-filter';
import { BedroomsFilter } from './bedrooms-filter';
import { FeaturesFilter } from './features-filter';
import { OwnerFilter } from './owner-filter';

const VIEWS = [
    { value: 'inventory', label: 'Inventory' },
    { value: 'feed-inbox', label: 'Feed inbox' },
    { value: 'feed-managed', label: 'Feed managed' },
    { value: 'all', label: 'All' },
] as const;

type ViewValue = (typeof VIEWS)[number]['value'];

/** Query keys that count as an active filter (not search, view or layout). */
const FILTER_KEYS = [
    'publicationStatus', 'status', 'goal', 'condition', 'min_bedrooms', 'bedrooms', 'filterBy', 'source',
    'categories', 'category', 'types', 'subtype', 'locations', 'location', 'areas', 'features', 'min_price', 'max_price', 'owner', 'reference',
] as const;

function list(value: string | null): string[] {
    return value ? value.split(',').filter(Boolean) : [];
}

/**
 * Search, views and filters. Everything lives in the URL, so a filtered list can be shared and survives a reload.
 * Wide screens: one row (search, views, the two most used filters, More filters, layout). Phones: search plus a Filters sheet.
 */
export function PropertyFilters({ layout = 'grid', owners = [] }: { layout?: 'grid' | 'list'; owners?: { id: string; name: string }[] }) {
    const router = useRouter();
    const pathname = usePathname();
    const searchParams = useSearchParams();
    const [isPending, startTransition] = useTransition();
    const [moreOpen, setMoreOpen] = useState(false);
    const [query, setQuery] = useState(searchParams.get('q') || '');
    const [refText, setRefText] = useState(searchParams.get('reference') || '');

    // Keep the box in step when the URL changes from elsewhere (Clear, back button).
    const urlQuery = searchParams.get('q') || '';
    useEffect(() => { setQuery(urlQuery); }, [urlQuery]);
    const urlReference = searchParams.get('reference') || '';
    useEffect(() => { setRefText(urlReference); }, [urlReference]);

    const push = (params: URLSearchParams) => {
        params.delete('skip');
        const qs = params.toString();
        startTransition(() => router.push(qs ? `${pathname}?${qs}` : pathname));
    };

    const update = (updates: Record<string, string | null>) => {
        const params = new URLSearchParams(searchParams.toString());
        for (const [key, value] of Object.entries(updates)) {
            if (value === null || value === '' || value === 'all') params.delete(key);
            else params.set(key, value);
        }
        push(params);
    };

    const onSearch = useDebouncedCallback((term: string) => update({ q: term.trim() || null }), 350);
    const onReference = useDebouncedCallback((term: string) => update({ reference: term.trim() || null }), 350);

    const rawView = searchParams.get('view');
    const currentView: ViewValue = VIEWS.some((v) => v.value === rawView) ? (rawView as ViewValue) : 'inventory';

    const changeView = (next: ViewValue) => {
        const params = new URLSearchParams(searchParams.toString());
        params.set('view', next);
        // Each view presets source and publication, so older choices must not fight them.
        if (next === 'feed-inbox') { params.set('source', 'FEED'); params.set('publicationStatus', 'Pending'); }
        else if (next === 'feed-managed') { params.set('source', 'FEED'); params.delete('publicationStatus'); }
        else { params.delete('source'); params.delete('publicationStatus'); }
        push(params);
    };

    const selectedCategories = list(searchParams.get('categories')).length ? list(searchParams.get('categories')) : (searchParams.get('category') ? [searchParams.get('category')!] : []);
    const selectedSubtypes = list(searchParams.get('types')).length ? list(searchParams.get('types')) : (searchParams.get('subtype') ? [searchParams.get('subtype')!] : []);
    const selectedFeatures = list(searchParams.get('features'));
    const selectedDistricts = list(searchParams.get('locations')).length ? list(searchParams.get('locations')) : (searchParams.get('location') ? [searchParams.get('location')!] : []);
    const selectedAreas = list(searchParams.get('areas'));
    const selectedBedrooms = list(searchParams.get('bedrooms')).length ? list(searchParams.get('bedrooms')) : (searchParams.get('min_bedrooms') ? [searchParams.get('min_bedrooms')!] : []);

    const currentMin = searchParams.get('min_price') ? parseInt(searchParams.get('min_price')!, 10) : null;
    const currentMax = searchParams.get('max_price') ? parseInt(searchParams.get('max_price')!, 10) : null;
    const currentPriceRange = PRICE_RANGES.find((r) => r.min_price_eur === currentMin && r.max_price_eur === currentMax)?.key || 'all';

    const changePrice = (key: string) => {
        const range = PRICE_RANGES.find((r) => r.key === key);
        update({
            min_price: range && range.min_price_eur !== null ? String(range.min_price_eur) : null,
            max_price: range && range.max_price_eur !== null ? String(range.max_price_eur) : null,
        });
    };

    // The view's own presets (source, publication) are not "filters you chose", so they do not count.
    const presetKeys = currentView === 'feed-inbox' ? ['source', 'publicationStatus'] : currentView === 'feed-managed' ? ['source'] : [];
    const activeKeys = new Set<string>();
    for (const key of FILTER_KEYS) {
        if (presetKeys.includes(key)) continue;
        if (searchParams.get(key)) activeKeys.add(key === 'category' ? 'categories' : key === 'subtype' ? 'types' : key === 'location' ? 'locations' : key === 'min_bedrooms' ? 'bedrooms' : key === 'max_price' ? 'min_price' : key);
    }
    const filterCount = activeKeys.size;
    const moreCount = [...activeKeys].filter((k) => !['status', 'goal'].includes(k)).length;
    const hasAny = Boolean(urlQuery) || filterCount > 0 || currentView !== 'inventory';

    const clearAll = () => {
        setQuery('');
        setRefText('');
        setMoreOpen(false);
        startTransition(() => router.push(layout === 'list' ? `${pathname}?layout=list` : pathname));
    };

    const trigger = (active: boolean, extra?: string) => cn('h-9 text-xs', !active && 'text-muted-foreground', extra);

    const renderStatus = (className?: string) => (
        <Select value={searchParams.get('status') || 'all'} onValueChange={(v) => update({ status: v })}>
            <SelectTrigger aria-label="Status" className={trigger(Boolean(searchParams.get('status')), cn('w-[140px]', className))}><SelectValue placeholder="Status" /></SelectTrigger>
            <SelectContent>
                <SelectItem value="all">Any status</SelectItem>
                <SelectItem value="Active">Available</SelectItem>
                <SelectItem value="Reserved">Under offer</SelectItem>
                <SelectItem value="Sold">Sold</SelectItem>
                <SelectItem value="Rented">Rented</SelectItem>
                <SelectItem value="Withdrawn">Withdrawn</SelectItem>
            </SelectContent>
        </Select>
    );

    const renderGoal = (className?: string) => (
        <Select value={searchParams.get('goal') || 'all'} onValueChange={(v) => update({ goal: v })}>
            <SelectTrigger aria-label="For sale or for rent" className={trigger(Boolean(searchParams.get('goal')), cn('w-[130px]', className))}><SelectValue placeholder="Sale or rent" /></SelectTrigger>
            <SelectContent>
                <SelectItem value="all">Sale or rent</SelectItem>
                <SelectItem value="For Sale">For sale</SelectItem>
                <SelectItem value="For Rent">For rent</SelectItem>
            </SelectContent>
        </Select>
    );

    const renderMore = () => (
        <>
            <OwnerFilter owners={owners} selectedId={searchParams.get('owner')} onChange={(ownerId) => update({ owner: ownerId })} />
            <input
                type="search"
                aria-label="Reference number"
                placeholder="Ref. No. (part of it is enough)"
                value={refText}
                onChange={(e) => { setRefText(e.target.value); onReference(e.target.value); }}
                className={cn('fm-field h-9 w-full text-xs', !refText && 'text-muted-foreground')}
            />
            <Select value={searchParams.get('publicationStatus') || 'all'} onValueChange={(v) => update({ publicationStatus: v })}>
                <SelectTrigger aria-label="Website visibility" className={trigger(Boolean(searchParams.get('publicationStatus')), 'w-full')}><SelectValue placeholder="Website visibility" /></SelectTrigger>
                <SelectContent>
                    <SelectItem value="all">Any website visibility</SelectItem>
                    <SelectItem value="Published">On website</SelectItem>
                    <SelectItem value="Pending">Needs review</SelectItem>
                    <SelectItem value="Draft">Draft</SelectItem>
                    <SelectItem value="Unlisted">Hidden</SelectItem>
                </SelectContent>
            </Select>
            <PropertyTypeFilter
                selectedCategories={selectedCategories}
                selectedSubtypes={selectedSubtypes}
                onChange={(categories, subtypes) => update({
                    categories: categories.join(',') || null, types: subtypes.join(',') || null, category: null, subtype: null,
                })}
            />
            <LocationFilter
                selectedDistricts={selectedDistricts}
                selectedAreas={selectedAreas}
                onChange={(districts, areas) => update({
                    locations: districts.join(',') || null, areas: areas.join(',') || null, location: null, district: null,
                })}
            />
            <Select value={searchParams.get('condition') || 'all'} onValueChange={(v) => update({ condition: v })}>
                <SelectTrigger aria-label="Condition" className={trigger(Boolean(searchParams.get('condition')), 'w-full')}><SelectValue placeholder="Condition" /></SelectTrigger>
                <SelectContent>
                    <SelectItem value="all">Any condition</SelectItem>
                    {PROPERTY_CONDITIONS.map((c) => <SelectItem key={c.key} value={c.key}>{c.label}</SelectItem>)}
                </SelectContent>
            </Select>
            <BedroomsFilter
                selectedBedrooms={selectedBedrooms}
                onChange={(bedrooms) => update({ bedrooms: bedrooms.join(',') || null, min_bedrooms: null })}
            />
            <Select value={currentPriceRange} onValueChange={changePrice}>
                <SelectTrigger aria-label="Price range" className={trigger(currentPriceRange !== 'all', 'w-full')}><SelectValue placeholder="Price" /></SelectTrigger>
                <SelectContent>
                    <SelectItem value="all">Any price</SelectItem>
                    {PRICE_RANGES.map((range) => <SelectItem key={range.key} value={range.key}>{range.label}</SelectItem>)}
                </SelectContent>
            </Select>
            <FeaturesFilter
                selectedFeatures={selectedFeatures}
                onChange={(features) => update({ features: features.join(',') || null })}
            />
            <Select value={searchParams.get('source') || 'all'} onValueChange={(v) => update({ source: v })} disabled={currentView === 'feed-inbox' || currentView === 'feed-managed'}>
                <SelectTrigger aria-label="Where the listing came from" className={trigger(Boolean(searchParams.get('source')), 'w-full')}><SelectValue placeholder="Source" /></SelectTrigger>
                <SelectContent>
                    <SelectItem value="all">Any source</SelectItem>
                    {PROPERTY_SOURCES.map((s) => <SelectItem key={s.key} value={s.key}>{s.label}</SelectItem>)}
                </SelectContent>
            </Select>
            <Select value={searchParams.get('filterBy') || 'all'} onValueChange={(v) => update({ filterBy: v })}>
                <SelectTrigger aria-label="Find listings with missing details" className={trigger(Boolean(searchParams.get('filterBy')), 'w-full')}><SelectValue placeholder="Missing details" /></SelectTrigger>
                <SelectContent>
                    <SelectItem value="all">Any (missing details)</SelectItem>
                    {PROPERTY_FILTERS.map((f) => <SelectItem key={f.key} value={f.key}>{f.label}</SelectItem>)}
                </SelectContent>
            </Select>
        </>
    );

    const viewSwitch = (
        <div className="max-w-full overflow-x-auto">
            <SegmentedControl label="Property list" value={currentView} onChange={changeView} options={VIEWS} />
        </div>
    );

    return (
        <div className="grid gap-3" aria-busy={isPending || undefined}>
            <div className="fm-toolbar flex-wrap lg:flex-nowrap">
                <SearchField
                    label="Search properties by title or reference"
                    placeholder="Search title or reference"
                    value={query}
                    onChange={(e) => { setQuery(e.target.value); onSearch(e.target.value); }}
                    slashShortcut
                    className="min-w-0 flex-1 lg:max-w-[20rem]"
                />

                <div className="hidden lg:block">{viewSwitch}</div>

                <div className="hidden lg:flex items-center gap-2">
                    {renderStatus()}
                    {renderGoal()}
                    <FormButton
                        variant={moreCount > 0 ? 'primary' : 'surface'}
                        aria-expanded={moreOpen}
                        aria-controls="property-more-filters"
                        onClick={() => setMoreOpen((open) => !open)}
                        icon={<Filter className="h-4 w-4" aria-hidden="true" />}
                    >
                        More filters{moreCount > 0 ? ` (${moreCount})` : ''}
                        <ChevronDown aria-hidden="true" className={cn('h-3 w-3 transition-transform duration-200', moreOpen && 'rotate-180')} />
                    </FormButton>
                    {hasAny && (
                        <FormButton variant="ghost" onClick={clearAll} icon={<RotateCcw className="h-4 w-4" aria-hidden="true" />}>Clear</FormButton>
                    )}
                </div>

                <SegmentedControl
                    label="Show properties as"
                    value={layout}
                    onChange={(v) => update({ layout: v === 'list' ? 'list' : null })}
                    options={[
                        { value: 'grid', label: <span className="inline-flex items-center gap-1.5"><LayoutGrid className="h-4 w-4" aria-hidden="true" />Cards</span> },
                        { value: 'list', label: <span className="inline-flex items-center gap-1.5"><List className="h-4 w-4" aria-hidden="true" />List</span> },
                    ]}
                />

                {/* Phones: one Filters button opens a sheet with every control. */}
                <div className="lg:hidden shrink-0">
                    <Sheet>
                        <SheetTrigger asChild>
                            <FormButton variant="surface" icon={<Filter className="h-4 w-4" aria-hidden="true" />}>
                                Filters{filterCount > 0 ? ` (${filterCount})` : ''}
                            </FormButton>
                        </SheetTrigger>
                        <SheetContent side="bottom" className="h-[85vh] p-0 flex flex-col">
                            <SheetHeader className="p-4 pb-2"><SheetTitle className="text-left">Filter properties</SheetTitle></SheetHeader>
                            <div className="flex-1 overflow-y-auto p-4 space-y-6">
                                <div className="space-y-3">
                                    <h4 className="fm-label"><span>Show</span></h4>
                                    {viewSwitch}
                                </div>
                                <div className="space-y-3">
                                    <h4 className="fm-label"><span>Narrow down</span></h4>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                        {renderStatus('w-full')}
                                        {renderGoal('w-full')}
                                        {renderMore()}
                                    </div>
                                </div>
                            </div>
                            <div className="p-4 mt-auto flex justify-between gap-2">
                                {hasAny ? <FormButton variant="ghost" onClick={clearAll}>Clear all</FormButton> : <span />}
                                <SheetTrigger asChild><FormButton variant="primary">Show results</FormButton></SheetTrigger>
                            </div>
                        </SheetContent>
                    </Sheet>
                </div>
            </div>

            {moreOpen ? (
                <div id="property-more-filters" className="hidden lg:grid pt-1 grid-cols-3 xl:grid-cols-5 gap-2">
                    {renderMore()}
                </div>
            ) : null}
        </div>
    );
}
