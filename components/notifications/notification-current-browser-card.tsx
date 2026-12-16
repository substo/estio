"use client";

import { Laptop } from "lucide-react";
import { FormButton } from "@/components/form/button";
import { SettingsCard } from "@/app/(main)/settings/_components/settings-ui";
import type { NotificationFeatureFlagsState, NotificationSubscriptionRecord } from "@/components/notifications/use-notification-preferences";

type NotificationCurrentBrowserCardProps = {
  compact?: boolean;
  featureFlags?: NotificationFeatureFlagsState;
  browserSupported: boolean;
  pushPermission: string;
  pushEnabledForCurrentBrowser: boolean;
  activePushDeviceCount: number;
  currentBrowserSubscription?: NotificationSubscriptionRecord | null;
  managingBrowserPush: boolean;
  onEnable: () => Promise<{ success: boolean }>;
  onDisable: () => Promise<{ success: boolean }>;
};

function getStatusLabel(args: {
  featureFlags?: NotificationFeatureFlagsState;
  browserSupported: boolean;
  pushPermission: string;
  pushEnabledForCurrentBrowser: boolean;
  activePushDeviceCount: number;
}) {
  if (!args.browserSupported) {
    return "This browser does not support push notifications.";
  }
  if (args.featureFlags?.webPush === false) {
    return "Web push is disabled for this environment.";
  }
  if (args.pushEnabledForCurrentBrowser) {
    return args.activePushDeviceCount > 1
      ? `Enabled on this browser and ${args.activePushDeviceCount - 1} other device${args.activePushDeviceCount - 1 === 1 ? "" : "s"}.`
      : "Enabled on this browser.";
  }
  if (args.pushPermission === "denied") {
    return "Browser notifications are blocked. Re-enable them from your browser site settings.";
  }
  if (args.pushPermission === "granted") {
    return "Permission is granted, but this browser is not currently subscribed.";
  }
  return "Enable browser notifications from an explicit click.";
}

function getStateLabel(args: { browserSupported: boolean; featureFlags?: NotificationFeatureFlagsState; pushPermission: string; pushEnabledForCurrentBrowser: boolean }) {
  if (args.pushEnabledForCurrentBrowser) return { text: "On", tone: "fm-tag fm-tag--ok" };
  if (!args.browserSupported) return { text: "Not supported", tone: "fm-tag fm-tag--warn" };
  if (args.pushPermission === "denied") return { text: "Blocked", tone: "fm-tag fm-tag--warn" };
  return { text: "Off", tone: "fm-tag" };
}

export function NotificationCurrentBrowserCard({
  compact = false,
  featureFlags,
  browserSupported,
  pushPermission,
  pushEnabledForCurrentBrowser,
  activePushDeviceCount,
  currentBrowserSubscription,
  managingBrowserPush,
  onEnable,
  onDisable,
}: NotificationCurrentBrowserCardProps) {
  const statusText = getStatusLabel({
    featureFlags,
    browserSupported,
    pushPermission,
    pushEnabledForCurrentBrowser,
    activePushDeviceCount,
  });

  const state = getStateLabel({ browserSupported, featureFlags, pushPermission, pushEnabledForCurrentBrowser });
  const blocked = !browserSupported || featureFlags?.webPush === false || pushPermission === "denied";
  const actionButton = pushEnabledForCurrentBrowser ? (
    <FormButton variant="secondary" size="sm" loading={managingBrowserPush} onClick={() => void onDisable()}>Turn off</FormButton>
  ) : (
    <FormButton variant="primary" size="sm" loading={managingBrowserPush} disabled={blocked} onClick={() => void onEnable()}>Turn on</FormButton>
  );
  const device = currentBrowserSubscription?.deviceLabel
    || [currentBrowserSubscription?.browser, currentBrowserSubscription?.platform].filter(Boolean).join(" · ");

  if (compact) {
    return (
      <div className="fm-panel">
        <div className="fm-split">
          <div style={{ display: "grid", gap: "0.25rem" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
              <Laptop className="h-4 w-4" aria-hidden="true" />
              <span className="fm-h4">This browser</span>
              <span className={state.tone}>{state.text}</span>
            </div>
            <p className="fm-meta">{statusText}</p>
            {device ? <p className="fm-meta">{device}</p> : null}
          </div>
          {actionButton}
        </div>
      </div>
    );
  }

  return (
    <SettingsCard id="this-browser" title="This browser" help="Push notifications on the browser you are using now. The browser asks for permission only when you press Turn on."
      actions={<span className={state.tone}>{state.text}</span>}>
      <div className="fm-set-row">
        <div className="fm-set-text">
          <p className="fm-body">{statusText}</p>
          {device ? <p className="fm-meta">Device: {device}</p> : null}
        </div>
        <div className="fm-set-control">{actionButton}</div>
      </div>
    </SettingsCard>
  );
}
