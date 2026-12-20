import { StrictMode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { FormScope } from "../../../components/form";
import { LibraryBrowse } from "../../../app/(main)/studio/_components/library-browse";
import { StudioTenantProvider } from "../../../app/(main)/studio/_components/studio-tenant-context";

const locationId = "private-location";
const id = document.body.dataset.render;
const root = createRoot(document.querySelector("[data-app-shell]")!);
flushSync(() => root.render(<StrictMode><FormScope theme="light" reduceMotion>
  <StudioTenantProvider locationId={locationId}>
    <LibraryBrowse view="sources" locationId={locationId} page={0} platform="" records={[]} hasNext={false}>
      {id && <div id="status" role="status" tabIndex={-1} />}
    </LibraryBrowse>
  </StudioTenantProvider>
</FormScope></StrictMode>));

if (id) {
  const { start } = await import("./reserved-picker.fixture");
  await start(id, document.getElementById("status")!);
}
