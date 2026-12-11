"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Search, SlidersHorizontal, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { LIBRARY_PLATFORMS, platformLabels } from "@/lib/studio/library-presentation";
import { MAX_QUERY, MIN_QUERY, SEARCH_SCOPES, SEARCH_SINCE, SEARCH_TYPES, readSearchRequest, searchHref, type SearchRequest } from "@/lib/studio/library-search-policy";

const selectClass = "h-10 min-w-0 rounded-md border bg-background px-2 text-sm";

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
      <label className="grid gap-1 text-sm">Search in<select name="in" defaultValue={request.scope} className={selectClass}>{SEARCH_SCOPES.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
      <label className="grid gap-1 text-sm">Platform<select name="platform" defaultValue={platform} className={selectClass}><option value="">All platforms</option>{LIBRARY_PLATFORMS.map(value => <option key={value} value={value}>{platformLabels[value]}</option>)}</select></label>
      <label className="grid gap-1 text-sm">Type<select name="type" defaultValue={request.type} className={selectClass}>{SEARCH_TYPES.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
      <label className="grid gap-1 text-sm">Updated<select name="since" defaultValue={request.sinceDays ?? ""} className={selectClass}>{SEARCH_SINCE.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
      <label className="flex min-h-8 items-center gap-2 text-sm"><input type="checkbox" name="archived" value="1" defaultChecked={request.archived} className="size-4 accent-primary" /> Show archived items</label>
    </div>
    <div className="flex items-center justify-between gap-2 border-t pt-3">
      <Button asChild variant="ghost" size="sm"><Link href="/studio/bin"><Trash2 aria-hidden="true" className="size-4" /> Bin</Link></Button>
      <Button type="submit" size="sm">Apply filters</Button>
    </div>
  </form>;

  const filterLabel = filtered ? "Search filters, filters applied" : "Search filters";
  const filterIcon = <SlidersHorizontal aria-hidden="true" className="size-4" />;

  return <div className="flex h-11 min-w-0 items-center rounded-md border bg-background px-1 focus-within:ring-1 focus-within:ring-ring">
    <form role="search" aria-label="Research library" onSubmit={event => {
      event.preventDefault();
      router.push(searchHref({ ...request, q: query.trim(), view, platform }));
    }} className="flex h-full min-w-0 flex-1 items-center">
      <Button type="submit" variant="ghost" size="icon" aria-label="Search" className="size-10 shrink-0 text-muted-foreground"><Search aria-hidden="true" className="size-4" /></Button>
      <input type="search" aria-label="Search the library" value={query} onChange={event => setQuery(event.target.value)} minLength={MIN_QUERY} maxLength={MAX_QUERY} placeholder="Search library…" className="h-full min-w-0 flex-1 bg-transparent px-1 text-base outline-none sm:text-sm" />
    </form>
    <Popover open={popoverOpen} onOpenChange={setPopoverOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant={filtered ? "secondary" : "ghost"} size="sm" aria-label={filterLabel} className="hidden max-w-[55%] items-center sm:inline-flex">
          {filterIcon}<span className="truncate">{[request.scope !== "all" ? scope : null, platformLabels[platform as keyof typeof platformLabels]].filter(Boolean).join(" · ") || "Filters"}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" aria-label="Search filters" className="max-h-[var(--radix-popover-content-available-height)] overflow-y-auto">{filters}</PopoverContent>
    </Popover>
    <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
      <SheetTrigger asChild>
        <Button type="button" variant={filtered ? "secondary" : "ghost"} size="icon" aria-label={filterLabel} className="size-10 shrink-0 sm:hidden">{filterIcon}</Button>
      </SheetTrigger>
      <SheetContent side="bottom" aria-describedby={undefined} className="max-h-[85dvh] space-y-4 overflow-y-auto rounded-t-xl pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <SheetTitle>Search filters</SheetTitle>
        {filters}
      </SheetContent>
    </Sheet>
  </div>;
}
