"use client";

import { Calendar, Clock, RefreshCw, Sparkles, TrendingUp } from "lucide-react";
import type { LocationAiUsageSummary } from "@/app/(main)/admin/_actions/ai-usage";
import { useAiUsage } from "@/components/ai-usage/context";
import { formatPercent, SubscriptionUsageDetails } from "@/components/ai-usage/subscriptions";
import { formButtonClass } from "@/components/form/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { subscriptionHeadlines } from "@/lib/ai/subscription-usage";

function formatCost(cost: number) {
  return `$${cost.toFixed(cost > 0 && cost < 0.01 ? 6 : 2)}`;
}

function formatTokens(tokens: number) {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}k`;
  return String(tokens);
}

function RemainingGauge({ remaining }: { remaining?: number }) {
  const color = remaining === undefined ? "var(--form-muted)" : remaining < 10
    ? "var(--form-danger)" : remaining <= 30 ? "var(--form-notice)" : "var(--form-accent)";
  return <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" strokeWidth="3" className="hidden xl:block">
    <circle cx="10" cy="10" r="8" stroke="currentColor" opacity=".14" />
    {remaining !== undefined && remaining > 0
      ? <circle cx="10" cy="10" r="8" pathLength="100" stroke={color} strokeDasharray={`${remaining} 100`} transform="rotate(-90 10 10)" />
      : <path stroke={color} strokeWidth="2" d="M7 10h6" />}
  </svg>;
}

export function AICostBadge({ showSpend }: { showSpend: boolean }) {
  const { data, status, refresh } = useAiUsage();
  const spend = showSpend ? data?.spend : null;
  const subscriptions = data?.subscriptions;
  const headlines = subscriptionHeadlines(subscriptions ?? []);
  const unpriced = Boolean(spend?.unpricedCalls || spend?.quickAssist?.unavailableCalls);

  if (status === "loading" && showSpend) return <div aria-hidden="true" className="h-8 w-10 animate-pulse rounded-full bg-form-soft min-[900px]:w-[13rem]" />;
  if (!spend && !headlines.length) {
    if (status !== "failed" && !data?.spendUnavailable && subscriptions !== null) return null;
    return <button type="button" onClick={refresh} className={formButtonClass({ variant: "secondary", size: "sm", className: "w-10 min-[900px]:w-auto" })} aria-label="AI usage unavailable. Retry">
      <RefreshCw aria-hidden="true" className="min-[900px]:hidden" />
      <span className="hidden min-[900px]:inline">Retry AI usage</span>
    </button>;
  }

  const costs = spend ? `${formatCost(spend.todayEstimatedCostUsd)} today, ${formatCost(spend.totalEstimatedCostUsd)} this month` : "";
  const summary = headlines.map(({ name, remaining }) => `${name} ${remaining === undefined ? "usage unavailable" : `${formatPercent(remaining)} left`}`);
  const details = [costs, unpriced ? "Some calls have no price" : "", ...summary].filter(Boolean).join(". ");
  return <Dialog>
    <DialogTrigger asChild>
      <button type="button" aria-label={`AI usage. ${details}. Open details.`}
        className={formButtonClass({ variant: "secondary", size: "sm", className: "w-10 gap-2 min-[900px]:w-auto" })}>
        <Sparkles aria-hidden="true" className={headlines.length ? "min-[900px]:hidden" : undefined} />
        <span aria-hidden="true" className="hidden items-center gap-x-2 text-xs tabular-nums min-[900px]:inline-flex">
          {spend ? <span className="grid grid-cols-[auto_auto] gap-x-1.5 text-left">
            <span className="text-form-muted">Today</span><span className="text-right">{formatCost(spend.todayEstimatedCostUsd)}</span>
            <span className="text-form-muted">Month</span><span className="text-right">{formatCost(spend.totalEstimatedCostUsd)}</span>
          </span> : null}
          {unpriced ? <span className="text-form-notice" title="Some calls have no price">+<span className="hidden 2xl:inline"> unpriced</span></span> : null}
          {headlines.length ? <span className={spend ? "flex items-center gap-3 border-l pl-3" : "flex items-center gap-3"}>
            {headlines.map(({ name, remaining }) => <span key={name} className="flex items-center gap-1">
              <RemainingGauge remaining={remaining} />
              <span className="flex flex-col items-start">
                <span className="text-form-muted">{name === "Location ChatGPT" ? "Team ChatGPT" : name}</span>
                <span>{remaining === undefined ? "—" : `${formatPercent(remaining)} left`}</span>
              </span>
            </span>)}
          </span> : null}
        </span>
      </button>
    </DialogTrigger>
    <DialogContent className="max-h-[calc(100dvh-1rem)] w-[calc(100%-1rem)] max-w-2xl overflow-y-auto rounded-form-block">
      <DialogHeader>
        <DialogTitle>AI usage</DialogTitle>
        <DialogDescription>Review the limits reported by your connected subscriptions{showSpend ? " and estimated Location spending" : ""}.</DialogDescription>
      </DialogHeader>
      {subscriptions?.length ? <SubscriptionUsageDetails /> : null}
      {spend ? <SpendDetails usage={spend} /> : null}
      {data?.spendUnavailable ? <p className="text-sm text-form-muted">Spending is unavailable. Try again shortly.</p> : null}
      {!subscriptions?.length ? <SubscriptionUsageDetails /> : null}
    </DialogContent>
  </Dialog>;
}

function SpendDetails({ usage }: { usage: LocationAiUsageSummary }) {
  const quickAssist = usage.quickAssist;
  const periods = [
    { label: "Today", cost: usage.todayEstimatedCostUsd, tokens: usage.todayTokens, icon: Clock },
    { label: "This month", cost: usage.totalEstimatedCostUsd, tokens: usage.totalTokens, icon: Calendar },
    { label: "All time", cost: usage.allTimeEstimatedCostUsd, tokens: usage.allTimeTokens, icon: TrendingUp },
  ];
  return <div className="space-y-3">
    <h3 className="text-sm font-semibold">Estimated spending</h3>
    <div className="grid gap-2 sm:grid-cols-3">
      {periods.map(({ label, cost, tokens, icon: Icon }) => <div key={label} className="rounded-form-block bg-form-soft p-3">
        <p className="flex items-center gap-2 text-xs text-form-muted"><Icon aria-hidden="true" className="size-4" />{label}</p>
        <p className="text-xl font-semibold tabular-nums">{formatCost(cost)}</p>
        <p className="text-xs tabular-nums text-form-muted">{formatTokens(tokens)} tokens</p>
      </div>)}
    </div>
    {quickAssist ? <div className="space-y-1 rounded-form-block bg-form-soft p-3">
      <h4 className="text-sm font-semibold">Live Assist</h4>
      <p className="text-sm tabular-nums">Today {formatCost(quickAssist.todayCost)} · Month {formatCost(quickAssist.monthCost)}</p>
      <p className="text-xs text-form-muted">{quickAssist.calls} recorded uses this month, included in the totals.</p>
      {quickAssist.subscriptionCalls > 0 ? <p className="text-xs text-form-muted">{quickAssist.subscriptionCalls} Codex uses drew from the connected subscription.</p> : null}
    </div> : null}
    {Boolean(usage.unpricedCalls || quickAssist?.unavailableCalls) ? <p className="text-xs text-form-notice">The estimate excludes calls with unavailable costs.</p> : null}
    {usage.byFeatureArea.length ? <div className="space-y-2">
      <h4 className="text-sm font-semibold">This month by feature</h4>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {usage.byFeatureArea.map(feature => <div key={feature.featureArea} className="rounded-form-field bg-form-soft p-2 text-sm">
          <p className="text-xs text-form-muted">{feature.featureArea === "viewing_session" ? "Live Assist · Translate / sessions"
            : feature.featureArea === "viewing_session_assistant" ? "Live Assist · Ask AI"
            : feature.featureArea === "audio_transcription" ? "Speech transcription" : feature.featureArea.replace(/_/g, " ")}</p>
          <p>{feature.count} calls</p>
          <p className="text-xs tabular-nums text-form-muted">{formatCost(feature.costUsd)}</p>
        </div>)}
      </div>
    </div> : null}
    <p className="text-xs text-form-muted">Provider invoices may differ from these estimates.</p>
  </div>;
}
