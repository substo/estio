import { StudioPageHeader } from "@/app/(main)/studio/_components/studio-page-header";
import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { formButtonClass } from "@/components/form/button";
import { crmVocabulary } from "@/lib/branding/crm-vocabulary";
import { deviceSwitches } from "@/lib/studio/trends/devices/switches";
import { trendsProcessingLocations } from "@/lib/studio/trends/processing-policy";
import { isUuid } from "@/lib/studio/trends/inbox-policy";
import { getContender, getTrendsInboxAccess } from "@/lib/studio/trends/inbox";
import { listTrendsRecommendations } from "@/lib/studio/trends/ranking/recommendations-runtime";
import type { RecommendationPage } from "@/lib/studio/trends/ranking/recommendations";
import { pickShareLink } from "@/lib/studio/trends/share-intake";
import { LibraryViewTabs } from "./library-view-tabs";
import { SHARE_MESSAGES } from "./trends-presentation";
import { TrendsInbox } from "./trends-inbox";
import { readTrendsResults, recommendationQuery } from "./trends-results";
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
      <StudioPageHeader items={[{ label: "Research library" }]}><div className="fm-page-head"><h1 className="fm-title fm-title--compact">Research library</h1></div></StudioPageHeader>
      <LibraryViewTabs active="trends" trendsAvailable={access.available} />
      {body}
    </main>
  </div>;
  const back = <div><Link prefetch={false} href="/studio/library?view=sources" className={formButtonClass({ variant: "secondary" })}>Back to Imported</Link></div>;
  if (!access.available) return frame(<><section className="fm-panel" aria-label="Trends is not available">
    <h2 className="fm-h3">Trends is not available for this {tenantWord}</h2>
    <p className="fm-body">Your saved sources are in Imported.</p>{back}
  </section>{access.member ? coverage : null}</>);
  if (!access.member) return frame(<section className="fm-panel" aria-label="Trends access denied">
    <h2 className="fm-h3">You are not a member of this {tenantWord}</h2>
    <p className="fm-body">Ask a {tenantWord} admin to add you before you use Trends.</p>{back}
  </section>);
  if (!access.enabled) return frame(<><TrendsOptIn locationId={locationId} tenantWord={tenantWord} isAdmin={access.isAdmin} settingsVersion={access.settingsVersion} monitoring={Boolean(coverage)} />{coverage}</>);

  const resultsQuery = readTrendsResults(query);
  let initial: RecommendationPage | null = null;
  let initialError: string | null = null;
  const postId = typeof query.post === "string" && isUuid(query.post) ? query.post.toLowerCase() : null;
  const opened = postId ? getContender(locationId, postId).catch(() => null) : null;
  try {
    const result = await listTrendsRecommendations(locationId, recommendationQuery(resultsQuery));
    if (result.ok) initial = result.data;
    else initialError = result.error.message.replace(/\bLocation\b/g, tenantWord);
  } catch { initialError = "Trends could not load the inbox. Try again later."; }
  const post = await opened;
  const initialPost = initial && post?.ok ? post.contender : null;

  // A shared link fills the Add link dialog. Nothing is saved until the person confirms.
  let prefill: SharePrefill | null = null;
  if (hasShareParams(query)) {
    const share = pickShareLink({ share_url: query.share_url, share_text: query.share_text, share_title: query.share_title });
    prefill = { url: share.url ?? share.candidate ?? "", origin: "share", error: share.reason ? SHARE_MESSAGES[share.reason] ?? SHARE_MESSAGES.no_link : null };
  }
  return frame(<>
    <TrendsInbox key={JSON.stringify([app, locationId, access.access.userId, resultsQuery, prefill, postId])} locationId={locationId} locationName={locationName} tenantWord={tenantWord}
      processingEnabled={trendsProcessingLocations().has(locationId)} deviceSettingsAvailable={deviceSwitches(locationId).devices}
      initialQuery={resultsQuery} initial={initial} initialError={initialError} initialPost={initialPost}
      postError={postId && !initialPost ? "This supporting post is unavailable." : undefined} prefill={prefill} coverage={coverage} />
    {access.isAdmin ? <TrendsTurnOff locationId={locationId} settingsVersion={access.settingsVersion} monitoring={Boolean(coverage)} /> : null}
  </>);
}
