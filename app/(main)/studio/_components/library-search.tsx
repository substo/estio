import Link from "next/link";
import { LibraryItemActions } from "./library-item-menu";
import { hitHref, hitLabel, searchHref, snippetParts, type SearchRequest, type SearchResult } from "@/lib/studio/library-search-policy";

const KIND_LABEL = { reference: "Video or post", channel: "Channel", content: "Script" } as const;

export function LibrarySearchResults({ request, results, locationId, view, platform }: { request: SearchRequest; results: SearchResult[]; locationId: string; view: string; platform: string }) {
  const clear = <Link href={searchHref({ archived: request.archived, view, platform })} className="text-sm font-medium text-primary hover:underline">Clear search</Link>;
  if (!results.length) return <section role="status" className="space-y-2 rounded-xl border border-dashed px-5 py-10 text-center">
    <h2 className="font-medium">No matches for “{request.q}”</h2>
    <p className="text-sm text-muted-foreground">Try fewer or different words, a wider place to look, or check the spelling. Archived items are skipped unless you include them.</p>{clear}</section>;
  return <section aria-label="Search results" className="space-y-3">
    <div className="flex items-center justify-between gap-3"><h2 className="text-sm font-medium text-muted-foreground" role="status">{results.length === 30 ? "Top 30 matches" : `${results.length} ${results.length === 1 ? "match" : "matches"}`} for “{request.q}”</h2>{clear}</div>
    <ul className="space-y-3">{results.map(result => <li key={result.recordId} className="rounded-xl border bg-card p-4">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <h3 className="min-w-0 break-words text-sm font-semibold"><Link href={hitHref(result, { scope: "title", atSeconds: null, slideIndex: null, snippet: "", fuzzy: false })} className="hover:underline">{result.title}</Link></h3>
        <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">{KIND_LABEL[result.kind]}</span>{result.archived ? <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">Archived</span> : null}
        {result.kind !== "content" ? <LibraryItemActions className="ml-auto" locationId={locationId} recordId={result.recordId} title={result.title} archived={result.archived} /> : null}
      </div>
      <ul className="mt-2 space-y-2">{result.hits.map((hit, index) => <li key={`${hit.scope}:${hit.atSeconds}:${hit.slideIndex}:${index}`} className="text-sm">
        <Link href={hitHref(result, hit)} className="group block rounded-md p-1.5 hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
          <span className="mr-2 inline-block text-xs font-medium text-primary group-hover:underline">{hitLabel(hit)}{hit.fuzzy ? " · close match" : ""}</span>
          <span className="break-words text-muted-foreground">{snippetParts(hit.snippet).map((part, i) => part.match ? <mark key={i} className="rounded bg-yellow-200 px-0.5 text-foreground dark:bg-yellow-500/40">{part.text}</mark> : <span key={i}>{part.text}</span>)}</span>
        </Link></li>)}</ul>
    </li>)}</ul>
  </section>;
}
