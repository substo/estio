import { studioRouteParams } from "@/lib/studio/route-context";
import { notFound } from "next/navigation";
import { listStudioLibrary } from "@/lib/studio/library";
import { LIBRARY_PLATFORMS } from "@/lib/studio/library-presentation";
import { ComputerReadiness } from "../../_components/computer-readiness";
import { LibraryBrowse } from "../../_components/library-browse";
import { isTrendsRequest, TrendsView } from "../../_components/trends-view";
import { searchStudio } from "@/lib/studio/library-search";
import { isSearching, readSearchRequest } from "@/lib/studio/library-search-policy";
import { getTrendsInboxAccess } from "@/lib/studio/trends/inbox";

import { crmVocabulary } from "@/lib/branding/crm-vocabulary";
import { monitors } from "@/lib/studio/trends/monitors";
import { TrendsMonitorCoverage, WatchedChannelMonitoring } from "../../_components/trends-monitor";

export const dynamic = "force-dynamic";

export default async function StudioLibraryPage({ params, searchParams }: {
  params: Promise<{}>; searchParams: Promise<{ page?: string; view?: string; platform?: string; archived?: string; q?: string; in?: string; type?: string; since?: string;
    share_url?: string | string[]; share_text?: string | string[]; share_title?: string | string[] }>;
}) {
  const { locationId } = await studioRouteParams(params);
  const query = await searchParams;
  // Trends branches first: it lists no saved sources, runs no search and mounts no enrichment or readiness polling.
  if (isTrendsRequest(query)) {
    const status = await monitors.list(locationId);
    const coverage = status.ok ? <TrendsMonitorCoverage board={status.data} /> :
      status.error.status === 503 ? <TrendsMonitorCoverage board={null} error={status.error.message} /> : null;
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
  return <LibraryBrowse locationId={locationId} records={result.records} view={view} platform={platform} page={result.page} hasNext={result.hasNext} showArchived={showArchived} search={search} results={results ?? undefined}
    monitoring={channelControls} monitoringError={monitoring && !monitoring.ok && monitoring.error.status === 503 ? monitoring.error.message : undefined}
    trendsAvailable={trendsAvailable} readiness={<ComputerReadiness locationId={locationId} />} />;
}
