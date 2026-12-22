import type { ReactNode } from "react";
import "@/app/(main)/studio/_components/studio-pages.css";
import { StudioTenantProvider } from "@/app/(main)/studio/_components/studio-tenant-context";
import { studioRouteParams } from "@/lib/studio/route-context";

// Keep account chrome outside this fixture. The real page resolves the Location
// again and reads its own records before it requests the private Review entry.
export default async function Layout({ children, params }: { children: ReactNode; params: Promise<{}> }) {
  const { locationId } = await studioRouteParams(params);
  return (
    <div data-app-shell>
      <StudioTenantProvider locationId={locationId}>
        <div className="studio-pages">{children}</div>
      </StudioTenantProvider>
    </div>
  );
}
