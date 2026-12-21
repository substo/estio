import { reviewDocument } from "@/app/(main)/_review/document";
import { StudioTenantProvider } from "@/app/(main)/studio/_components/studio-tenant-context";
import { LibraryBrowse } from "@/app/(main)/studio/_components/library-browse";
import { getStudioAccess } from "@/lib/studio/access";
export const dynamic = "force-dynamic";
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const path = "FIXTURE_PATH" as "/dearbuild" | "/studio/library";
  const query = await searchParams;
  if (path === "/dearbuild") {
    const entry = await reviewDocument({ path, searchParams: query });
    return <main>{entry ?? "Ordinary dashboard"}</main>;
  }
  const locationId = "private-location";
  const access = await getStudioAccess(locationId);
  const entry =
    access && (await reviewDocument({ path, view: "sources", locationId, access, searchParams: query }));
  return (
    <div data-app-shell>
      <StudioTenantProvider locationId={locationId}>
        <LibraryBrowse view="sources" locationId={locationId} page={0} platform="" records={[]} hasNext={false}>
          {entry}
        </LibraryBrowse>
      </StudioTenantProvider>
    </div>
  );
}
