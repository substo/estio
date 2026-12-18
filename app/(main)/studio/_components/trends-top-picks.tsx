"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { FormButton } from "@/components/form/button";
import type { RecommendationEntry } from "@/lib/studio/trends/ranking/recommendations";
import type { ContenderItem } from "@/lib/studio/trends/inbox-service";
import { TrendsCard } from "./trends-card";

/**
 * A horizontally scrollable row with previous and next buttons and arrow-key movement. No autoplay.
 * Rendered only while the server-supplied picks have current evidence.
 */
export function TrendsTopPicks({ picks, onOpen }: { picks: readonly RecommendationEntry[] | null | undefined; onOpen: (item: ContenderItem) => void }) {
  if (!picks?.length) return null;
  return <PicksRow picks={picks} onOpen={onOpen} />;
}

function PicksRow({ picks, onOpen }: { picks: readonly RecommendationEntry[]; onOpen: (item: ContenderItem) => void }) {
  const row = useRef<HTMLUListElement>(null);
  const [edge, setEdge] = useState({ start: true, end: true });
  const measure = useCallback(() => {
    const node = row.current;
    if (!node) return;
    setEdge({ start: node.scrollLeft <= 1, end: node.scrollLeft + node.clientWidth >= node.scrollWidth - 1 });
  }, []);
  useEffect(() => {
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [measure, picks.length]);
  const scrollBy = (direction: -1 | 1) => {
    const node = row.current;
    if (!node) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    node.scrollBy({ left: direction * Math.max(node.clientWidth * 0.8, 120), behavior: reduce ? "auto" : "smooth" });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    const keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
    if (!keys.includes(event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
    const cards = [...(row.current?.querySelectorAll<HTMLButtonElement>("button[data-contender-id]") ?? [])];
    const index = cards.findIndex(card => card === document.activeElement);
    if (index < 0) return;
    const next = event.key === "Home" ? 0 : event.key === "End" ? cards.length - 1 : Math.min(cards.length - 1, Math.max(0, index + (event.key === "ArrowRight" ? 1 : -1)));
    event.preventDefault();
    cards[next]?.focus();
    cards[next]?.scrollIntoView({ inline: "nearest", block: "nearest" });
  };
  return <section aria-label="Top picks" className="grid min-w-0 gap-2">
    <div className="trends-picks-head">
      <h2 className="fm-h3">Top picks</h2>
      <div className="trends-actions">
        <FormButton variant="secondary" size="icon-sm" aria-label="Previous picks" disabled={edge.start} icon={<ChevronLeft aria-hidden="true" />} onClick={() => scrollBy(-1)} />
        <FormButton variant="secondary" size="icon-sm" aria-label="Next picks" disabled={edge.end} icon={<ChevronRight aria-hidden="true" />} onClick={() => scrollBy(1)} />
      </div>
    </div>
    <ul ref={row} className="trends-picks-row" onScroll={measure} onKeyDown={onKeyDown}>
      {picks.map(({ item, recommendation }) => <TrendsCard key={item.id} item={item} recommendation={recommendation} onOpen={onOpen} />)}
    </ul>
  </section>;
}
