'use client';

import { useState, useEffect, useTransition, useMemo } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ChevronDown, RotateCcw, Filter, List, Kanban } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { FormButton } from '@/components/form/button';
import { SearchField, SegmentedControl } from '@/components/form/controls';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/select';
import {
    Sheet,
    SheetContent,
    SheetHeader,
    SheetTitle,
    SheetTrigger,
} from '@/components/ui/sheet';
import { cn } from '@/lib/utils';
import { useCrmRealm, useCrmVocabulary } from '../../_components/crm-realm';
import { crmContactTypeLabel, crmGoalLabel, crmGoalValues, crmStageLabel, SUBSTO_CONTACT_TYPES } from '@/lib/branding/crm-vocabulary';
import { CONTACT_TYPES, LEAD_GOALS, LEAD_STAGES } from './contact-types';

// --- Constants ---

const REAL_ESTATE_TYPES = ['Lead', 'Contact', 'Tenant'] as const;
const BUSINESS_TYPES = ['Agent', 'Partner', 'Owner', 'Associate', 'Maintenance', 'Company'] as const;

const PRIORITIES = ['Low', 'Medium', 'High'] as const;

const QUICK_FILTERS = [
    { value: 'needs_follow_up', label: 'Needs Follow Up' },
    { value: 'created_7d', label: 'Created Last 7 Days' },
    { value: 'created_1m', label: 'Created Last 1 Month' },
    { value: 'created_3m', label: 'Created Last 3 Months' },
    { value: 'created_6m', label: 'Created Last 6 Months' },
    { value: 'not_updated_1m', label: 'Not Updated For 1 Month' },
    { value: 'not_updated_3m', label: 'Not Updated For 3 Months' },
    { value: 'not_updated_6m', label: 'Not Updated For 6 Months' },
    { value: 'not_assigned', label: 'Not Assigned To An Agent' },
    { value: 'has_manual_matches', label: 'Has Matched Properties To Manually Email' },
] as const;

const SORT_OPTIONS = [
    { value: 'updated_desc', label: 'Update: Newest' },
    { value: 'updated_asc', label: 'Update: Oldest' },
    { value: 'created_desc', label: 'Created: Newest' },
    { value: 'created_asc', label: 'Created: Oldest' },
    { value: 'score_desc', label: 'Score: Highest' },
    { value: 'score_asc', label: 'Score: Lowest' },
] as const;

const DATE_PRESETS = [
    { value: 'today', label: 'Today' },
    { value: 'yesterday', label: 'Yesterday' },
    { value: 'last_7d', label: 'Last 7 Days' },
    { value: 'last_30d', label: 'Last 30 Days' },
    { value: 'this_month', label: 'This Month' },
    { value: 'last_month', label: 'Last Month' },
    { value: 'last_3m', label: 'Last 3 Months' },
] as const;

const DISTRICTS = [
    'Paphos', 'Nicosia', 'Famagusta', 'Limassol', 'Larnaca'
] as const;

// --- Props ---

interface ContactFiltersProps {
    leadSources?: string[];
    agents?: { id: string; name: string | null; email: string }[];
    view?: string;
    isAdmin?: boolean;
    scope?: 'my' | 'location';
}

export function ContactFilters({ leadSources = [], agents = [], view = 'table', isAdmin = false, scope = 'my' }: ContactFiltersProps) {
    const realm = useCrmRealm();
    const vocabulary = useCrmVocabulary();
    const router = useRouter();
    const searchParams = useSearchParams();
    const [isPending, startTransition] = useTransition();
    const [advancedOpen, setAdvancedOpen] = useState(false);

    // --- Parse URL State ---
    const urlState = useMemo(() => ({
        q: searchParams.get('q') || '',
        category: searchParams.get('category') || 'real_estate',
        type: searchParams.get('type') || '',
        priority: searchParams.get('priority') || '',
        filter: searchParams.get('filter') || '',
        sort: searchParams.get('sort') || 'created_desc',
        source: searchParams.get('source') || '',
        agent: searchParams.get('agent') || '',
        goal: searchParams.get('goal') || '',
        stage: searchParams.get('stage') || '',
        district: searchParams.get('district') || '',
        propertyRef: searchParams.get('propertyRef') || '',
        createdPreset: searchParams.get('createdPreset') || '',
        updatedPreset: searchParams.get('updatedPreset') || '',
        scope: searchParams.get('scope') || '',
    }), [searchParams]);

    // Local state for controlled inputs
    const [query, setQuery] = useState(urlState.q);
    const [localPropertyRef, setLocalPropertyRef] = useState(urlState.propertyRef);

    // Sync local state with URL
    useEffect(() => {
        setQuery(urlState.q);
        setLocalPropertyRef(urlState.propertyRef);
    }, [urlState.q, urlState.propertyRef]);

    // Debounce search query
    useEffect(() => {
        const timer = setTimeout(() => {
            if (query !== urlState.q) {
                updateParams({ q: query });
            }
        }, 500);
        return () => clearTimeout(timer);
    }, [query]);

    // --- URL Update Helper ---
    const updateParams = (updates: Record<string, string | null>) => {
        const params = new URLSearchParams(searchParams);

        Object.entries(updates).forEach(([key, value]) => {
            if (value === null || value === '' || (value === 'all' && key !== 'category')) {
                params.delete(key);
            } else {
                params.set(key, value);
            }
        });

        params.delete('page');

        startTransition(() => {
            router.push(`/admin/contacts?${params.toString()}`);
        });
    };

    const clearAllFilters = () => {
        setQuery('');
        setLocalPropertyRef('');
        setAdvancedOpen(false);
        router.push('/admin/contacts');
    };

    // --- Derived State ---
    const activeCategory = urlState.category;
    const isRealEstateOrAll = activeCategory === 'real_estate' || activeCategory === 'all';

    let availableTypes: readonly string[] = [];
    if (activeCategory === 'real_estate') {
        availableTypes = REAL_ESTATE_TYPES;
    } else if (activeCategory === 'business') {
        availableTypes = BUSINESS_TYPES;
    } else {
        availableTypes = [...REAL_ESTATE_TYPES, ...BUSINESS_TYPES];
    }

    if (realm === "substo") availableTypes = availableTypes.filter((type) => (SUBSTO_CONTACT_TYPES as readonly string[]).includes(type));

    const activeFilterCount = [
        urlState.filter,
        urlState.source,
        urlState.agent,
        urlState.goal,
        urlState.stage,
        urlState.district,
        urlState.propertyRef,
        urlState.createdPreset,
        urlState.updatedPreset,
    ].filter(Boolean).length;

    const hasAnyFilter = urlState.q || urlState.type || urlState.priority || activeFilterCount > 0;

    // --- Extracted Render Helpers to reuse across Desktop Block & Mobile Sheet ---
    
    // Core Row Filters
    const renderCategorySelect = (className?: string) => (
        <Select value={activeCategory} onValueChange={(v) => updateParams({ category: v, type: null, priority: null, filter: null })}>
            <SelectTrigger className={cn("w-[140px] h-9 text-xs font-medium", className)}>
                <SelectValue />
            </SelectTrigger>
            <SelectContent>
                <SelectItem value="real_estate">{vocabulary.leadCategory}</SelectItem>
                <SelectItem value="business">{vocabulary.businessCategory}</SelectItem>
                <SelectItem value="all">All contacts</SelectItem>
            </SelectContent>
        </Select>
    );

    const renderTypeSelect = (className?: string) => (
        <Select value={urlState.type || 'all'} onValueChange={(v) => updateParams({ type: v === 'all' ? null : v })}>
            <SelectTrigger className={cn("w-[130px] h-9 text-xs", !urlState.type && "text-muted-foreground", className)}>
                <SelectValue placeholder="All types" />
            </SelectTrigger>
            <SelectContent>
                <SelectItem value="all">All types</SelectItem>
                {availableTypes.map((t) => (
                    <SelectItem key={t} value={t}>{crmContactTypeLabel(realm, t)}</SelectItem>
                ))}
            </SelectContent>
        </Select>
    );

    const renderPrioritySelect = (className?: string) => {
        if (!isRealEstateOrAll) return null;
        return (
            <Select value={urlState.priority || 'all'} onValueChange={(v) => updateParams({ priority: v === 'all' ? null : v })}>
                <SelectTrigger className={cn("w-[110px] h-9 text-xs", !urlState.priority && "text-muted-foreground", className)}>
                    <SelectValue placeholder="Priority" />
                </SelectTrigger>
                <SelectContent>
                    <SelectItem value="all">Any Priority</SelectItem>
                    {PRIORITIES.map((p) => (
                        <SelectItem key={p} value={p}>{p}</SelectItem>
                    ))}
                </SelectContent>
            </Select>
        );
    };

    const renderSortSelect = (className?: string) => (
        <Select value={urlState.sort} onValueChange={(v) => updateParams({ sort: v })}>
            <SelectTrigger className={cn("w-[130px] h-9 text-xs", className)}>
                <SelectValue placeholder="Sort by" />
            </SelectTrigger>
            <SelectContent>
                {SORT_OPTIONS.map((s) => (
                    <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
                ))}
            </SelectContent>
        </Select>
    );

    const renderScopeSelect = (className?: string) => isAdmin ? (
        <Select
            value={scope}
            onValueChange={(value) => updateParams({ scope: value === 'location' ? 'location' : null, agent: null })}
        >
            <SelectTrigger className={cn("w-[170px] h-9 text-xs", className)} aria-label="Whose contacts to show">
                <SelectValue />
            </SelectTrigger>
            <SelectContent>
                <SelectItem value="my">My assignments</SelectItem>
                <SelectItem value="location">{vocabulary.allContacts}</SelectItem>
            </SelectContent>
        </Select>
    ) : <span className="fm-tag">My assignments</span>;

    // Advanced Filters
    const renderAdvancedFilters = () => (
        <>
            <Select value={urlState.filter || 'all'} onValueChange={(v) => updateParams({ filter: v === 'all' ? null : v })}>
                <SelectTrigger className={cn("h-9 text-xs w-full", !urlState.filter && "text-muted-foreground")}>
                    <SelectValue placeholder="Quick Filter" />
                </SelectTrigger>
                <SelectContent>
                    <SelectItem value="all">Any quick filter</SelectItem>
                    {QUICK_FILTERS.filter((filter) => realm === "estio" || filter.value !== "has_manual_matches").map((f) => (
                        <SelectItem key={f.value} value={f.value}>{f.value === "not_assigned" ? vocabulary.notAssigned : f.label}</SelectItem>
                    ))}
                </SelectContent>
            </Select>

            <Select value={urlState.source || 'all'} onValueChange={(v) => updateParams({ source: v === 'all' ? null : v })}>
                <SelectTrigger className={cn("h-9 text-xs w-full", !urlState.source && "text-muted-foreground")}>
                    <SelectValue placeholder="Source" />
                </SelectTrigger>
                <SelectContent>
                    <SelectItem value="all">Any source</SelectItem>
                    {leadSources.map((s) => (
                        <SelectItem key={s} value={s}>{crmStageLabel(realm, s)}</SelectItem>
                    ))}
                </SelectContent>
            </Select>

            <Select value={urlState.agent || 'all'} onValueChange={(v) => updateParams({ agent: v === 'all' ? null : v })}>
                <SelectTrigger className={cn("h-9 text-xs w-full", !urlState.agent && "text-muted-foreground")}>
                    <SelectValue placeholder={vocabulary.person} />
                </SelectTrigger>
                <SelectContent>
                    <SelectItem value="all">Any {vocabulary.person.toLowerCase()}</SelectItem>
                    {agents.map((a) => (
                        <SelectItem key={a.id} value={a.id}>{a.name || a.email}</SelectItem>
                    ))}
                </SelectContent>
            </Select>

            <Select value={urlState.goal || 'all'} onValueChange={(v) => updateParams({ goal: v === 'all' ? null : v })}>
                <SelectTrigger className={cn("h-9 text-xs w-full", !urlState.goal && "text-muted-foreground")}>
                    <SelectValue placeholder="Goal" />
                </SelectTrigger>
                <SelectContent>
                    <SelectItem value="all">Any goal</SelectItem>
                    {crmGoalValues(realm).map((g) => (
                        <SelectItem key={g} value={g}>{crmGoalLabel(realm, g)}</SelectItem>
                    ))}
                </SelectContent>
            </Select>

            <Select value={urlState.stage || 'all'} onValueChange={(v) => updateParams({ stage: v === 'all' ? null : v })}>
                <SelectTrigger className={cn("h-9 text-xs w-full", !urlState.stage && "text-muted-foreground")}>
                    <SelectValue placeholder="Stage" />
                </SelectTrigger>
                <SelectContent>
                    <SelectItem value="all">Any stage</SelectItem>
                    {LEAD_STAGES.map((s) => (
                        <SelectItem key={s} value={s}>{crmStageLabel(realm, s)}</SelectItem>
                    ))}
                </SelectContent>
            </Select>

            {realm === "estio" ? <Select value={urlState.district || 'all'} onValueChange={(v) => updateParams({ district: v === 'all' ? null : v })}>
                <SelectTrigger className={cn("h-9 text-xs w-full", !urlState.district && "text-muted-foreground")}>
                    <SelectValue placeholder="District" />
                </SelectTrigger>
                <SelectContent>
                    <SelectItem value="all">Any district</SelectItem>
                    {DISTRICTS.map((d) => (
                        <SelectItem key={d} value={d}>{d}</SelectItem>
                    ))}
                </SelectContent>
            </Select> : null}

            <Select value={urlState.createdPreset || 'all'} onValueChange={(v) => updateParams({ createdPreset: v === 'all' ? null : v })}>
                <SelectTrigger className={cn("h-9 text-xs w-full", !urlState.createdPreset && "text-muted-foreground")}>
                    <SelectValue placeholder="Created" />
                </SelectTrigger>
                <SelectContent>
                    <SelectItem value="all">Any creation date</SelectItem>
                    {DATE_PRESETS.map((p) => (
                        <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>
                    ))}
                </SelectContent>
            </Select>

            {realm === "estio" ? <div className="flex gap-1 w-full">
                <Input
                    className="h-9 text-xs min-w-0 flex-1"
                    placeholder="Property reference" aria-label="Property reference"
                    value={localPropertyRef}
                    onChange={(e) => setLocalPropertyRef(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') updateParams({ propertyRef: localPropertyRef || null });
                    }}
                />
                {localPropertyRef !== urlState.propertyRef && (
                    <FormButton size="sm" onClick={() => updateParams({ propertyRef: localPropertyRef || null })}>
                        Apply
                    </FormButton>
                )}
            </div> : null}
        </>
    );

    // --- Render ---
    const filterCount = activeFilterCount + (urlState.type ? 1 : 0) + (urlState.priority ? 1 : 0);
    return (
        <div className="grid gap-3" aria-busy={isPending || undefined}>
            {/* --- PRIMARY ROW: search, view, core filters, more, clear --- */}
            <div className="fm-toolbar flex-wrap md:flex-nowrap">
                <SearchField
                    label="Search contacts by name, email or phone"
                    placeholder="Search name, email or phone"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    slashShortcut
                    className="min-w-0 flex-1 md:max-w-[22rem]"
                />

                <SegmentedControl
                    label="Contact view"
                    value={view === 'pipeline' ? 'pipeline' : 'table'}
                    onChange={(v) => updateParams({ view: v === 'pipeline' ? 'pipeline' : null })}
                    options={[
                        { value: 'table', label: <span className="inline-flex items-center gap-1.5"><List className="h-4 w-4" aria-hidden="true" />List</span> },
                        { value: 'pipeline', label: <span className="inline-flex items-center gap-1.5"><Kanban className="h-4 w-4" aria-hidden="true" />Pipeline</span> },
                    ]}
                />

                {/* DESKTOP ONLY: core filters */}
                <div className="hidden md:flex items-center gap-2">
                    {renderScopeSelect()}
                    {renderCategorySelect()}
                    {renderTypeSelect()}
                    {renderPrioritySelect()}
                    {renderSortSelect()}

                    <FormButton
                        variant={activeFilterCount > 0 ? "primary" : "surface"}
                        aria-expanded={advancedOpen}
                        aria-controls="contact-more-filters"
                        onClick={() => setAdvancedOpen((open) => !open)}
                        icon={<Filter className="h-4 w-4" aria-hidden="true" />}
                    >
                        More filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
                        <ChevronDown aria-hidden="true" className={cn("h-3 w-3 transition-transform duration-200", advancedOpen && "rotate-180")} />
                    </FormButton>

                    {hasAnyFilter && (
                        <FormButton variant="ghost" onClick={clearAllFilters} icon={<RotateCcw className="h-4 w-4" aria-hidden="true" />}>
                            Clear
                        </FormButton>
                    )}
                </div>

                {/* MOBILE ONLY: filters sheet */}
                <div className="md:hidden shrink-0">
                    <Sheet>
                        <SheetTrigger asChild>
                            <FormButton variant="surface" icon={<Filter className="h-4 w-4" aria-hidden="true" />}>
                                Filters{filterCount > 0 ? ` (${filterCount})` : ""}
                            </FormButton>
                        </SheetTrigger>
                        <SheetContent side="bottom" className="h-[85vh] p-0 flex flex-col">
                            <SheetHeader className="p-4 pb-4">
                                <SheetTitle className="text-left">Filter contacts</SheetTitle>
                            </SheetHeader>
                            <div className="flex-1 overflow-y-auto p-4 space-y-6">
                                <div className="space-y-3">
                                    <h4 className="fm-label"><span>Show</span></h4>
                                    <div className="grid grid-cols-2 gap-3">
                                        {renderScopeSelect("w-full")}
                                        {renderCategorySelect("w-full")}
                                        {renderTypeSelect("w-full")}
                                        {isRealEstateOrAll && renderPrioritySelect("w-full")}
                                        {renderSortSelect("w-full")}
                                    </div>
                                </div>
                                <div className="space-y-3">
                                    <h4 className="fm-label"><span>Narrow down</span></h4>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                        {renderAdvancedFilters()}
                                    </div>
                                </div>
                            </div>
                            <div className="p-4 mt-auto flex justify-between gap-2">
                                {hasAnyFilter ? (
                                    <FormButton variant="ghost" onClick={clearAllFilters}>Clear all</FormButton>
                                ) : (
                                    <span />
                                )}
                                <SheetTrigger asChild>
                                    <FormButton variant="primary">Show results</FormButton>
                                </SheetTrigger>
                            </div>
                        </SheetContent>
                    </Sheet>
                </div>
            </div>

            {/* --- SECONDARY ROW (desktop): more filters --- */}
            {advancedOpen ? (
                <div id="contact-more-filters" className="hidden md:grid pt-1 grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-2">
                    {renderAdvancedFilters()}
                </div>
            ) : null}
        </div>
    );
}
