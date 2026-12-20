import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { FormScope } from "../../../components/form";
import { LibraryBrowse } from "../../../app/(main)/studio/_components/library-browse";
import { StudioTenantProvider } from "../../../app/(main)/studio/_components/studio-tenant-context";
import { receiveSavedPin } from "../../../app/(main)/_review/library-saved-pin";
import { initialOwner } from "../../../app/(main)/_review/library-owner";
import { host } from "./reserved-host.fixture";

const locationId = "private-location";
const owner = initialOwner();
const shell = createRoot(document.querySelector("[data-app-shell]")!);
flushSync(() => shell.render(<FormScope theme="light" reduceMotion>
  <StudioTenantProvider locationId={locationId}>
    <LibraryBrowse view="sources" locationId={locationId} page={0} platform="" records={[]} hasNext={false}>
      <div id="status" role="status" tabIndex={-1} />
    </LibraryBrowse>
  </StudioTenantProvider>
</FormScope>));
const status = document.getElementById("status")!;
const root = createRoot(status);
if (owner) await receiveSavedPin({ ...host, current: () => ({
  ...host.current(), location: document.body.hasAttribute("data-moved") ? "other-location" : locationId,
}) }, owner, document.body.dataset.render!, status, (doc, render, lifetime) => {
  const revoked = new AbortController();
  const observer = new MutationObserver(() => revoked.abort());
  observer.observe(document.body, { attributes: true, attributeFilter: ["data-render"] });
  lifetime.addEventListener("abort", () => {
    observer.disconnect();
    document.title = "Disposed";
  });
  const isCurrent = () => !lifetime.aborted && doc === document && document.body.dataset.render === render;
  return { revoked: revoked.signal, isCurrent, async check() {
    return isCurrent() && !document.body.hasAttribute("data-stale");
  } };
}, view => root.render(view && <FormScope theme="light" reduceMotion>{view}</FormScope>));
