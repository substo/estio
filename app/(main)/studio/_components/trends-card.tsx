"use client";

import { forwardRef } from "react";
import { Facebook, Instagram, Link2, Music2, Youtube } from "lucide-react";
import type { ContenderItem } from "@/lib/studio/trends/inbox-service";
import type { RecommendationExplanation } from "@/lib/studio/trends/ranking/recommendations";
import { TrendsEvidence } from "./trends-evidence";
import { creatorName, formatLabel, languageLabel, originLabel, platformLabel, relativeTime, stateLabel, urlHostPath } from "./trends-presentation";

const ICONS = { instagram: Instagram, tiktok: Music2, facebook: Facebook, youtube: Youtube } as const;
export function TrendsPlatformIcon({ platform }: { platform: string }) {
  const Icon = ICONS[platform as keyof typeof ICONS] ?? Link2;
  return <Icon aria-hidden="true" className="size-3.5 shrink-0" />;
}

/**
 * One contender as a card. The whole card is one button that opens the detail dialog.
 * The feed supplies relative comparisons. The card uses a local placeholder for the post image.
 */
export const TrendsCard = forwardRef<HTMLButtonElement, { item: ContenderItem; recommendation?: RecommendationExplanation | null; onOpen: (item: ContenderItem) => void }>(function TrendsCard({ item, recommendation, onOpen }, ref) {
  const origin = originLabel(item.originSummary);
  return <li className="trends-item">
    <button ref={ref} type="button" className="trends-card" data-contender-id={item.id} aria-haspopup="dialog" onClick={() => onOpen(item)}>
      <span className="trends-thumb" aria-hidden="true"><TrendsPlatformIcon platform={item.platform} /></span>
      <span className="trends-card-body">
        <span className="trends-card-top">
          <TrendsPlatformIcon platform={item.platform} /><span>{platformLabel(item.platform)}</span><span>·</span><span>{formatLabel(item.format)}</span>
          <span className="trends-state" data-state={item.review.state}>{stateLabel(item.review.state)}</span>
        </span>
        <span className="trends-card-title">{creatorName(item)}{item.seen ? null : <><span className="trends-dot" aria-hidden="true" /><span className="fm-sr">New to you</span></>}</span>
        <span className="trends-card-url">{urlHostPath(item.canonicalUrl)}</span>
        <span className="trends-card-meta">
          {item.provenance === "scheduled_monitor" ? "Found by monitoring" : `Added by ${item.createdBy ?? "a teammate"}`} · <span suppressHydrationWarning>{relativeTime(item.createdAt)}</span>
          {origin && (item.provenance !== "scheduled_monitor" || item.originSummary.latest !== "monitor") ? ` · ${origin}` : ""}
        </span>
        {recommendation ? <TrendsEvidence evidence={recommendation} compact /> : null}
        {item.topic || item.language || item.market ? <span className="trends-chips">
          {item.topic ? <span className="trends-chip">{item.topic}</span> : null}
          {item.language ? <span className="trends-chip">{languageLabel(item.language)}</span> : null}
          {item.market ? <span className="trends-chip">{item.market}</span> : null}
        </span> : null}
      </span>
    </button>
  </li>;
});
