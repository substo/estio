import { studioRouteParams } from "@/lib/studio/route-context";
import { notFound } from "next/navigation";
import { listStudioLibrary } from "@/lib/studio/library";
import { LIBRARY_PLATFORMS } from "@/lib/studio/library-presentation";
import { ComputerReadiness } from "../../_components/computer-readiness";
import { LibraryBrowse } from "../../_components/library-browse";
import { searchStudio } from "@/lib/studio/library-search";
import { isSearching, readSearchRequest } from "@/lib/studio/library-search-policy";

export const dynamic = "force-dynamic";

export default async function StudioLibraryPage({ params, searchParams }: {
  params: Promise<{}>; searchParams: Promise<{ page?: string; view?: string; platform?: string; archived?: string; q?: string; in?: string; type?: string; since?: string }>;
}) {
  const { locationId } = await studioRouteParams(params);
  const query = await searchParams;
  const view = query.view === "channels" ? "channels" : "sources";
  const platform = LIBRARY_PLATFORMS.find(item => item === query.platform) || "";
  const showArchived = query.archived === "1";
  const search = readSearchRequest(query);
  const result = await listStudioLibrary(locationId, Number(query.page || 0), { kind: view === "channels" ? "channel" : "reference", platform: platform || undefined, showArchived });
  if (!result) notFound();
  const results = isSearching(search) ? await searchStudio(locationId, search, platform) : undefined;
  return <LibraryBrowse locationId={locationId} records={result.records} view={view} platform={platform} page={result.page} hasNext={result.hasNext} showArchived={showArchived} search={search} results={results ?? undefined}
    readiness={<ComputerReadiness locationId={locationId} />} />;
}
