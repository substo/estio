import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { FormScope } from "../../components/form";
import { LibraryBrowse } from "../../app/(main)/studio/_components/library-browse";
import { StudioTenantProvider } from "../../app/(main)/studio/_components/studio-tenant-context";
import { receiveReservedNotes } from "../../app/(main)/_review/library-notes";
import { initialOwner } from "../../app/(main)/_review/library-owner";
import { receiveReportedLibraryReviewWithNotes, type LibraryReview } from "../../lib/build/review-handshake";
import { host } from "../dearbuild-ingress/delivery/reserved-host.fixture";

const shell = document.querySelector<HTMLElement>("[data-app-shell]")!;
const locationId = "private-location";
const app = createRoot(shell);
flushSync(() => app.render(<FormScope theme="light" reduceMotion>
  <StudioTenantProvider locationId={locationId}>
    <LibraryBrowse view="sources" locationId={locationId} page={0} platform="" records={[]} hasNext={false}>
      <div id="status" role="status" tabIndex={-1} />
    </LibraryBrowse>
  </StudioTenantProvider>
</FormScope>));

async function start(owner: Document, id: string) {
  const status = document.getElementById("status")!;
  const root = createRoot(status);
  let session: LibraryReview | undefined;
  const stop = () => {
    session = undefined;
    root.render("Stopped");
  };
  await receiveReservedNotes(receiveReportedLibraryReviewWithNotes, id, (original, render, lifetime) => {
    const revoked = new AbortController();
    const observer = new MutationObserver(() => revoked.abort());
    observer.observe(document.body, { attributes: true, attributeFilter: ["data-render"] });
    lifetime.addEventListener("abort", () => observer.disconnect());
    const isCurrent = () => original === document && document.visibilityState === "visible" &&
      document.body.dataset.render === render && !lifetime.aborted && !revoked.signal.aborted;
    return { revoked: revoked.signal, isCurrent, check: async () => isCurrent() };
  }, host, owner, status, (review, access) => {
    session = review;
    access.addEventListener("abort", stop, { once: true });
  }, ({ Selection, application, transport }) => {
    root.render(<FormScope theme="light" reduceMotion>
      <Selection application={application} transport={transport} returnFocus={{ current: status }}
        onSaved={receipt => { status.dataset.saved = receipt.recordedAt; }} onExit={() => void session?.end()} />
    </FormScope>);
  });
  if (!session) stop();
}
const owner = initialOwner();
if (owner && document.body.dataset.render) await start(owner, document.body.dataset.render);
