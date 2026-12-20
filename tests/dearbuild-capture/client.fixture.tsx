import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { FormScope } from "../../components/form";
import { LibraryBrowse } from "../../app/(main)/studio/_components/library-browse";
import { StudioTenantProvider } from "../../app/(main)/studio/_components/studio-tenant-context";
import { receiveReservedNotes } from "../../app/(main)/_review/library-notes";
import { initialOwner } from "../../app/(main)/_review/library-owner";
import { receiveReservedLibraryReviewWithNotes, type LibraryReview } from "../../lib/build/review-handshake";
import { endpoint, launchHeader, reservedSelector } from "../../lib/build/review-reservation";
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
  let selector = "";
  let pending: { report: string; current: () => boolean } | undefined;
  const send = window.fetch;
  // Test seam for the final synchronous send inside the unchanged handshake.
  // Never create a report from fetch arguments or an observed HTTP request.
  window.fetch = (input, init) => {
    const headers = new Headers(init?.headers);
    const action = headers.get("x-dearbuild-review-action");
    if (input === endpoint && action === "exchange") selector = headers.get(launchHeader) ?? "";
    if (action !== "note") return send(input, init);
    if (input !== endpoint || !pending?.current() || headers.get(launchHeader) !== selector) throw new Error("Stopped");
    headers.set("x-dearbuild-review-report", pending.report);
    pending = undefined;
    document.body.dataset.sends = String(1 + Number(document.body.dataset.sends || 0));
    return send(input, { ...init, headers });
  };
  const stop = () => {
    pending = undefined;
    selector = "";
    session = undefined;
    window.fetch = send;
    root.render("Stopped");
  };
  await receiveReservedNotes(receiveReservedLibraryReviewWithNotes, id, (original, render, lifetime) => {
    const revoked = new AbortController();
    const observer = new MutationObserver(() => revoked.abort());
    observer.observe(document.body, { attributes: true, attributeFilter: ["data-render"] });
    document.addEventListener("visibilitychange", () => revoked.abort(), { signal: lifetime });
    lifetime.addEventListener("abort", () => observer.disconnect());
    const isCurrent = () => original === document && document.visibilityState === "visible" &&
      document.body.dataset.render === render && !lifetime.aborted && !revoked.signal.aborted;
    return { revoked: revoked.signal, isCurrent, check: async () => isCurrent() };
  }, host, owner, status, (review, access) => {
    session = review;
    access.addEventListener("abort", stop, { once: true });
  }, ({ Selection, application, transport }) => {
    // Limit this experiment to pointer or keyboard activation of the editor's submit button.
    let activated = false;
    document.addEventListener("click", event => {
      const submit = event.target instanceof Element && event.target.closest("button");
      activated = event.isTrusted && !!submit && submit.type === "submit" && !!submit.closest('[role="dialog"]');
      setTimeout(() => { activated = false; }, 0);
    }, { capture: true, signal: transport.access });
    const reporting: typeof transport = { ...transport, bindSave(capture, current) {
      const save = transport.bindSave(capture, current);
      const live = () => !transport.access.aborted && !transport.suspended() && !!transport.readContext() &&
        document.visibilityState === "visible" && initialOwner() === owner && current() === capture;
      if (!live() || !reservedSelector.test(selector)) throw new Error("Selection lost");
      let frozen: { note: object; report: string } | undefined;
      return async (note, signal) => {
        if (!activated || !live() || !Object.isFrozen(note) || (frozen && frozen.note !== note)) return;
        activated = false;
        if (!frozen) {
          const input = new TextEncoder().encode("library-save-v1:" + selector + ":" + note.body);
          const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", input));
          frozen = { note, report: "library-save-v1:" + Array.from(digest, n => n.toString(16).padStart(2, "0")).join("") };
        }
        if (signal.aborted || !live()) return;
        pending = { report: frozen.report, current: () => !signal.aborted && live() };
        try { return await save(note, signal); }
        finally { pending = undefined; }
      };
    } };
    root.render(<FormScope theme="light" reduceMotion>
      <Selection application={application} transport={reporting} returnFocus={{ current: status }}
        onSaved={receipt => { status.dataset.saved = receipt.recordedAt; }} onExit={() => void session?.end()} />
    </FormScope>);
  });
  if (!session) stop();
}
const owner = initialOwner();
if (owner && document.body.dataset.render) await start(owner, document.body.dataset.render);
