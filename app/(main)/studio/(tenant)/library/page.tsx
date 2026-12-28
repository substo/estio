import { reviewDocument } from "@/app/(main)/_review/document";
import { studioRouteParams } from "@/lib/studio/route-context";
import { notFound } from "next/navigation";
import { listStudioLibrary } from "@/lib/studio/library";
import { LIBRARY_PLATFORMS } from "@/lib/studio/library-presentation";
import { LibraryBrowse } from "../../_components/library-browse";
import { isTrendsRequest, TrendsView, type TrendsQuery } from "../../_components/trends-view";
import { searchStudio } from "@/lib/studio/library-search";
import { isSearching, readSearchRequest } from "@/lib/studio/library-search-policy";
import { getTrendsInboxAccess } from "@/lib/studio/trends/inbox";

import { crmVocabulary } from "@/lib/branding/crm-vocabulary";
import { monitors } from "@/lib/studio/trends/monitors";
import { TrendsMonitorCoverage, WatchedChannelMonitoring } from "../../_components/trends-monitor";

export const dynamic = "force-dynamic";

export default async function StudioLibraryPage({ params, searchParams }: {
  params: Promise<{}>; searchParams: Promise<TrendsQuery & {
    dearbuild?: string; page?: string; view?: string; platform?: string; archived?: string; q?: string; in?: string; type?: string; since?: string;
  }>;
}) {
  const { locationId } = await studioRouteParams(params);
  const query = await searchParams;
  // Trends branches before saved sources, search and Library enrichment.
  if (isTrendsRequest(query)) {
    const status = await monitors.list(locationId);
    const coverage = status.ok && status.data ? <TrendsMonitorCoverage board={status.data} /> :
      !status.ok && status.error.status === 503 ? <TrendsMonitorCoverage board={null} error={status.error.message} /> : null;
    return <TrendsView locationId={locationId} query={query} coverage={coverage} />;
  }
  const view = query.view === "channels" ? "channels" : "sources";
  const platform = LIBRARY_PLATFORMS.find(item => item === query.platform) || "";
  const showArchived = query.archived === "1";
  const search = readSearchRequest(query);
  const result = await listStudioLibrary(locationId, Number(query.page || 0), { kind: view === "channels" ? "channel" : "reference", platform: platform || undefined, showArchived });
  if (!result) notFound();
  const results = isSearching(search) ? await searchStudio(locationId, search, platform) : undefined;
  // The Trends tab shows only when the server kill switch allows Trends for this Location. A failed check hides the tab.
  const trendsAvailable = await getTrendsInboxAccess(locationId).then(access => access?.available === true, () => false);
  const monitoring = view === "channels" && !isSearching(search) ? await monitors.list(locationId) : null;
  const board = monitoring?.ok ? monitoring.data : null;
  const workspace = board ? { locationId, locationName: result.access.locationName, tenantWord: crmVocabulary(result.access.app).tenant, board } : null;
  const channelControls = workspace ? Object.fromEntries(result.records.map(record => [record.id,
    <WatchedChannelMonitoring workspace={workspace} channelRecordId={record.id} channelTitle={record.title} archived={record.archived} />,
  ])) : undefined;
  const entry = view === "sources" && !Object.keys(query).length && result.access.app === "estio"
    ? await reviewDocument({ path: "/studio/library", searchParams: query, view, locationId, access: result.access })
    : null;
  // This is a fixed navigation shortcut. No review document, grant, comment or task is issued.
  let draftPicker = null;
  if (result.access.app === "estio" && view === "sources" && query.dearbuild === "plan" && Object.keys(query).length===1) {
    const { libraryDraftOwner } = await import("@/lib/build/library-draft-owner");
    if (!await libraryDraftOwner(result.access.userId)) notFound();
    const { LibraryPlanPicker } = await import("../../_components/library-plan-picker");
    draftPicker = <LibraryPlanPicker locationName={result.access.locationName} />;
  }
  let feedback = null;
  if (!entry && result.access.app === "estio" && view === "sources" &&
      (!Object.keys(query).length || (query.dearbuild === "feedback" && Object.keys(query).length === 1))) {
    const { feedbackPage } = await import("@/lib/build/library-feedback");
    const page = await feedbackPage(result.access.userId, locationId);
    if (query.dearbuild === "feedback") {
      if (!page) notFound();
      const { LibraryPlanPicker } = await import("../../_components/library-plan-picker");
      feedback = <LibraryPlanPicker key={page} locationName={result.access.locationName} feedback={page} />;
    } else if (page) {
      feedback = <a className="inline-block py-1 text-sm text-form-accent" href="/studio/library?dearbuild=feedback">Leave feedback</a>;
    }
  }
  return <LibraryBrowse picking={!!draftPicker || query.dearbuild === "feedback"} locationId={locationId} records={result.records} view={view} platform={platform} page={result.page} hasNext={result.hasNext} showArchived={showArchived} search={search} results={results ?? undefined}
    monitoring={channelControls} monitoringError={monitoring && !monitoring.ok && monitoring.error.status === 503 ? monitoring.error.message : undefined}
    trendsAvailable={trendsAvailable}>
    {entry}{draftPicker}{feedback}
  </LibraryBrowse>;
}
