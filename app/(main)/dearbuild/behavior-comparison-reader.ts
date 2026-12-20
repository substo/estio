import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { BehaviorComparison } from "@/lib/build/behavior-comparison-api";

type Edition = BehaviorComparison["edition"];
type Reply = { kind: "comparison"; value: unknown } | { kind: "denied" };

// The caller binds this capability independently to the exact Import video
// record. The public comparison payload deliberately carries no subject ID.
export type BehaviorComparisonReader = {
  subjectId: string;
  read: (edition: Edition, subjectRevision: number, signal: AbortSignal) => Promise<Reply>;
};

export function useBehaviorComparisonReader(binding?: BehaviorComparisonReader) {
  const subjectId = binding?.subjectId;
  const read = binding?.read;
  const active = useRef<{ lifetime: AbortController; denied: boolean } | null>(null);
  const [denied, setDenied] = useState(false);

  useLayoutEffect(() => {
    if (!subjectId || !read) return;
    const session = { lifetime: new AbortController(), denied: false };
    active.current = session;
    setDenied(false);
    return () => {
      active.current = null;
      session.lifetime.abort();
    };
  }, [subjectId, read]);

  const request = useCallback(async (edition: Edition, revision: number) => {
    const session = active.current;
    if (!subjectId || !read || !session || session.denied) return;
    const reply = await read(edition, revision, session.lifetime.signal);
    if (active.current !== session || session.denied) return;
    // Apply denial to the binding even after the initiating dialog or read ends.
    if (reply?.kind === "denied") {
      session.denied = true;
      session.lifetime.abort();
      setDenied(true);
      return;
    }
    return reply;
  }, [subjectId, read]);

  return subjectId && read ? { subjectId, request, denied } : undefined;
}

export type BehaviorComparisonSession = NonNullable<ReturnType<typeof useBehaviorComparisonReader>>;
