"use client";

import { formatDistanceToNow } from "date-fns";
import { Laptop, Smartphone } from "lucide-react";
import { FormButton } from "@/components/form/button";
import { SettingsCard } from "@/app/(main)/settings/_components/settings-ui";
import type { NotificationSubscriptionRecord } from "@/components/notifications/use-notification-preferences";

type NotificationDevicesCardProps = {
  subscriptions: NotificationSubscriptionRecord[];
  currentBrowserEndpoint?: string | null;
  revokingEndpoint?: string | null;
  onRevoke: (endpoint: string) => Promise<{ success: boolean }>;
};

function formatRelative(input?: string | Date | null) {
  if (!input) return null;
  const date = new Date(input);
  if (Number.isNaN(date.getTime())) return null;
  return formatDistanceToNow(date, { addSuffix: true });
}

export function NotificationDevicesCard({
  subscriptions,
  currentBrowserEndpoint,
  revokingEndpoint,
  onRevoke,
}: NotificationDevicesCardProps) {
  return (
    <SettingsCard id="devices" title="My devices" help="Browsers that can receive your push notifications. Remove the ones you no longer use.">
      {subscriptions.length === 0 ? (
        <p className="fm-meta">No browsers yet. Turn on push for this browser, or from the notification bell.</p>
      ) : (
        <ul className="fm-set-list">
          {subscriptions.map((subscription) => {
            const active = String(subscription.status || "").toLowerCase() === "active";
            const isCurrentBrowser = subscription.endpoint === currentBrowserEndpoint;
            const updatedLabel = formatRelative(subscription.updatedAt || null);
            const lastSuccessLabel = formatRelative(subscription.lastSuccessAt || null);
            const lastFailureLabel = formatRelative(subscription.lastFailureAt || null);
            const name = subscription.deviceLabel || subscription.browser || "Browser device";
            const mobile = /iphone|android/i.test(subscription.platform ?? "");
            return (
              <li key={subscription.id} className="fm-set-item">
                <div style={{ display: "grid", gap: "0.25rem", minWidth: 0 }}>
                  <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.5rem" }}>
                    {mobile ? <Smartphone className="h-4 w-4" aria-hidden="true" /> : <Laptop className="h-4 w-4" aria-hidden="true" />}
                    <span className="fm-h4">{name}</span>
                    <span className={active ? "fm-tag fm-tag--ok" : "fm-tag"}>{active ? "Active" : "Removed"}</span>
                    {isCurrentBrowser ? <span className="fm-tag">This browser</span> : null}
                  </div>
                  <p className="fm-meta">
                    {subscription.browser || "Unknown browser"}{subscription.platform ? ` · ${subscription.platform}` : ""}
                    {updatedLabel ? ` · updated ${updatedLabel}` : ""}
                  </p>
                  {lastSuccessLabel ? <p className="fm-meta">Last delivered {lastSuccessLabel}</p> : null}
                  {lastFailureLabel ? <p className="fm-meta">Last failed {lastFailureLabel}{Number(subscription.failureCount || 0) > 0 ? ` (${subscription.failureCount} in a row)` : ""}</p> : null}
                </div>
                {active ? (
                  <FormButton variant="secondary" size="sm" loading={revokingEndpoint === subscription.endpoint}
                    aria-label={`Remove ${name}`} onClick={() => void onRevoke(subscription.endpoint)}>Remove</FormButton>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </SettingsCard>
  );
}
