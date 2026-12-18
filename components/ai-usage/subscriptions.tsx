import { useId } from "react";
import { Progress } from "@/components/ui/progress";
import { subscriptionNames, type SubscriptionUsage } from "@/lib/ai/subscription-usage";
import { useAiUsage } from "./context";

export function formatPercent(value: number) {
  const rounded = Number(value.toFixed(1));
  if (value > 0 && rounded === 0) return "<0.1%";
  if (value < 100 && rounded === 100) return ">99.9%";
  return `${rounded}%`;
}

const resetFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
const statusText = {
  missing: "Usage unavailable. Check your subscription or update the companion on your Mac.",
  stale: "The last reading expired. Check your subscription for current usage.",
  offline: "Your Mac is offline. Usage updates when it reconnects and reports a new reading.",
} as const;

export function SubscriptionUsageDetails() {
  const id = useId();
  const { data, status } = useAiUsage();
  const subscriptions = data?.subscriptions;
  return <section aria-labelledby={id} className="space-y-2">
    <h3 id={id} className="text-sm font-semibold">Subscriptions</h3>
    {status === "loading" ? <p className="text-sm text-form-muted">Loading subscription usage…</p>
      : status === "unavailable" ? <p className="text-sm text-form-muted">Sign in as yourself to see subscription usage.</p>
      : !subscriptions ? <p className="text-sm text-form-muted">Subscription usage is unavailable. Try again shortly.</p>
      : !subscriptions.length ? <p className="text-sm text-form-muted">No subscription is connected yet.</p>
      : <ul className="grid gap-2 sm:grid-cols-2">
        {subscriptions.map((subscription, index) => <SubscriptionCard key={`${subscription.provider}:${index}`} subscription={subscription} />)}
      </ul>}
  </section>;
}

function SubscriptionCard({ subscription }: { subscription: SubscriptionUsage }) {
  const name = subscriptionNames[subscription.provider];
  return <li className="min-w-0 space-y-2 rounded-form-block bg-form-soft p-3 text-sm">
    <div className="flex flex-wrap items-baseline gap-x-2">
      <span className="font-medium">{name}</span>
      {subscription.deviceName ? <span className="min-w-0 break-words text-xs text-form-muted">{subscription.deviceName}</span> : null}
    </div>
    {subscription.state !== "current" ? <p className="text-xs text-form-muted">
      {subscription.state === "missing" && (subscription.provider === "chatgpt" || subscription.provider === "personal")
        ? "Usage is unavailable for this connection. Check the subscription in ChatGPT."
        : statusText[subscription.state]}
    </p> : <ul className="space-y-2">
      {subscription.windows.map(({ label, remaining, resetsAt }, index) => {
        const used = 100 - remaining;
        const summary = `${formatPercent(used)} used · ${formatPercent(remaining)} left`;
        return <li key={`${label}:${index}`} className="space-y-1">
          <div className="flex flex-wrap justify-between gap-x-2 gap-y-0.5">
            <span>{label}</span>
            <span className="text-xs tabular-nums text-form-muted">{summary}</span>
          </div>
          <Progress value={used} role="progressbar" aria-valuenow={used}
            aria-label={`${name} ${label}`} aria-valuetext={summary} className="h-1.5" />
          <p className="text-xs text-form-muted">{resetsAt ? <>Resets <time dateTime={resetsAt}>{resetFormat.format(new Date(resetsAt))} UTC</time></> : "Reset time unavailable"}</p>
        </li>;
      })}
    </ul>}
  </li>;
}
