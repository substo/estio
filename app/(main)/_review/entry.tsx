"use client";

import { useEffect, useState, type ComponentType } from "react";
import { flushSync } from "react-dom";
import { initialOwner } from "./library-owner";
import type { ReviewHost } from "@/lib/build/review-handshake";

export type HostProps = { hint: NonNullable<ReturnType<ReviewHost["current"]>> };

// Rendered by the server only for an admitted document. Keep both host
// implementations behind client imports, outside the normal page graph.
type EntryProps = HostProps & { path: "/dearbuild" | "/studio/library"; reported?: boolean; renderId?: string };

export function ReviewEntry({ path, hint, reported, renderId }: EntryProps) {
  const [Host, setHost] = useState<ComponentType<EntryProps> | null>(null);
  useEffect(() => {
    const owner = path === "/studio/library" ? initialOwner() : null;
    if (path === "/studio/library" && !owner) return;
    // Do not let a delayed import start a host in a restored or changed document.
    const pending = new AbortController();
    const cancel = () => pending.abort();
    const navigation = (window as Window & { navigation?: EventTarget }).navigation;
    window.addEventListener("pagehide", cancel, { signal: pending.signal });
    document.addEventListener("freeze", cancel, { signal: pending.signal });
    navigation?.addEventListener("navigate", cancel, { signal: pending.signal });
    navigation?.addEventListener("currententrychange", cancel, { signal: pending.signal });
    const load = reported ? import("./reported-host") : path === "/dearbuild" ? import("./launcher") : import("./library");
    void load.then(module => {
      // Finish Strict Mode effect replay before the live hook claims this
      // document in its first microtask. A later mount must stay denied.
      if (pending.signal.aborted || (owner && initialOwner() !== owner)) return;
      cancel();
      flushSync(() => setHost(() => module.default));
    }, () => {
      if (!pending.signal.aborted) setHost(() => Unavailable);
    });
    return cancel;
  }, [path, reported, renderId]);
  const content = Host ? <Host hint={hint} path={path} reported={reported} renderId={renderId} /> : null;
  return reported && path === "/studio/library" && renderId
    ? <div data-render={renderId}>{content}</div> : content;
}

function Unavailable() {
  return <span role="status" className="fm-meta">Review could not load.</span>;
}
