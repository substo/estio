import { useState, type MouseEvent } from "react";
import { FormButton } from "@/components/form/button";
import { useReviewHost } from "@/lib/build/review-host-signals";
import { launchLibraryReview } from "@/lib/build/review-handshake";
import type { HostProps } from "./entry";

export default function Launcher({ hint }: HostProps) {
  const host = useReviewHost({ hint, path: "/dearbuild" });
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState("");
  function launch(event: MouseEvent<HTMLButtonElement>) {
    if (pending || !host?.current() || !event.isTrusted || event.target !== event.currentTarget ||
        event.button !== 0 || event.defaultPrevented) return;
    setPending(true);
    setStatus("Opening Library…");
    void launchLibraryReview(event.nativeEvent, host).then(sent => {
      setPending(false);
      setStatus(sent && host.current() ? "Request sent. Check the Library tab." :
        "Could not start. Allow pop-ups and check access in both tabs.");
    });
  }
  return <div className="flex flex-wrap items-center gap-2">
    <FormButton size="sm" aria-describedby="library-review-help" aria-disabled={!host || pending}
      onClick={launch}>Review Library</FormButton>
    <span id="library-review-help" className="fm-meta" role="status">
      {host ? <>{status} Keep both tabs here. Navigation ends the session.</> :
        <>Review unavailable. <a className="underline" href="/dearbuild" target="_blank" rel="noopener">Open plain DearBuild in a new tab</a>.</>}
    </span>
  </div>;
}
