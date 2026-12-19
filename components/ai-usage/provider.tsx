"use client";

import { useAuth } from "@clerk/nextjs";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { getHeaderAiUsage, type HeaderAiUsage } from "@/app/(main)/admin/_actions/ai-usage";
import { AiUsageContext } from "./context";

type Snapshot = { key: string | null; result?: HeaderAiUsage | null; failed?: boolean };

export function AiUsageProvider({ app, locationId, expectedSessionId, children }: {
  app: "estio" | "substo";
  locationId: string;
  expectedSessionId: string;
  children: ReactNode;
}) {
  const { sessionId, actor, isLoaded } = useAuth();
  const scopeMatches = isLoaded && sessionId === expectedSessionId && !actor;
  const key = scopeMatches ? JSON.stringify([app, locationId, sessionId]) : null;
  const [snapshot, setSnapshot] = useState<Snapshot>({ key });
  const refresh = useRef<() => void>(() => {});
  if (snapshot.key !== key) setSnapshot({ key });

  useEffect(() => {
    if (!key || !sessionId) return;
    let disposed = false;
    let busy = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function read() {
      if (busy || disposed || document.visibilityState === "hidden" || !sessionId) return;
      busy = true;
      try {
        const result = await getHeaderAiUsage({ app, locationId, sessionId });
        if (!disposed) setSnapshot({ key, result });
      } catch {
        if (!disposed) setSnapshot({ key, failed: true });
      } finally {
        busy = false;
      }
    }
    const onUsage = () => {
      timer ??= setTimeout(() => { timer = undefined; void read(); }, 1500);
    };
    refresh.current = read;
    void read();
    const interval = setInterval(read, 60_000);
    document.addEventListener("visibilitychange", read);
    window.addEventListener("estio:ai-usage-updated", onUsage);
    return () => {
      disposed = true;
      refresh.current = () => {};
      clearInterval(interval);
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", read);
      window.removeEventListener("estio:ai-usage-updated", onUsage);
    };
  }, [app, key, locationId, sessionId]);

  const current = snapshot.key === key ? snapshot : null;
  const status = !isLoaded ? "loading"
    : !key || current?.result === null ? "unavailable"
    : current?.failed ? "failed"
    : current?.result ? "ready" : "loading";
  return <AiUsageContext.Provider value={{
    status, scopeMatches, data: status === "ready" ? current?.result ?? undefined : undefined, refresh: () => refresh.current(),
  }}>{children}</AiUsageContext.Provider>;
}
