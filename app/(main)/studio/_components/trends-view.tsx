import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { formButtonClass } from "@/components/form/button";
import { crmVocabulary } from "@/lib/branding/crm-vocabulary";
import { parseInboxFilters, type RawFilters } from "@/lib/studio/trends/inbox-policy";
import { getTrendsInboxAccess, listContenders } from "@/lib/studio/trends/inbox";
import { pickShareLink } from "@/lib/studio/trends/share-intake";
import { LibraryViewTabs } from "./library-view-tabs";
import { SHARE_MESSAGES } from "./trends-presentation";
import { TrendsInbox, type TrendsPage } from "./trends-inbox";
import { TrendsOptIn, TrendsTurnOff } from "./trends-settings";
import type { SharePrefill } from "./trends-intake-dialog";

export type TrendsQuery = Record<string, string | string[] | undefined>;
export const hasShareParams = (query: TrendsQuery) => ["share_url", "share_text", "share_title"].some(key => query[key] !== undefined);
export const isTrendsRequest = (query: TrendsQuery) => query.view === "trends" || hasShareParams(query);

/**
 * The Library's Trends view. The server decides every state: not available (kill switch), denied (no direct membership), off (admin or member
 * message), or on (first page of the inbox). It never lists saved sources, never searches, and never starts enrichment or refresh.
 */
export async function TrendsView({ locationId, query, coverage }: { locationId: string; query: TrendsQuery; coverage?: ReactNode }) {
  const access = await getTrendsInboxAccess(locationId);
  if (!access) notFound();
  const { app, locationName } = access.access;
  const tenantWord = crmVocabulary(app).tenant;
  const frame = (body: ReactNode) => <div className="fm-frame">
    <main className="fm-page" style={{ width: "min(94%, 72rem)" }}>
      <header className="fm-page-head"><h1 className="fm-title fm-title--compact">Research library</h1></header>
      <LibraryViewTabs active="trends" trendsAvailable={access.available} />
      {body}
    </main>
  </div>;
  const back = <div><Link href="/studio/library?view=sources" className={formButtonClass({ variant: "secondary" })}>Back to Imported</Link></div>;
  if (!access.available) return frame(<><section className="fm-panel" aria-label="Trends is not available">
    <h2 className="fm-h3">Trends is not available for this {tenantWord}</h2>
    <p className="fm-body">Your saved sources are in Imported.</p>{back}
  </section>{access.member ? coverage : null}</>);
  if (!access.member) return frame(<section className="fm-panel" aria-label="Trends access denied">
    <h2 className="fm-h3">You are not a member of this {tenantWord}</h2>
    <p className="fm-body">Ask a {tenantWord} admin to add you before you use Trends.</p>{back}
  </section>);
  if (!access.enabled) return frame(<><TrendsOptIn locationId={locationId} tenantWord={tenantWord} isAdmin={access.isAdmin} settingsVersion={access.settingsVersion} monitoring={Boolean(coverage)} />{coverage}</>);

  const filters = parseInboxFilters(query as RawFilters);
  let initial: TrendsPage | null = null;
  let initialError: string | null = null;
  try {
    const result = await listContenders(locationId, filters, null);
    if (result.ok) initial = { items: result.items, nextCursor: result.nextCursor, facets: result.facets };
    else initialError = result.error.message;
  } catch { initialError = "Trends could not load the inbox. Try again later."; }

  // A shared link fills the Add link dialog. Nothing is saved until the person confirms.
  let prefill: SharePrefill | null = null;
  if (hasShareParams(query)) {
    const share = pickShareLink({ share_url: query.share_url, share_text: query.share_text, share_title: query.share_title });
    prefill = { url: share.url ?? share.candidate ?? "", origin: "share", error: share.reason ? SHARE_MESSAGES[share.reason] ?? SHARE_MESSAGES.no_link : null };
  }
  return frame(<>
    <TrendsInbox key={JSON.stringify([locationId, filters, prefill])} locationId={locationId} locationName={locationName} tenantWord={tenantWord}
      filters={filters} initial={initial} initialError={initialError} prefill={prefill} coverage={coverage} />
    {access.isAdmin ? <TrendsTurnOff locationId={locationId} settingsVersion={access.settingsVersion} monitoring={Boolean(coverage)} /> : null}
  </>);
}
