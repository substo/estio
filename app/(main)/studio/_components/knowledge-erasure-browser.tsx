"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { clearKnowledgeDrafts } from "@/lib/studio/knowledge-erasure-browser-policy";
import { readStudioErasureBrowserEpoch } from "./knowledge-erasure-actions";

const OwnerContext = createContext<{ app: string; account: string } | null>(null);
const DraftsReady = createContext(true);
export const useKnowledgeErasureOwner = () => useContext(OwnerContext);
export const useKnowledgeDraftsReady = () => useContext(DraftsReady);

const navigatingToReceipt = new Set<string>();

export function signalKnowledgeErasure(app: string, locationId: string) {
  const signal = signalKey(app, locationId);
  navigatingToReceipt.add(signal);
  try {
    const channel = new BroadcastChannel(signal);
    channel.postMessage(null);
    channel.close();
  } catch { /* Optional cross-tab signal. */ }
  try { localStorage.setItem(signal, crypto.randomUUID()); } catch { /* Optional cross-tab signal. */ }
}

const signalKey = (app: string, locationId: string) => `studio:erasure-signal:${app}:${locationId}`;

export function KnowledgeErasureBrowser({ scope, owner, children }: {
  scope: { app: string; userId: string; locationId: string; epoch: string; account: string; watch: boolean };
  owner: boolean;
  children: ReactNode;
}) {
  const [ready, setReady] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [failure, setFailure] = useState(false);
  const [invalidated, setInvalidated] = useState(false);
  const current = useRef(scope.epoch);
  const { app, userId, locationId, epoch, account, watch } = scope;
  const checkRef = useRef<() => void>(() => {});
  useEffect(() => {
    const key = `studio:erasure-drafts:${account}`;
    function invalidateDrafts(version: string) {
      try {
        const previous = sessionStorage.getItem(key) ?? "0";
        if (previous !== version) clearKnowledgeDrafts(sessionStorage, userId, locationId);
        sessionStorage.setItem(key, version);
      } catch { /* Storage is optional. Mounted state is discarded on change. */ }
    }
    invalidateDrafts(epoch);
    setReady(true);
    const signal = signalKey(app, locationId);
    let stopped = false;
    let pending = false;
    let repeat = false;
    async function check(hide: boolean) {
      if (navigatingToReceipt.has(signal)) return;
      if (hide) setBlocked(true);
      if (pending) { repeat = true; return; }
      pending = true;
      do {
        repeat = false;
        const latest = await readStudioErasureBrowserEpoch(locationId).catch(() => null);
        if (stopped || navigatingToReceipt.has(signal)) return;
        if (!latest || latest.account !== account) {
          setFailure(true);
          setBlocked(true);
        } else if (latest.epoch !== current.current) {
          setBlocked(true);
          setInvalidated(true);
          invalidateDrafts(latest.epoch);
          // Drop the Next.js navigation cache and all mounted Studio state.
          window.location.reload();
          return;
        } else if (!repeat) {
          setFailure(false);
          setBlocked(false);
        }
      } while (repeat);
      pending = false;
    }
    const resume = () => { if (watch && document.visibilityState === "visible") void check(true); };
    const restore = (event: PageTransitionEvent) => { if (event.persisted) resume(); };
    const changed = (event: StorageEvent) => {
      if (event.key === signal) void check(true);
    };
    let channel: BroadcastChannel | undefined;
    try {
      channel = new BroadcastChannel(signal);
      channel.onmessage = () => void check(true);
    } catch { /* Fall back to the storage event. */ }
    checkRef.current = () => void check(true);
    window.addEventListener("storage", changed);
    window.addEventListener("online", resume);
    window.addEventListener("pageshow", restore);
    document.addEventListener("visibilitychange", resume);
    return () => {
      stopped = true;
      channel?.close();
      window.removeEventListener("storage", changed);
      window.removeEventListener("online", resume);
      window.removeEventListener("pageshow", restore);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [account, app, epoch, locationId, userId, watch]);

  return <OwnerContext.Provider value={owner ? { app, account } : null}>
    <DraftsReady.Provider value={ready}>
      {!invalidated && <div hidden={blocked}>{children}</div>}
    </DraftsReady.Provider>
    {blocked && <div className="p-6" role="status">
      {failure ? <>Studio could not check for privacy changes.{" "}
        <button type="button" className="underline" onClick={() => checkRef.current()}>Check again</button></>
        : "Checking Studio privacy changes…"}
    </div>}
  </OwnerContext.Provider>;
}
