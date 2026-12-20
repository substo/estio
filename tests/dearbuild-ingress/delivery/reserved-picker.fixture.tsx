import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { FormScope } from "../../../components/form";
import { receiveReservedNotes } from "../../../app/(main)/_review/library-notes";
import { initialOwner } from "../../../app/(main)/_review/library-owner";
import { receiveReservedLibraryReviewWithNotes, type LibraryReview } from "../../../lib/build/review-handshake";
import { host } from "./reserved-host.fixture";

export async function start(id: string, status: HTMLElement) {
  const owner = initialOwner();
  if (!owner) return;
  const root = createRoot(status);
  let session: LibraryReview | undefined;
  const stop = () => {
    session = undefined;
    root.render("Stopped");
  };
  await receiveReservedNotes(receiveReservedLibraryReviewWithNotes, id, (original, renderId, lifetime) => {
    const revoked = new AbortController();
    const isCurrent = () => original === document && document.body.dataset.render === renderId && !lifetime.aborted;
    const observer = new MutationObserver(() => revoked.abort());
    observer.observe(document.body, { attributes: true, attributeFilter: ["data-render"] });
    lifetime.addEventListener("abort", () => {
      observer.disconnect();
      document.title = "Disposed";
    });
    let checks = 0;
    return { revoked: revoked.signal, isCurrent, async check() {
      status.dataset.checks = String(++checks);
      return isCurrent() && !document.body.hasAttribute("data-stale");
    } };
  }, host, owner, status, (review, access) => {
    access.addEventListener("abort", stop, { once: true });
    session = review;
  }, ({ Selection, application, transport }) => {
    root.render(<StrictMode><FormScope theme="light" reduceMotion>
      <Selection application={application} transport={transport} returnFocus={{ current: status }}
        onSaved={receipt => { status.dataset.saved = receipt.recordedAt; }} onExit={() => void session?.end()} />
    </FormScope></StrictMode>);
  });
  if (!session) stop();
}
