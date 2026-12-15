"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { createContext, useCallback, useContext, useMemo, type ComponentProps, type ReactNode } from "react";
import { readingLevelParam, withReadingLevel, type ReadingLevel } from "@/lib/studio/knowledge-screens-presenter";

type Value = { chosen?: ReadingLevel; choose: (level: ReadingLevel) => void };
const Context = createContext<Value>({ choose() {} });

/**
 * The reading level belongs to the URL. A level change replaces the current history entry without a server read, so Back
 * returns to the topic, category and page the person left, each with the level it was read at. Links in the subject page
 * carry the chosen level forward.
 */
export function ReadingLevelProvider({ children }: { children: ReactNode }) {
  const chosen = readingLevelParam(useSearchParams()?.get("level"));
  const choose = useCallback((level: ReadingLevel) => {
    const url = new URL(window.location.href);
    url.searchParams.set("level", String(level));
    // Let App Router handle this as an external history update and refresh useSearchParams.
    window.history.replaceState(null, "", url);
  }, []);
  const value = useMemo(() => ({ chosen, choose }), [chosen, choose]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useReadingLevel() {
  return useContext(Context);
}

/** A link inside the subject page that keeps the chosen reading level. */
export function LevelLink({ href, ...props }: ComponentProps<typeof Link>) {
  const { chosen } = useReadingLevel();
  return <Link {...props} href={typeof href === "string" ? withReadingLevel(href, chosen) : href} />;
}
