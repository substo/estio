import type { ReactNode } from "react";
import Link from "next/link";
import { formButtonClass } from "@/components/form/button";
import { EmptyState } from "@/components/form/content";
import { libraryHref } from "@/lib/studio/library-presentation";
import { LibraryAddDialog } from "./library-add-dialog";
import { LibraryAutoEnrich } from "./library-auto-enrich";
import { LibraryCards, type LibraryCardRecord } from "./library-cards";
import { LibrarySearchResults } from "./library-search";
import { LibraryToolbar } from "./library-toolbar";
import { isSearching, readSearchRequest, type SearchRequest, type SearchResult } from "@/lib/studio/library-search-policy";

const VIEWS = [{ value: "sources", label: "Videos & posts" }, { value: "channels", label: "Watched channels" }] as const;

export function LibraryBrowse({ locationId, records, view, platform, page, hasNext, readiness, showArchived = false, search, results }: {
  readiness?: ReactNode; locationId: string; records: LibraryCardRecord[]; view: "sources" | "channels"; platform: string; page: number; hasNext: boolean;
  showArchived?: boolean; search?: SearchRequest; results?: SearchResult[];
}) {
  const searching = Boolean(search && isSearching(search));
  const filteredEmpty = Boolean(platform || page > 0);
  return <div className="fm-frame">
  <main className="fm-page" style={{ width: "min(94%, 72rem)" }}>
    <header className="fm-page-head"><h1 className="fm-title fm-title--compact">Research library</h1><LibraryAddDialog key={locationId} locationId={locationId} /></header>
    <LibraryToolbar key={JSON.stringify([view, platform, search, showArchived])} request={search ?? readSearchRequest({ archived: showArchived ? "1" : undefined })} view={view} platform={platform} />
    {searching && search ? <LibrarySearchResults request={search} results={results ?? []} locationId={locationId} view={view} platform={platform} /> : <>
    <nav aria-label="Library views" className="fm-tabs">{VIEWS.map(tab => <Link key={tab.value} href={libraryHref(tab.value, platform, 0, showArchived)} aria-current={view === tab.value ? "page" : undefined} className="fm-tab">{tab.label}</Link>)}</nav>
    {readiness}
    <LibraryAutoEnrich key={`${locationId}:${view}:${platform}:${page}`} locationId={locationId} records={records} />
    {records.length ? <LibraryCards records={records} channels={view === "channels"} locationId={locationId} /> : <EmptyState
      title={filteredEmpty ? "No sources in this view" : view === "channels" ? "Start your channel watchlist" : "Start your research collection"}
      action={<LibraryAddDialog locationId={locationId} empty />}>
      {filteredEmpty ? "Try another platform or view, or add a source." : "Save a video, post or channel to keep your inspiration together."}
    </EmptyState>}
    {page > 0 || hasNext ? <nav className="fm-split" aria-label="Library pages">{page > 0 ? <Link className={formButtonClass({ variant: "secondary" })} href={libraryHref(view, platform, page - 1, showArchived)}>Previous page</Link> : <span />}{hasNext ? <Link className={formButtonClass({ variant: "secondary" })} href={libraryHref(view, platform, page + 1, showArchived)}>Next page</Link> : null}</nav> : null}
    </>}
  </main>
  </div>;
}
