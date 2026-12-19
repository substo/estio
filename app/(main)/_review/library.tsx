import { useEffect, useRef, useState } from "react";
import { FormButton } from "@/components/form/button";
import { useReviewHost } from "@/lib/build/review-host-signals";
import type { LibraryReview } from "@/lib/build/review-handshake";
import { useStudioTenantHeaders } from "../studio/_components/studio-tenant-context";
import type { HostProps } from "./entry";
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
    {message || <Receiver hint={hint} owner={owner} finish={text => {
      restore.current = !!status.current?.contains(document.activeElement);
      finish(text);
    }} />}
  </div>;
}

function Receiver({ hint, owner, finish }: HostProps & { owner: Document; finish(message: string): void }) {
  const renderedLocationId = useStudioTenantHeaders()["X-Studio-Tenant"];
  const host = useReviewHost({ hint, path: "/studio/library", renderedLocationId });
  const attempted = useRef(false);
  const [session, setSession] = useState<LibraryReview | null>(null);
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
      if (initialOwner() !== owner) return finish(denied);
      const { receiveLibraryReview } = await import("@/lib/build/review-handshake");
      if (initialOwner() !== owner || !host?.current()) return finish(denied);
      let checked = false;
      await receiveLibraryReview(host, (review, signal) => {
        if (signal.aborted || !host.current()) return;
        signal.addEventListener("abort", () => finish(exiting.current
          ? "Review closed in this tab." : "Review stopped. Start again from DearBuild."), { once: true });
        // 3.2d starts here after Exchange and Check. Until the original
        // publication is verified, expose only Exit. Never mount a picker.
        checked = true;
        setSession(review);
      });
      if (!checked) finish(denied);
    }
    void receive().catch(() => finish(denied));
  }, [host, owner, finish]);

  if (!session) return <>Checking Review access…</>;
  return <>
    Session checked. Feedback is unavailable. Navigation ends the session.
    <FormButton size="sm" ref={exit} onClick={event => {
      if (!event.isTrusted || exiting.current) return;
      exiting.current = true;
      void session.end();
    }}>Exit Review</FormButton>
  </>;
}
