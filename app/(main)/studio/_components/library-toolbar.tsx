"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Search, SlidersHorizontal, Trash2 } from "lucide-react";
import { FormButton, formButtonClass } from "@/components/form/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { LIBRARY_PLATFORMS, platformLabels } from "@/lib/studio/library-presentation";
import { MAX_QUERY, MIN_QUERY, SEARCH_SCOPES, SEARCH_SINCE, SEARCH_TYPES, readSearchRequest, searchHref, type SearchRequest } from "@/lib/studio/library-search-policy";

const selectClass = "fm-field";

export function LibraryToolbar({ request, view, platform }: { request: SearchRequest; view: string; platform: string }) {
  const router = useRouter();
  const [query, setQuery] = useState(request.q);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const filtered = Boolean(platform || request.scope !== "all" || request.type !== "any" || request.sinceDays || request.archived);
  const scope = SEARCH_SCOPES.find(option => option.value === request.scope)?.label;

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    const filters = readSearchRequest({ ...data, q: query });
    setPopoverOpen(false);
    setSheetOpen(false);
    router.push(searchHref({ ...filters, view, platform: data.platform }));
  }

  const filters = <form onSubmit={applyFilters} className="space-y-4">
    <div className="grid gap-3">
      <label className="fm-meta grid gap-1">Search in<select name="in" defaultValue={request.scope} className={selectClass}>{SEARCH_SCOPES.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
      <label className="fm-meta grid gap-1">Platform<select name="platform" defaultValue={platform} className={selectClass}><option value="">All platforms</option>{LIBRARY_PLATFORMS.map(value => <option key={value} value={value}>{platformLabels[value]}</option>)}</select></label>
      <label className="fm-meta grid gap-1">Type<select name="type" defaultValue={request.type} className={selectClass}>{SEARCH_TYPES.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
      <label className="fm-meta grid gap-1">Updated<select name="since" defaultValue={request.sinceDays ?? ""} className={selectClass}>{SEARCH_SINCE.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
      <label className="fm-body flex min-h-8 items-center gap-2"><input type="checkbox" name="archived" value="1" defaultChecked={request.archived} className="size-4 accent-[var(--form-ink)]" /> Show archived items</label>
    </div>
    <div className="flex items-center justify-between gap-2 pt-1">
      <Link href="/studio/bin" className={formButtonClass({ variant: "ghost" })}><Trash2 aria-hidden="true" /> Bin</Link>
      <FormButton type="submit" variant="primary">Apply filters</FormButton>
    </div>
  </form>;

  const filterLabel = filtered ? "Search filters, filters applied" : "Search filters";
  const filterIcon = <SlidersHorizontal aria-hidden="true" />;

  return <div className="fm-search" style={{ paddingInline: "0.25rem 0.375rem" }}>
    <form role="search" aria-label="Research library" onSubmit={event => {
      event.preventDefault();
      router.push(searchHref({ ...request, q: query.trim(), view, platform }));
    }} className="flex h-full min-w-0 flex-1 items-center gap-1">
      <FormButton type="submit" variant="ghost" size="icon" aria-label="Search" icon={<Search aria-hidden="true" />}
        data-dearbuild-placement="studio.library.search" data-dearbuild-placement-version="1" />
      <input type="search" aria-label="Search the library" value={query} onChange={event => setQuery(event.target.value)} minLength={MIN_QUERY} maxLength={MAX_QUERY} placeholder="Search library…" />
    </form>
    <Popover open={popoverOpen} onOpenChange={setPopoverOpen}>
      <div className="hidden max-w-[55%] sm:block">
        <PopoverTrigger asChild>
          <FormButton variant={filtered ? "secondary" : "ghost"} aria-label={filterLabel} className="max-w-full" icon={filterIcon}>
            <span className="truncate">{[request.scope !== "all" ? scope : null, platformLabels[platform as keyof typeof platformLabels]].filter(Boolean).join(" · ") || (filtered ? "Filters applied" : "Filters")}</span>
          </FormButton>
        </PopoverTrigger>
      </div>
      <PopoverContent align="end" aria-label="Search filters" className="max-h-[var(--radix-popover-content-available-height)] w-80 overflow-y-auto rounded-form-block border-0 p-4 shadow-[var(--form-shadow-floating)] motion-reduce:!animate-none">{filters}</PopoverContent>
    </Popover>
    <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
      <div className="sm:hidden">
        <SheetTrigger asChild>
          <FormButton variant="ghost" size="icon" aria-label={filterLabel}
            icon={<>{filterIcon}{filtered ? <span aria-hidden="true" className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-form-ink" /> : null}</>}
            className="relative" />
        </SheetTrigger>
      </div>
      <SheetContent side="bottom" aria-describedby={undefined} className="max-h-[85dvh] space-y-4 overflow-y-auto rounded-t-[22px] border-0 pb-[max(1.5rem,env(safe-area-inset-bottom))] motion-reduce:!animate-none">
        <SheetTitle className="fm-h3">Search filters</SheetTitle>
        {filters}
      </SheetContent>
    </Sheet>
  </div>;
}
