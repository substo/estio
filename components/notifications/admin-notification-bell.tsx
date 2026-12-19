"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { formatDistanceToNow } from "date-fns";
import {
  Bell,
  BellDot,
  Check,
  Loader2,
  Settings2,
} from "lucide-react";
import { toast } from "sonner";
import {
  getNotificationSnapshot,
  markAllNotificationsReadAction,
  markNotificationReadAction,
} from "@/app/(main)/admin/notifications/actions";
import { FormButton } from "@/components/form/button";
import { NotificationItem as FormNotificationItem } from "@/components/form/content";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { NotificationCurrentBrowserCard } from "@/components/notifications/notification-current-browser-card";
import { useNotificationPreferences } from "@/components/notifications/use-notification-preferences";
import { formButtonClass } from "@/components/form/button";

type NotificationItem = any;

function formatNotificationTime(input?: string | Date | null) {
  if (!input) return null;
  const value = new Date(input);
  if (Number.isNaN(value.getTime())) return null;
  return formatDistanceToNow(value, { addSuffix: true });
}

function NotificationBellPushSetup() {
  const preferences = useNotificationPreferences();

  if (preferences.settingsLoading) {
    return (
      <div className="fm-meta flex items-center gap-2 rounded-form-field bg-form-soft p-3">
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        Checking browser notification status…
      </div>
    );
  }

  return (
    <NotificationCurrentBrowserCard
      compact
      featureFlags={preferences.featureFlags}
      browserSupported={preferences.browserSupported}
      pushPermission={preferences.pushPermission}
      pushEnabledForCurrentBrowser={preferences.pushEnabledForCurrentBrowser}
      activePushDeviceCount={preferences.activePushDeviceCount}
      currentBrowserSubscription={preferences.currentBrowserSubscription}
      managingBrowserPush={preferences.managingBrowserPush}
      onEnable={preferences.enableCurrentBrowserPush}
      onDisable={preferences.disableCurrentBrowserPush}
    />
  );
}

export function AdminNotificationBell() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [snapshot, setSnapshot] = useState<{
    unreadCount: number;
    notifications: NotificationItem[];
    featureFlags?: {
      reminderUi?: boolean;
      notificationSse?: boolean;
      webPush?: boolean;
    };
  } | null>(null);
  const eventSourceRef = useRef<EventSource | null>(null);
  const lastToastNotificationIdRef = useRef<string | null>(null);

  const refreshSnapshot = useCallback(async (showSpinner = false) => {
    if (showSpinner) setLoading(true);
    try {
      const nextSnapshot = await getNotificationSnapshot(30, false);
      setSnapshot(nextSnapshot);
    } catch (error) {
      console.error("[notifications] Failed to refresh bell snapshot:", error);
    } finally {
      if (showSpinner) setLoading(false);
    }
  }, []);

  const openNotification = useCallback(async (notificationId: string) => {
    try {
      const result = await markNotificationReadAction(notificationId, true);
      if (!result.success || !result.href) {
        toast.error(result.success ? "This notification has no destination." : result.error);
        void refreshSnapshot();
        return;
      }
      setSnapshot(current => {
        if (!current) return current;
        const item = current.notifications.find(notification => notification.id === notificationId);
        if (!item || item.readAt) return current;
        const now = new Date().toISOString();
        return {
          ...current,
          unreadCount: Math.max(0, current.unreadCount - 1),
          notifications: current.notifications.map(notification => notification.id === notificationId
            ? { ...notification, readAt: now, clickedAt: now } : notification),
        };
      });
      setOpen(false);
      router.push(result.href);
      void refreshSnapshot();
    } catch (error) {
      console.error("[notifications] Failed to open notification:", error);
      toast.error("The notification could not be opened. Try again.");
    }
  }, [refreshSnapshot, router]);

  useEffect(() => {
    void refreshSnapshot(true);
  }, [refreshSnapshot]);

  useEffect(() => {
    if (!snapshot?.featureFlags?.notificationSse) return;

    const eventSource = new EventSource("/api/notifications/events");
    eventSourceRef.current = eventSource;

    eventSource.addEventListener("notification", (event) => {
      try {
        const parsed = JSON.parse((event as MessageEvent).data || "{}");
        const payload = parsed?.payload || {};
        const notificationId = String(payload.notificationId || "");

        if (notificationId && notificationId !== lastToastNotificationIdRef.current) {
          lastToastNotificationIdRef.current = notificationId;
          const title = String(payload.title || "Notification");
          const body = String(payload.body || "");
          toast(title, {
            description: body || undefined,
            action: { label: "Open", onClick: () => void openNotification(notificationId) },
          });
        }
      } catch (error) {
        console.warn("[notifications] Failed to process realtime event:", error);
      }

      void refreshSnapshot(false);
    });

    // Keep the native EventSource alive across EOF. It retries with Last-Event-ID.
    let connected = false;
    eventSource.addEventListener("connected", () => {
      if (connected) void refreshSnapshot(false);
      connected = true;
    });
    eventSource.addEventListener("app-handoff", () => {
      window.dispatchEvent(new Event("app-handoff"));
    });

    return () => {
      eventSource.close();
      if (eventSourceRef.current === eventSource) {
        eventSourceRef.current = null;
      }
    };
  }, [openNotification, refreshSnapshot, snapshot?.featureFlags?.notificationSse]);

  useEffect(() => {
    if (!open) return;
    void refreshSnapshot(false);
  }, [open, refreshSnapshot]);

  const unreadCount = snapshot?.unreadCount || 0;
  const notificationCountLabel = unreadCount > 99 ? "99+" : String(unreadCount);
  const reminderUiEnabled = snapshot?.featureFlags?.reminderUi !== false;

  if (!reminderUiEnabled) {
    return null;
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <FormButton variant="ghost" size="icon" className="relative" aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : "Notifications"}
          icon={unreadCount > 0 ? <BellDot aria-hidden="true" /> : <Bell aria-hidden="true" />}>
          {unreadCount > 0 ? <span className="fm-badge" aria-hidden="true">{notificationCountLabel}</span> : null}
        </FormButton>
      </PopoverTrigger>

      <PopoverContent align="end" className="w-[min(420px,calc(100vw-1rem))] rounded-form-block border-0 p-0 shadow-[var(--form-shadow-floating)]">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 pb-1 pt-4">
          <div>
            <h2 className="fm-h3">Notifications</h2>
            <p className="fm-meta">
              {unreadCount > 0 ? `${unreadCount} unread` : "You are all caught up"}
            </p>
          </div>
          <div className="flex items-center gap-1">
            <FormButton variant="ghost" size="sm" disabled={unreadCount === 0} icon={<Check aria-hidden="true" />}
              onClick={() => { void markAllNotificationsReadAction().then(() => refreshSnapshot(false)); }}>
              Mark all read
            </FormButton>
            <Link href="/settings/notifications" onClick={() => setOpen(false)} aria-label="Notification settings"
              className={formButtonClass({ variant: "ghost", size: "icon-sm" })}>
              <Settings2 aria-hidden="true" />
            </Link>
          </div>
        </div>

        <div className="max-h-[420px] overflow-y-auto p-2">
          {open && snapshot?.featureFlags?.webPush !== false ? (
            <div className="mb-2 px-2">
              <NotificationBellPushSetup />
            </div>
          ) : null}

          {loading && !snapshot?.notifications?.length ? (
            <p className="fm-meta flex items-center gap-2 px-3 py-4"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Loading notifications…</p>
          ) : snapshot?.notifications?.length ? (
            <ul className="grid gap-0.5" aria-label="Recent notifications">
              {snapshot.notifications.map((notification: NotificationItem) => {
                const createdLabel = formatNotificationTime(notification.createdAt);
                const context = [
                  notification.body,
                  notification.task?.dueAt ? `Due ${new Date(notification.task.dueAt).toLocaleString()}` : null,
                  notification.task?.title ? `Task: ${notification.task.title}` : null,
                  notification.contact?.name ? `Contact: ${notification.contact.name}` : null,
                ].filter(Boolean).join(" · ");
                return (
                  <li key={notification.id}>
                    <FormNotificationItem
                      title={notification.title}
                      context={context}
                      time={createdLabel}
                      read={Boolean(notification.readAt)}
                      onClick={() => void openNotification(notification.id)}
                    />
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="fm-meta px-3 py-6 text-center">
              No notifications yet. Task reminders and new-message alerts appear here.
            </p>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
