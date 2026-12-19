import { useEffect, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import { FormButton } from "@/components/form/button";
import { useReviewHost } from "@/lib/build/review-host-signals";
import type { LibraryReview } from "@/lib/build/review-handshake";
import { useStudioTenantHeaders } from "../studio/_components/studio-tenant-context";
import type { HostProps } from "./entry";
import { libraryDocumentSource } from "./library-evidence";
import { receiveNotes, type Picker } from "./library-notes";
import { initialOwner } from "./library-owner";

const denied = "Review unavailable. You can still use Library.";

export default function LibraryEntry({ hint }: HostProps) {
  const [owner] = useState(initialOwner);
  const [message, finish] = useState("");
  const status = useRef<HTMLDivElement>(null);
  const restore = useRef(false);
  useEffect(() => {
    if (message && restore.current) status.current?.focus({ preventScroll: true });
  }, [message]);
  if (!owner) return null;
  return <div className="flex flex-wrap items-center gap-2 fm-meta" ref={status} role="status" tabIndex={-1}>
    {message || <Receiver hint={hint} owner={owner} status={status} finish={text => {
      restore.current = !!status.current?.contains(document.activeElement);
      finish(text);
    }} />}
  </div>;
}

function Receiver({ hint, owner, status, finish }: HostProps & {
  owner: Document; status: RefObject<HTMLDivElement | null>; finish(message: string): void;
}) {
  const renderedLocationId = useStudioTenantHeaders()["X-Studio-Tenant"];
  const host = useReviewHost({ hint, path: "/studio/library", renderedLocationId });
  const attempted = useRef(false);
  const [session, setSession] = useState<LibraryReview | null>(null);
  const [picker, setPicker] = useState<Picker | null>(null);
  const exiting = useRef(false);
  const exit = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (session) {
      if (document.activeElement === document.body) exit.current?.focus({ preventScroll: true });
      return;
    }
    const timer = window.setTimeout(() => finish(denied), 15_000);
    return () => clearTimeout(timer);
  }, [session, finish]);

  useEffect(() => {
    if (attempted.current || !host?.current()) return;
    attempted.current = true;
    async function receive() {
      if (initialOwner() !== owner || !host) return finish(denied);
      let changed = false;
      const invalidate = () => { changed = true; };
      host.revalidation?.changes.addEventListener("change", invalidate, { signal: host.signal });
      const handshake = await import("@/lib/build/review-handshake");
      host.revalidation?.changes.removeEventListener("change", invalidate);
      if (changed || initialOwner() !== owner || !host.current() || !status.current) return finish(denied);
      let checked = false;
      function ready(review: LibraryReview, signal: AbortSignal) {
        if (signal.aborted || !host?.current()) return;
        signal.addEventListener("abort", () => finish(exiting.current
          ? "Review closed in this tab." : "Review stopped. Start again from DearBuild."), { once: true });
        checked = true;
        setSession(review);
      }
      if (libraryDocumentSource) {
        await receiveNotes(handshake.receiveLibraryReviewWithNotes, libraryDocumentSource, host, owner,
          status.current, ready, next => flushSync(() => setPicker(next)));
      } else {
        await handshake.receiveLibraryReview(host, ready);
      }
      if (!checked) finish(denied);
    }
    void receive().catch(() => finish(denied));
  }, [host, owner, status, finish]);

  if (!session) return <>Checking Review access…</>;
  function end() {
    if (!session || exiting.current) return;
    exiting.current = true;
    void session.end();
  }
  if (picker) return <picker.Selection application={picker.application} transport={picker.transport}
    returnFocus={status} onSaved={() => { /* The editor owns the receipt message. */ }} onExit={end} />;
  return <>
    {libraryDocumentSource ? "Checking Library document…" :
      "Session checked. Feedback is unavailable. Navigation ends the session."}
    <FormButton size="sm" ref={exit} onClick={event => { if (event.isTrusted) end(); }}>Exit Review</FormButton>
  </>;
}
