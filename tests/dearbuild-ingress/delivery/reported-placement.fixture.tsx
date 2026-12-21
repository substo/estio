import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { FormScope } from "../../../components/form";
import { LibraryBrowse } from "../../../app/(main)/studio/_components/library-browse";
import { StudioTenantProvider } from "../../../app/(main)/studio/_components/studio-tenant-context";
import { ReportedLibrary } from "../../../app/(main)/_review/reported";
import { host } from "./reserved-host.fixture";

const shell = document.querySelector<HTMLElement>("[data-app-shell]")!;
const locationId = "private-location";
createRoot(shell).render(<StrictMode><FormScope theme="light" reduceMotion>
  <StudioTenantProvider locationId={locationId}>
    <LibraryBrowse view="sources" locationId={locationId} page={0} platform="" records={[]} hasNext={false}>
      <div data-placement-tab><ReportedLibrary host={host} renderId={document.body.dataset.render!} /></div>
    </LibraryBrowse>
  </StudioTenantProvider>
</FormScope></StrictMode>);
