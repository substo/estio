import db from '@/lib/db';
import { Prisma } from '@prisma/client';
import { auth } from '@clerk/nextjs/server';
import { getRuntimeNotificationFeatureFlags } from '@/lib/notifications/runtime-config';
import { isTaskDeadlineNotificationStale } from '@/lib/notifications/task-deadline-state';
import { DEFAULT_TASK_REMINDER_OFFSETS_MINUTES, normalizeReminderOffsets } from '@/lib/tasks/reminder-config';
import { rebuildTaskReminderJobsForAssignee } from '@/lib/tasks/reminders';
import { getActiveContactsAccess } from '@/lib/contacts/active-location-access';
import { importResultTarget, legacyImportReviewRecord, notificationTarget, savedImportNotificationScope } from './targets';
import { getStudioAccess } from '@/lib/studio/access';
import { importRecordVisible, importResultsQuery } from '@/lib/studio/import-results';
import type { ImportResult } from '@/lib/studio/import-knowledge-policy';
import { buildUserNotificationLocationWhere } from '@/lib/notifications/location-scope';

function trimToNull(value: unknown) {
  const trimmed = String(value || '').trim();
  return trimmed || null;
}

function toNullableJsonInput(value: Prisma.InputJsonValue | Prisma.JsonValue | Record<string, unknown> | null | undefined) {
  if (value === undefined) return undefined;
  if (value === null) return Prisma.JsonNull;
  return value as Prisma.InputJsonValue;
}

export async function getCurrentDbUserIdOrThrow() {
  const { userId: clerkUserId } = await auth();
  if (!clerkUserId) {
    throw new Error('Unauthorized');
  }

  const user = await db.user.findUnique({
    where: { clerkId: clerkUserId },
    select: { id: true },
  });

  if (!user?.id) {
    throw new Error('User not found');
  }

  return user.id;
}

async function getCurrentNotificationAccessOrThrow() {
  const access = await getActiveContactsAccess();
  if (!access) {
    throw new Error('Unauthorized');
  }

  return {
    userId: access.internalUserId,
    locationId: access.locationId,
  };
}

async function pruneStaleTaskDeadlineNotificationsForUser(userId: string, locationId: string) {
  const notifications = await db.userNotification.findMany({
    where: {
      ...buildUserNotificationLocationWhere(userId, locationId),
      type: 'task_deadline',
    },
    select: {
      id: true,
      userId: true,
      type: true,
      payload: true,
      task: {
        select: {
          deletedAt: true,
          status: true,
          dueAt: true,
          assignedUserId: true,
          syncVersion: true,
          reminderMode: true,
        },
      },
      taskReminderJob: {
        select: {
          idempotencyKey: true,
          status: true,
        },
      },
    },
  });

  const staleIds = notifications
    .filter((notification) => isTaskDeadlineNotificationStale(notification))
    .map((notification) => notification.id);

  if (staleIds.length === 0) {
    return 0;
  }

  await db.userNotification.deleteMany({
    where: {
      ...buildUserNotificationLocationWhere(userId, locationId),
      id: {
        in: staleIds,
      },
    },
  });

  return staleIds.length;
}

export async function getCurrentUserNotificationSnapshot(options?: {
  limit?: number;
  unreadOnly?: boolean;
}) {
  const access = await getCurrentNotificationAccessOrThrow();
  const flags = getRuntimeNotificationFeatureFlags();
  const take = Math.min(Math.max(Number(options?.limit || 20), 1), 100);
  const unreadOnly = !!options?.unreadOnly;

  await pruneStaleTaskDeadlineNotificationsForUser(access.userId, access.locationId);

  const [unreadCount, notifications] = await Promise.all([
    db.userNotification.count({
      where: {
        ...buildUserNotificationLocationWhere(access.userId, access.locationId),
        readAt: null,
      },
    }),
    db.userNotification.findMany({
      where: {
        ...buildUserNotificationLocationWhere(access.userId, access.locationId),
        ...(unreadOnly ? { readAt: null } : {}),
      },
      orderBy: [
        { readAt: 'asc' },
        { createdAt: 'desc' },
      ],
      take,
      include: {
        task: {
          select: {
            id: true,
            title: true,
            status: true,
            dueAt: true,
            priority: true,
          },
        },
        contact: {
          select: {
            id: true,
            name: true,
            email: true,
            phone: true,
          },
        },
        conversation: {
          select: {
            id: true,
            ghlConversationId: true,
          },
        },
        deliveries: {
          select: {
            channel: true,
            status: true,
            deliveredAt: true,
            lastAttemptAt: true,
            lastError: true,
            attemptCount: true,
          },
        },
      },
    }),
  ]);

  return {
    featureFlags: flags,
    unreadCount,
    notifications,
  };
}

export async function markUserNotificationRead(notificationId: string, options?: { clicked?: boolean }) {
  const access = await getCurrentNotificationAccessOrThrow();
  const id = String(notificationId || '').trim();
  if (!id) {
    return { success: false as const, error: 'Notification ID is required' };
  }

  const where = { id, ...buildUserNotificationLocationWhere(access.userId, access.locationId) };
  const now = new Date();
  const updated = await db.userNotification.updateMany({
    where,
    data: { readAt: now, ...(options?.clicked ? { clickedAt: now } : {}) },
  });

  if (updated.count === 0) return { success: false as const, error: 'Notification is unavailable' };
  if (!options?.clicked) return { success: true as const };
  const notification = await db.userNotification.findFirst({ where });
  if (!notification) return { success: false as const, error: 'Notification is unavailable' };
  const scope = savedImportNotificationScope(notification);
  if (scope) {
    const studio = await getStudioAccess(access.locationId);
    if (!studio) return { success: false as const, error: 'Notification is unavailable' };
    const [result] = await db.$queryRaw<ImportResult[]>(importResultsQuery(studio, scope.recordId, scope));
    if (result) return { success: true as const, href: importResultTarget(scope.recordId, result) };
    const [record] = await db.$queryRaw<{ visible: boolean }[]>(importRecordVisible(studio, scope.recordId));
    return { success: true as const, href: record?.visible ? `/studio/library/${scope.recordId}` : '/studio/library' };
  }
  const recordId = legacyImportReviewRecord(notification);
  const [legacy] = recordId ? await db.$queryRaw<{ subjectId: string }[]>`
    SELECT subject_id AS "subjectId" FROM studio.studio_knowledge_imports
    WHERE location_id=${access.locationId} AND record_id=${recordId}::uuid
  ` : [];
  return { success: true as const, href: notificationTarget(notification, legacy?.subjectId) };
}

export async function markAllUserNotificationsRead() {
  const access = await getCurrentNotificationAccessOrThrow();
  const updated = await db.userNotification.updateMany({
    where: {
      ...buildUserNotificationLocationWhere(access.userId, access.locationId),
      readAt: null,
    },
    data: {
      readAt: new Date(),
    },
  });

  return { success: true as const, count: updated.count };
}

export async function getCurrentUserTaskReminderPreference() {
  const dbUserId = await getCurrentDbUserIdOrThrow();
  const flags = getRuntimeNotificationFeatureFlags();

  const preference = await db.userTaskReminderPreference.upsert({
    where: { userId: dbUserId },
    update: {},
    create: {
      userId: dbUserId,
      defaultOffsets: [...DEFAULT_TASK_REMINDER_OFFSETS_MINUTES],
    },
  });

  await rebuildTaskReminderJobsForAssignee(dbUserId);

  return {
    featureFlags: flags,
    preference: {
      ...preference,
      defaultOffsets: normalizeReminderOffsets(preference.defaultOffsets),
    },
  };
}

export async function updateCurrentUserTaskReminderPreference(input: {
  enabled?: boolean;
  inAppEnabled?: boolean;
  webPushEnabled?: boolean;
  defaultOffsets?: number[] | null;
  quietHoursEnabled?: boolean;
  quietHoursStartHour?: number;
  quietHoursEndHour?: number;
}) {
  const dbUserId = await getCurrentDbUserIdOrThrow();
  const defaultOffsets = input.defaultOffsets === undefined
    ? undefined
    : normalizeReminderOffsets(input.defaultOffsets);

  const preference = await db.userTaskReminderPreference.upsert({
    where: { userId: dbUserId },
    update: {
      ...(input.enabled !== undefined ? { enabled: !!input.enabled } : {}),
      ...(input.inAppEnabled !== undefined ? { inAppEnabled: !!input.inAppEnabled } : {}),
      ...(input.webPushEnabled !== undefined ? { webPushEnabled: !!input.webPushEnabled } : {}),
      ...(defaultOffsets !== undefined ? { defaultOffsets } : {}),
      ...(input.quietHoursEnabled !== undefined ? { quietHoursEnabled: !!input.quietHoursEnabled } : {}),
      ...(input.quietHoursStartHour !== undefined ? { quietHoursStartHour: Math.max(0, Math.min(23, Number(input.quietHoursStartHour))) } : {}),
      ...(input.quietHoursEndHour !== undefined ? { quietHoursEndHour: Math.max(0, Math.min(23, Number(input.quietHoursEndHour))) } : {}),
    },
    create: {
      userId: dbUserId,
      enabled: input.enabled ?? true,
      inAppEnabled: input.inAppEnabled ?? true,
      webPushEnabled: input.webPushEnabled ?? true,
      defaultOffsets: defaultOffsets ?? [...DEFAULT_TASK_REMINDER_OFFSETS_MINUTES],
      quietHoursEnabled: input.quietHoursEnabled ?? true,
      quietHoursStartHour: Math.max(0, Math.min(23, Number(input.quietHoursStartHour ?? 21))),
      quietHoursEndHour: Math.max(0, Math.min(23, Number(input.quietHoursEndHour ?? 8))),
    },
  });

  return {
    success: true as const,
    preference: {
      ...preference,
      defaultOffsets: normalizeReminderOffsets(preference.defaultOffsets),
    },
  };
}

export async function listCurrentUserWebPushSubscriptions() {
  const dbUserId = await getCurrentDbUserIdOrThrow();
  return db.webPushSubscription.findMany({
    where: {
      userId: dbUserId,
    },
    orderBy: { updatedAt: 'desc' },
    select: {
      id: true,
      endpoint: true,
      status: true,
      deviceLabel: true,
      browser: true,
      platform: true,
      expiration: true,
      updatedAt: true,
      lastSuccessAt: true,
      lastFailureAt: true,
      failureCount: true,
    },
  });
}

export async function upsertWebPushSubscriptionForUser(args: {
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  expiration?: number | null;
  deviceLabel?: string | null;
  browser?: string | null;
  platform?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown> | null;
}) {
  return db.webPushSubscription.upsert({
    where: {
      endpoint: args.endpoint,
      // Extended unique filter: a foreign user's endpoint cannot be taken over.
      // Foreign rows fail instead of transferring ownership, including racing requests.
      userId: args.userId,
    },
    update: {
      userId: args.userId,
      p256dh: args.p256dh,
      auth: args.auth,
      status: 'active',
      expiration: typeof args.expiration === 'number' && Number.isFinite(args.expiration)
        ? new Date(args.expiration)
        : null,
      deviceLabel: trimToNull(args.deviceLabel),
      browser: trimToNull(args.browser),
      platform: trimToNull(args.platform),
      userAgent: trimToNull(args.userAgent),
      lastUsedAt: new Date(),
      metadata: toNullableJsonInput(args.metadata ?? null),
      failureCount: 0,
      lastFailureAt: null,
    },
    create: {
      userId: args.userId,
      endpoint: args.endpoint,
      p256dh: args.p256dh,
      auth: args.auth,
      status: 'active',
      expiration: typeof args.expiration === 'number' && Number.isFinite(args.expiration)
        ? new Date(args.expiration)
        : null,
      deviceLabel: trimToNull(args.deviceLabel),
      browser: trimToNull(args.browser),
      platform: trimToNull(args.platform),
      userAgent: trimToNull(args.userAgent),
      lastUsedAt: new Date(),
      metadata: toNullableJsonInput(args.metadata ?? null),
    },
  });
}

export async function deactivateWebPushSubscriptionForUser(args: {
  userId: string;
  endpoint: string;
}) {
  const endpoint = String(args.endpoint || '').trim();
  if (!endpoint) return { success: false as const, count: 0 };

  const updated = await db.webPushSubscription.updateMany({
    where: {
      userId: args.userId,
      endpoint,
    },
    data: {
      status: 'inactive',
      lastFailureAt: new Date(),
    },
  });

  return { success: true as const, count: updated.count };
}
