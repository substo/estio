'use server';

import { buildConversationVisibilityWhere, getConversationAssignmentUserId } from "@/lib/conversations/contact-assignment-access";
import { buildContactManageWhere, getActiveContactsAccess, type ActiveContactsAccess } from "@/lib/contacts/active-location-access";
import { assertCrmActionAllowed } from "@/lib/auth/crm-action-guard";

import { Prisma } from '@prisma/client';
import { z } from 'zod';
import db from '@/lib/db';
import { auth } from '@clerk/nextjs/server';
import { getLocationContext } from '@/lib/auth/location-context';
import {
  reviewNextStep, createNextStep, type ConversationTaskReviewInput, type ReviewedConversationTaskInput,
} from '@/lib/tasks/conversation-task-review';
import { isLocalDateTimeWithoutZone } from '@/lib/tasks/datetime-local';
import { normalizeReminderOffsets } from '@/lib/tasks/reminder-config';
import { rebuildTaskReminderJobs } from '@/lib/tasks/reminders';
import { enqueueTaskSyncJobs } from '@/lib/tasks/sync-engine';
import {
  attachFallbackConversationsToTasks,
  buildTaskCounts,
  buildTaskStatusWhere,
  CONTACT_TASK_ASSIGNEE_SELECT,
  CONTACT_TASK_ORDER_BY,
  CONTACT_TASK_PROVIDER_STATE_SELECT,
  EMPTY_TASK_COUNTS,
  getContactIdsNeedingFallbackConversation,
  normalizeTaskListPagination,
  type ContactTaskStatusFilter,
} from '@/lib/tasks/task-listing';
import { parseViewingDateTimeInput } from '@/lib/viewings/datetime';
import { buildConversationReferenceWhere } from '@/lib/conversations/identity';

const statusFilterSchema = z.enum(['open', 'completed', 'all']).default('all');
const reminderModeSchema = z.enum(['default', 'custom', 'off']).default('default');
const reminderOffsetsSchema = z.array(z.number().int().min(0).max(7 * 24 * 60)).max(10).optional();

const createTaskSchema = z.object({
  contactId: z.string().optional(),
  conversationId: z.string().optional(),
  title: z.string().trim().min(1, 'Task title is required').max(200, 'Task title is too long'),
  description: z.string().trim().max(8000, 'Description is too long').optional(),
  dueAt: z.string().optional(),
  priority: z.enum(['low', 'medium', 'high']).default('medium'),
  assignedUserId: z.string().optional(),
  reminderMode: reminderModeSchema,
  reminderOffsets: reminderOffsetsSchema,
  source: z.enum(['manual', 'ai_selection', 'automation']).default('manual'),
}).refine((value) => Boolean(value.contactId || value.conversationId), {
  message: 'contactId or conversationId is required',
});

const updateTaskSchema = z.object({
  taskId: z.string().min(1),
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().max(8000).optional(),
  dueAt: z.string().optional().nullable(),
  priority: z.enum(['low', 'medium', 'high']).optional(),
  assignedUserId: z.string().optional().nullable(),
  reminderMode: reminderModeSchema.optional(),
  reminderOffsets: reminderOffsetsSchema.nullable().optional(),
});

async function getCurrentUserRecord(clerkUserId: string) {
  return db.user.findUnique({
    where: { clerkId: clerkUserId },
    select: { id: true, timeZone: true },
  });
}

async function getAuthContext() {
  const { userId: clerkUserId } = await auth();
  if (!clerkUserId) throw new Error('Unauthorized');

  const location = await getLocationContext();
  if (!location?.id) throw new Error('No location context');
  const user = await getCurrentUserRecord(clerkUserId);
  if (!user?.id) throw new Error('User not found');

  return {
    location,
    userId: user.id,
    currentUserTimeZone: user.timeZone || location.timeZone || 'UTC',
  };
}

async function resolveContact(locationId: string, contactIdOrGhlId: string) {
  const id = String(contactIdOrGhlId || '').trim();
  if (!id) return null;

  const contactById = await db.contact.findFirst({
    where: { id, locationId },
    select: { id: true },
  });
  if (contactById) return contactById;

  return db.contact.findFirst({
    where: { ghlContactId: id, locationId },
    select: { id: true },
  });
}

async function resolveConversationId(locationId: string, conversationId?: string | null) {
  if (!conversationId) return null;

  const conversation = await db.conversation.findFirst({
    where: buildConversationReferenceWhere(locationId, conversationId),
    select: { id: true },
  });

  return conversation?.id || null;
}

function parseDueAt(input?: string | null, timeZone?: string | null): Date | null {
  if (!input) return null;
  if (timeZone && isLocalDateTimeWithoutZone(input)) {
    try {
      return parseViewingDateTimeInput({
        scheduledAtIso: input,
        scheduledTimeZone: timeZone,
      }).utcDate;
    } catch {
      return null;
    }
  }
  const parsed = new Date(input);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed;
}

type ListContactTasksOptions = {
  includeProviderState?: boolean;
};

export async function listContactTasks(
  contactId: string,
  statusFilter?: ContactTaskStatusFilter,
  options: ListContactTasksOptions = {},
) {
    await assertCrmActionAllowed("tasks/actions.ts", "listContactTasks");
  const { location } = await getAuthContext();
  const resolvedContact = await resolveContact(location.id, String(contactId || '').trim());
  if (!resolvedContact) {
    return {
      success: false,
      error: 'Contact not found',
      tasks: [],
      counts: EMPTY_TASK_COUNTS,
    };
  }

  const filter = statusFilterSchema.parse(statusFilter || 'all') as ContactTaskStatusFilter;
  const includeProviderState = options.includeProviderState ?? true;

  const baseWhere = {
    locationId: location.id,
    contactId: resolvedContact.id,
    deletedAt: null,
  } as const;

  const [statusCounts, tasks] = await Promise.all([
    db.contactTask.groupBy({
      by: ['status'],
      where: baseWhere,
      _count: { _all: true },
    }),
    db.contactTask.findMany({
      where: {
        ...baseWhere,
        ...buildTaskStatusWhere(filter),
      },
      orderBy: CONTACT_TASK_ORDER_BY,
      select: {
        id: true,
        title: true,
        description: true,
        status: true,
        priority: true,
        dueAt: true,
        completedAt: true,
        reminderMode: true,
        assignedUserId: true,
        ...(includeProviderState ? CONTACT_TASK_PROVIDER_STATE_SELECT : {}),
        assignedUser: {
          select: CONTACT_TASK_ASSIGNEE_SELECT,
        },
      },
    }),
  ]);
  const counts = buildTaskCounts(statusCounts);

  return {
    success: true,
    tasks,
    counts,
  };
}

type ListLocationTasksOptions = {
  scope?: "my" | "location";
  includeCounts?: boolean;
  includeProviderState?: boolean;
  limit?: number;
  offset?: number;
};

export async function listLocationTasks(
  statusFilter?: ContactTaskStatusFilter,
  options: ListLocationTasksOptions = {},
) {
    await assertCrmActionAllowed("tasks/actions.ts", "listLocationTasks");
  const access = await getActiveContactsAccess();
  if (!access) throw new Error("Unauthorized");
  const filter = statusFilterSchema.parse(statusFilter || 'all') as ContactTaskStatusFilter;
  const includeCounts = options.includeCounts ?? true;
  const includeProviderState = options.includeProviderState ?? true;
  const { limit, offset } = normalizeTaskListPagination(options);

  const baseWhere = conversationTaskVisibility(access, options.scope);

  const [statusCounts, taskRows] = await Promise.all([
    includeCounts
      ? db.contactTask.groupBy({
        by: ['status'],
        where: baseWhere,
        _count: { _all: true },
      })
      : Promise.resolve([]),
    db.contactTask.findMany({
      where: {
        ...baseWhere,
        ...buildTaskStatusWhere(filter),
      },
      orderBy: CONTACT_TASK_ORDER_BY,
      skip: offset,
      take: limit + 1,
      select: {
        id: true,
        title: true,
        description: true,
        status: true,
        priority: true,
        dueAt: true,
        completedAt: true,
        reminderMode: true,
        contact: {
          select: {
            id: true,
            name: true,
            firstName: true,
            lastName: true,
            email: true,
            phone: true,
          }
        },
        conversation: {
          select: {
            id: true,
            ghlConversationId: true,
          }
        },
        ...(includeProviderState ? CONTACT_TASK_PROVIDER_STATE_SELECT : {}),
        assignedUser: {
          select: CONTACT_TASK_ASSIGNEE_SELECT,
        },
      },
    }),
  ]);
  const hasMore = taskRows.length > limit;
  const tasksPage = hasMore ? taskRows.slice(0, limit) : taskRows;
  const contactIdsNeedingConversation = getContactIdsNeedingFallbackConversation(tasksPage);
  let fallbackConversations: Array<{ id: string; ghlConversationId: string | null; contactId: string }> = [];
  if (contactIdsNeedingConversation.length > 0) {
    fallbackConversations = await db.conversation.findMany({
      where: {
        ...buildConversationVisibilityWhere(access, options.scope),
        contactId: { in: contactIdsNeedingConversation },
      },
      select: {
        id: true,
        ghlConversationId: true,
        contactId: true,
      },
    });
  }

  const tasks = attachFallbackConversationsToTasks(tasksPage, fallbackConversations);
  const counts = includeCounts ? buildTaskCounts(statusCounts) : EMPTY_TASK_COUNTS;

  return {
    success: true,
    tasks,
    counts,
    hasMore,
    nextOffset: hasMore ? offset + limit : null,
  };
}

export async function listTaskAssignableUsers() {
    await assertCrmActionAllowed("tasks/actions.ts", "listTaskAssignableUsers");
  const { location, userId, currentUserTimeZone } = await getAuthContext();

  const users = await db.user.findMany({
    where: {
      locations: {
        some: { id: location.id },
      },
    },
    select: {
      id: true,
      name: true,
      email: true,
      timeZone: true,
    },
    orderBy: [
      { name: 'asc' },
      { email: 'asc' },
    ],
  });

  return {
    success: true as const,
    currentUserId: userId,
    currentUserTimeZone,
    users: users.map((candidate) => ({
      ...candidate,
      effectiveTimeZone: candidate.timeZone || location.timeZone || 'UTC',
    })),
  };
}

export async function getTaskDetail(taskId: string) {
    await assertCrmActionAllowed("tasks/actions.ts", "getTaskDetail");
  const access = await getActiveContactsAccess();
  if (!access) throw new Error("Unauthorized");
  const id = String(taskId || '').trim();
  if (!id) {
    return { success: false as const, error: 'Task ID is required' };
  }

  const task = await db.contactTask.findFirst({
    where: {
      id,
      ...conversationTaskVisibility(access, "location"),
    },
    include: {
      contact: {
        select: {
          id: true,
          name: true,
          firstName: true,
          lastName: true,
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
      assignedUser: {
        select: {
          id: true,
          name: true,
          email: true,
          timeZone: true,
          taskReminderPreference: true,
        },
      },
      createdByUser: {
        select: {
          id: true,
          name: true,
          email: true,
        },
      },
      updatedByUser: {
        select: {
          id: true,
          name: true,
          email: true,
        },
      },
      syncRecords: {
        select: {
          provider: true,
          status: true,
          lastSyncedAt: true,
          lastError: true,
          attemptCount: true,
        },
      },
      outboxJobs: {
        where: {
          status: {
            in: ['pending', 'processing', 'failed', 'dead'],
          },
        },
        orderBy: [
          { status: 'asc' },
          { scheduledAt: 'asc' },
          { createdAt: 'desc' },
        ],
        select: {
          provider: true,
          status: true,
          operation: true,
          attemptCount: true,
          scheduledAt: true,
          lastError: true,
          createdAt: true,
        },
      },
      reminderJobs: {
        orderBy: [
          { scheduledFor: 'asc' },
          { createdAt: 'asc' },
        ],
        take: 12,
        include: {
          notification: {
            include: {
              deliveries: {
                select: {
                  channel: true,
                  status: true,
                  deliveredAt: true,
                  lastAttemptAt: true,
                  lastError: true,
                },
              },
            },
          },
        },
      },
      notifications: {
        orderBy: { createdAt: 'desc' },
        take: 5,
        include: {
          deliveries: {
            select: {
              channel: true,
              status: true,
              deliveredAt: true,
              lastAttemptAt: true,
              lastError: true,
            },
          },
        },
      },
    },
  });

  if (!task) {
    return { success: false as const, error: 'Task not found' };
  }

  return { success: true as const, task };
}

export async function reviewConversationTask(input: ConversationTaskReviewInput) {
  await assertCrmActionAllowed("tasks/actions.ts", "reviewConversationTask");
  return reviewNextStep(input);
}

export async function createReviewedConversationTask(input: ReviewedConversationTaskInput) {
  await assertCrmActionAllowed("tasks/actions.ts", "createReviewedConversationTask");
  return createNextStep(input);
}

export async function createContactTask(input: z.input<typeof createTaskSchema>) {
    await assertCrmActionAllowed("tasks/actions.ts", "createContactTask");
  const { location, userId, currentUserTimeZone } = await getAuthContext();
  const parsed = createTaskSchema.parse(input);

  let conversationId: string | null = null;
  let contactId: string | null = null;
  if (parsed.conversationId) {
    const access = await getActiveContactsAccess(location.id);
    if (!access || access.internalUserId !== userId) throw new Error("Unauthorized");
    const conversation = await db.conversation.findFirst({
      where: {
        ...buildConversationReferenceWhere(location.id, parsed.conversationId),
        deletedAt: null,
        contact: { is: {
          ...buildContactManageWhere(access),
          ...(parsed.contactId ? { OR: [{ id: parsed.contactId }, { ghlContactId: parsed.contactId }] } : {}),
        } },
      },
      select: { id: true, contactId: true },
    });
    if (!conversation) return { success: false, error: "This conversation is no longer available for this contact." };
    conversationId = conversation.id;
    contactId = conversation.contactId;
  } else if (parsed.contactId) {
    const contact = await resolveContact(location.id, parsed.contactId);
    contactId = contact?.id || null;
  }

  if (!contactId) {
    return { success: false, error: 'Contact not found for task' };
  }

  let assignedUserId: string | null = null;
  if (parsed.assignedUserId) {
    const assignee = await db.user.findFirst({
      where: {
        id: parsed.assignedUserId,
        locations: { some: { id: location.id } },
      },
      select: { id: true },
    });
    assignedUserId = assignee?.id || null;
  }

  const dueAt = parseDueAt(parsed.dueAt || null, currentUserTimeZone);
  const reminderOffsets = parsed.reminderMode === 'custom'
    ? normalizeReminderOffsets(parsed.reminderOffsets)
    : Prisma.JsonNull;

  const task = await db.contactTask.create({
    data: {
      locationId: location.id,
      contactId,
      conversationId,
      title: parsed.title,
      description: parsed.description || null,
      dueAt,
      priority: parsed.priority,
      source: parsed.source,
      assignedUserId,
      reminderMode: parsed.reminderMode,
      reminderOffsets,
      createdByUserId: userId,
      updatedByUserId: userId,
    },
    include: {
      syncRecords: true,
    },
  });

  // Fire-and-forget: sync + reminders run in the background
  void Promise.allSettled([
    enqueueTaskSyncJobs({ taskId: task.id, operation: 'create' }),
    rebuildTaskReminderJobs(task.id),
  ]).catch((err) => console.error('[task-sync] background enqueue error (create):', err));

  return { success: true, task };
}

export async function updateContactTask(input: z.input<typeof updateTaskSchema>) {
  await assertCrmActionAllowed("tasks/actions.ts", "updateContactTask");
  return updateTask(input, false);
}

export async function updateConversationTask(input: z.input<typeof updateTaskSchema>) {
  await assertCrmActionAllowed("tasks/actions.ts", "updateConversationTask");
  return updateTask(input, true);
}

async function updateTask(input: z.input<typeof updateTaskSchema>, fromInbox: boolean) {
  const { location, userId, currentUserTimeZone } = await getAuthContext();
  const parsed = updateTaskSchema.parse(input);
  const visibility = fromInbox ? await inboxTaskMutationFilter(location.id) : {};

  const existing = await db.contactTask.findFirst({
    where: {
      ...visibility,
      id: parsed.taskId,
      locationId: location.id,
      deletedAt: null,
    },
    select: {
      id: true,
      dueAt: true,
    },
  });

  if (!existing) {
    return { success: false, error: 'Task not found' };
  }

  let assignedUserId: string | null | undefined = undefined;
  if (parsed.assignedUserId !== undefined) {
    if (!parsed.assignedUserId) {
      assignedUserId = null;
    } else {
      const assignee = await db.user.findFirst({
        where: {
          id: parsed.assignedUserId,
          locations: { some: { id: location.id } },
        },
        select: { id: true },
      });
      assignedUserId = assignee?.id || null;
    }
  }

  const dueAt = parsed.dueAt === undefined
    ? undefined
    : parseDueAt(parsed.dueAt, currentUserTimeZone);
  const reminderOffsets = parsed.reminderMode === undefined
    ? undefined
    : parsed.reminderMode === 'custom'
      ? normalizeReminderOffsets(parsed.reminderOffsets)
      : Prisma.JsonNull;

  const task = await db.contactTask.update({
    where: { id: existing.id, ...visibility },
    data: {
      ...(parsed.title !== undefined ? { title: parsed.title } : {}),
      ...(parsed.description !== undefined ? { description: parsed.description || null } : {}),
      ...(parsed.priority !== undefined ? { priority: parsed.priority } : {}),
      ...(dueAt !== undefined ? { dueAt } : {}),
      ...(assignedUserId !== undefined ? { assignedUserId } : {}),
      ...(parsed.reminderMode !== undefined ? { reminderMode: parsed.reminderMode } : {}),
      ...(reminderOffsets !== undefined ? { reminderOffsets } : {}),
      updatedByUserId: userId,
      syncVersion: { increment: 1 },
    },
    include: {
      syncRecords: true,
    },
  });

  // Fire-and-forget: sync + reminders run in the background
  void Promise.allSettled([
    enqueueTaskSyncJobs({ taskId: task.id, operation: 'update' }),
    rebuildTaskReminderJobs(task.id),
  ]).catch((err) => console.error('[task-sync] background enqueue error (update):', err));

  return { success: true, task };
}

function conversationTaskVisibility(access: ActiveContactsAccess, scope?: "my" | "location") {
  const assignedUserId = getConversationAssignmentUserId(access, scope);
  return {
    locationId: access.locationId,
    deletedAt: null,
    contact: { is: { locationId: access.locationId, assignedUserId } },
    OR: [
      { conversationId: null },
      { conversation: { is: buildConversationVisibilityWhere(access, scope) } },
    ],
  } satisfies Prisma.ContactTaskWhereInput;
}

async function inboxTaskMutationFilter(locationId: string) {
  const access = await getActiveContactsAccess(locationId);
  if (!access) throw new Error("Unauthorized");
  return conversationTaskVisibility(access, "location");
}

export async function setContactTaskCompletion(taskId: string, completed: boolean) {
  await assertCrmActionAllowed("tasks/actions.ts", "setContactTaskCompletion");
  return changeTaskCompletion(taskId, completed, false);
}

export async function setConversationTaskCompletion(taskId: string, completed: boolean) {
  await assertCrmActionAllowed("tasks/actions.ts", "setConversationTaskCompletion");
  return changeTaskCompletion(taskId, completed, true);
}

async function changeTaskCompletion(taskId: string, completed: boolean, fromInbox: boolean) {
  const { location, userId } = await getAuthContext();

  const visibility = fromInbox ? await inboxTaskMutationFilter(location.id) : {};
  const existing = await db.contactTask.findFirst({
    where: {
      ...visibility,
      id: taskId,
      locationId: location.id,
      deletedAt: null,
    },
    select: { id: true },
  });

  if (!existing) {
    return { success: false, error: 'Task not found' };
  }

  const task = await db.contactTask.update({
    where: { id: existing.id, ...visibility },
    data: {
      status: completed ? 'completed' : 'open',
      completedAt: completed ? new Date() : null,
      updatedByUserId: userId,
      syncVersion: { increment: 1 },
    },
    include: {
      syncRecords: true,
    },
  });

  // Fire-and-forget: sync + reminders run in the background
  void Promise.allSettled([
    enqueueTaskSyncJobs({ taskId: task.id, operation: completed ? 'complete' : 'uncomplete' }),
    rebuildTaskReminderJobs(task.id),
  ]).catch((err) => console.error('[task-sync] background enqueue error (completion):', err));

  return { success: true, task };
}

export async function deleteContactTask(taskId: string) {
  await assertCrmActionAllowed("tasks/actions.ts", "deleteContactTask");
  return removeTask(taskId, false);
}

export async function deleteConversationTask(taskId: string) {
  await assertCrmActionAllowed("tasks/actions.ts", "deleteConversationTask");
  return removeTask(taskId, true);
}

async function removeTask(taskId: string, fromInbox: boolean) {
  const { location, userId } = await getAuthContext();

  const visibility = fromInbox ? await inboxTaskMutationFilter(location.id) : {};
  const existing = await db.contactTask.findFirst({
    where: {
      ...visibility,
      id: taskId,
      locationId: location.id,
      deletedAt: null,
    },
    select: { id: true },
  });

  if (!existing) {
    return { success: false, error: 'Task not found' };
  }

  const task = await db.contactTask.update({
    where: { id: existing.id, ...visibility },
    data: {
      deletedAt: new Date(),
      status: 'canceled',
      updatedByUserId: userId,
      syncVersion: { increment: 1 },
    },
  });

  // Fire-and-forget: sync + reminders run in the background
  void Promise.allSettled([
    enqueueTaskSyncJobs({ taskId: task.id, operation: 'delete' }),
    rebuildTaskReminderJobs(task.id),
  ]).catch((err) => console.error('[task-sync] background enqueue error (delete):', err));

  return { success: true, task };
}
