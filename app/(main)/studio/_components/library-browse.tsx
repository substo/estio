import { StudioPageHeader } from "@/app/(main)/studio/_components/studio-page-header";
import type { ReactNode } from "react";
import Link from "next/link";
import { formButtonClass } from "@/components/form/button";
import { EmptyState } from "@/components/form/content";
import { libraryHref } from "@/lib/studio/library-presentation";
import { LibraryViewTabs } from "./library-view-tabs";
import { LibraryAddDialog } from "./library-add-dialog";
import { LibraryAutoEnrich } from "./library-auto-enrich";
import { LibraryCards, type LibraryCardRecord } from "./library-cards";
import { LibrarySearchResults } from "./library-search";
import { LibraryToolbar } from "./library-toolbar";
import { isSearching, readSearchRequest, type SearchRequest, type SearchResult } from "@/lib/studio/library-search-policy";

export function LibraryBrowse({ children, picking, locationId, records, view, platform, page, hasNext, showArchived = false, search, results, trendsAvailable = false, monitoring, monitoringError }: {
  locationId: string; records: LibraryCardRecord[]; view: "sources" | "channels"; platform: string; page: number; hasNext: boolean;
  showArchived?: boolean; search?: SearchRequest; results?: SearchResult[];
  /** The server kill switch allows Trends for this Location: show the Trends tab. */
  trendsAvailable?: boolean;
  monitoring?: Record<string, ReactNode>;
  monitoringError?: string;
  children?: ReactNode;
  picking?: boolean;
}) {
  const searching = Boolean(search && isSearching(search));
  const filteredEmpty = Boolean(platform || page > 0);
  const savedSources = view === "sources" && !platform && page === 0 && !showArchived &&
    (!search || (!search.q && search.scope === "all" && search.type === "any" && !search.sinceDays && !search.archived));
  return <div className="fm-frame">
  <main className="fm-page" data-library-view={savedSources ? "sources" : undefined} style={{ width: "min(94%, 72rem)" }}>
    <StudioPageHeader items={[{ label: "Research library" }]}><div className="fm-page-head"><h1 className="fm-title fm-title--compact">Research library</h1><LibraryAddDialog key={locationId} locationId={locationId} libraryPlacement="studio.library.add-source" /></div></StudioPageHeader>
    {children}
    <LibraryToolbar key={JSON.stringify([view, platform, search, showArchived])} request={search ?? readSearchRequest({ archived: showArchived ? "1" : undefined })} view={view} platform={platform} />
    {searching && search ? <LibrarySearchResults request={search} results={results ?? []} locationId={locationId} view={view} platform={platform} /> : <>
    <LibraryViewTabs active={view} trendsAvailable={trendsAvailable} platform={platform} showArchived={showArchived} />
    {monitoringError ? <p role="alert" className="fm-meta">{monitoringError}</p> : null}
    {!picking && <LibraryAutoEnrich key={`${locationId}:${view}:${platform}:${page}`} locationId={locationId} records={records} />}
    {records.length ? <LibraryCards picking={picking} records={records} channels={view === "channels"} locationId={locationId} monitoring={monitoring} /> : <EmptyState
      title={filteredEmpty ? "No sources in this view" : view === "channels" ? "Start your channel watchlist" : "Start your research collection"}
      action={<LibraryAddDialog locationId={locationId} empty libraryPlacement="studio.library.add-source-empty" />}>
      {filteredEmpty ? "Try another platform or view, or add a source." : "Save a video, post or channel to keep your inspiration together."}
    </EmptyState>}
    {page > 0 || hasNext ? <nav className="fm-split" aria-label="Library pages">{page > 0 ? <Link className={formButtonClass({ variant: "secondary" })} href={libraryHref(view, platform, page - 1, showArchived)}>Previous page</Link> : <span />}{hasNext ? <Link className={formButtonClass({ variant: "secondary" })} href={libraryHref(view, platform, page + 1, showArchived)}>Next page</Link> : null}</nav> : null}
    </>}
  </main>
  </div>;
}
