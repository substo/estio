"use client";
import { useEffect } from "react";
import { jumpTo } from "./source-sections";

/** Opens a Library source at the transcript line or slide a search result pointed to. */
export function SourceSearchTarget({ at, slide }: { at: number | null; slide: number | null }) {
  useEffect(() => {
    if (at !== null) jumpTo("transcript", "transcript", `tl-${at}`);
    else if (slide !== null) jumpTo("slides", "transcript", `slide-${slide}`);
  }, [at, slide]);
  return null;
}
