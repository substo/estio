"use client";

import { FormButtonLink } from "@/components/form/button";
import { SettingsCard, SettingsPage } from "@/app/(main)/settings/_components/settings-ui";
import { NotificationCurrentBrowserCard } from "@/components/notifications/notification-current-browser-card";
import { NotificationDevicesCard } from "@/components/notifications/notification-devices-card";
import { NotificationPreferencesCard } from "@/components/notifications/notification-preferences-card";
import {
  type NotificationFeatureFlagsState,
  type NotificationPreferenceDraft,
  type NotificationSubscriptionRecord,
  useNotificationPreferences,
} from "@/components/notifications/use-notification-preferences";

type NotificationSettingsPageProps = {
  initialFeatureFlags?: NotificationFeatureFlagsState | null;
  initialPreference?: Partial<NotificationPreferenceDraft> | null;
  initialSubscriptions?: NotificationSubscriptionRecord[] | null;
  /** Link to the task list (Estio CRM only). */
  tasksHref?: string | null;
};

export function NotificationSettingsPage({
  initialFeatureFlags,
  initialPreference,
  initialSubscriptions,
  tasksHref,
}: NotificationSettingsPageProps) {
  const notificationState = useNotificationPreferences({
    initialFeatureFlags,
    initialPreference,
    initialSubscriptions,
  });

  if (notificationState.featureFlags.reminderUi === false) {
    return (
      <SettingsPage title="Notifications" lead="Notification settings are turned off for this environment.">
        <SettingsCard id="off" title="Not available" help="Ask an admin to turn on reminders for this environment." />
      </SettingsPage>
    );
  }

  return (
    <SettingsPage title="Notifications" actions={tasksHref ? <FormButtonLink href={tasksHref} variant="secondary">Open tasks</FormButtonLink> : undefined} lead="Your reminders and where they arrive. These settings are personal and apply to every brand you use.">
      <NotificationPreferencesCard
        draft={notificationState.draft}
        setDraft={notificationState.setDraft}
        toggleOffset={notificationState.toggleOffset}
        savePreferences={notificationState.savePreferences}
        savingPreferences={notificationState.savingPreferences}
        featureFlags={notificationState.featureFlags}
      />
      <NotificationCurrentBrowserCard
        featureFlags={notificationState.featureFlags}
        browserSupported={notificationState.browserSupported}
        pushPermission={notificationState.pushPermission}
        pushEnabledForCurrentBrowser={notificationState.pushEnabledForCurrentBrowser}
        activePushDeviceCount={notificationState.activePushDeviceCount}
        currentBrowserSubscription={notificationState.currentBrowserSubscription}
        managingBrowserPush={notificationState.managingBrowserPush}
        onEnable={notificationState.enableCurrentBrowserPush}
        onDisable={notificationState.disableCurrentBrowserPush}
      />
      <NotificationDevicesCard
        subscriptions={notificationState.subscriptions}
        currentBrowserEndpoint={notificationState.currentBrowserEndpoint}
        revokingEndpoint={notificationState.revokingEndpoint}
        onRevoke={notificationState.revokeSubscription}
      />
    </SettingsPage>
  );
}
