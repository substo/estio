"use client";
import { useEffect } from "react";
import { jumpTo } from "./source-sections";

/** Opens a Library source at the transcript line or slide a search result pointed to. */
export function SourceSearchTarget({ at, slide, citation }: { at: number | null; slide: number | null; citation?: string }) {
  useEffect(() => {
    if (citation) jumpTo("transcript", "transcript", citation);
    else if (at !== null) jumpTo("transcript", "transcript", `tl-${at}`);
    else if (slide !== null) jumpTo("slides", "transcript", `slide-${slide}`);
  }, [at, slide, citation]);
  return null;
}
