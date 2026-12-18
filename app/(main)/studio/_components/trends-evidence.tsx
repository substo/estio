import type { RecommendationExplanation } from "@/lib/studio/trends/ranking/recommendations";
import { formatLabel, platformLabel, relativeTime } from "./trends-presentation";

const REASONS = { breakout: "Breakout", rising: "Rising", historical_breakout: "Earlier breakout" };
const ratio = (value: number) => `${Number(value.toFixed(2))}×`;
const age = (seconds: number | null) => seconds === null ? "unknown post age"
  : seconds < 3600 ? `${Math.round(seconds / 60)} min old` : `${Number((seconds / 3600).toFixed(1))} h old`;
const metricLabel = (group: RecommendationExplanation["group"]) => `${platformLabel(group.platform)} ${group.metric.replaceAll("_", " ")}`;

export function TrendsEvidence({ evidence, compact = false }: { evidence: RecommendationExplanation; compact?: boolean }) {
  const { group, lift, paceMultiple, historicalBreakout, observedAt, ageSeconds, peerCount, reason, paceTrend } = evidence;
  return <span className={compact ? "trends-evidence trends-evidence--compact" : "trends-evidence"}>
    <strong>{REASONS[reason]} · {evidence.kind === "proven" ? "Proven" : "Exploration"}</strong>
    <span>{metricLabel(group)} · {formatLabel(group.format ?? "unknown")} · {group.scope === "own_account" ? "Connected account" : "Public account"}{group.sponsored ? " · Sponsored" : ""}</span>
    <span className="trends-definition">Definition {group.definition}</span>
    <span>{lift === null ? "Age-matched comparison unavailable" : `${ratio(lift)} usual at the same age`} · {age(ageSeconds)}</span>
    <span>Current pace {paceMultiple === null ? "unavailable" : `${ratio(paceMultiple)} usual`}{paceTrend === "slowing" && paceMultiple !== null ? " · Slowing" : ""}</span>
    <span>Last check <time dateTime={observedAt} title={observedAt} suppressHydrationWarning>{relativeTime(observedAt)}</time> · {peerCount} comparable posts for this pick · {evidence.confidence === "strong" ? "Strong" : "Provisional"} confidence</span>
    {historicalBreakout ? <span><strong>Earlier breakout</strong> · {ratio(historicalBreakout.lift)} usual at {age(historicalBreakout.ageSeconds)} · {historicalBreakout.peerCount} comparable posts
      {compact ? null : <> · Observed <time dateTime={historicalBreakout.observedAt} title={historicalBreakout.observedAt} suppressHydrationWarning>{relativeTime(historicalBreakout.observedAt)}</time></>}</span> : null}
    {evidence.matchedTopic ? <span>Matches {evidence.matchedTopic}</span> : null}
    {!compact && paceMultiple === null ? <span>A pace comparison needs two usable checks and enough comparable post history.</span> : null}
  </span>;
}
