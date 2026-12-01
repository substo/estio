"use client";

import { useRef } from "react";

/** Retain each request ID after an unconfirmed response so a retry can replay safely. */
export function useKnowledgeRequestIds() {
  const ids = useRef(new Map<string, string>());
  return {
    idFor(key: string) {
      const current = ids.current.get(key) ?? crypto.randomUUID();
      ids.current.set(key, current);
      return current;
    },
    complete(key: string) {
      ids.current.delete(key);
    },
  };
}
