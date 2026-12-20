"use client";

import { useCallback, useLayoutEffect, useRef } from "react";

// Keep listeners and timers stable. Publish the new closure only after a
// successful commit, before later layout effects in the same component run.
export function useCommittedCallback<Args extends unknown[], Result>(callback: (...args: Args) => Result) {
  const latest = useRef(callback);
  useLayoutEffect(() => { latest.current = callback; }, [callback]);
  return useCallback((...args: Args) => latest.current(...args), []);
}
