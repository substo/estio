'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Plus, Trash2, Circle, CheckCircle2, Clock3, AlertCircle, Ban, Pencil } from 'lucide-react';
import { FormButton, FormDialog, FormScope, SegmentedControl } from '@/components/form';
import { TaskEditorDialog } from '@/components/tasks/task-editor-dialog';
import { notifyTasksMutated, useTasksMutatedRefresh } from '@/components/tasks/task-list-events';
import {
  decrementTaskCounts,
  formatTaskDueLabel,
  isCompletedTask,
  normalizeTask,
  transitionCompletionCounts,
  type TaskCounts,
} from '@/components/tasks/task-list-utils';
import { formatTaskPriorityLabel, getTaskPriorityTagClass } from '@/components/tasks/task-tone';
import { cn } from '@/lib/utils';
import {
  deleteContactTask,
  listContactTasks,
  setContactTaskCompletion,
} from '@/app/(main)/admin/tasks/actions';

type TaskFilter = 'open' | 'completed' | 'all';

type ContactTaskManagerProps = {
  contactId: string;
  conversationId?: string | null;
  compact?: boolean;
  className?: string;
  title?: string | null;
};

const TASK_SYNC_MAX_ATTEMPTS = 6;

type SyncRecord = {
  provider: string;
  status?: string | null;
  lastSyncedAt?: string | Date | null;
  lastError?: string | null;
};

type OutboxJob = {
  provider: string;
  status?: string | null;
  operation?: string | null;
  attemptCount?: number | null;
  scheduledAt?: string | Date | null;
  lastError?: string | null;
  createdAt?: string | Date | null;
};

type ProviderSyncStatus = 'synced' | 'error' | 'pending' | 'processing' | 'retrying' | 'dead' | 'disabled';

type ProviderBadge = {
  provider: string;
  key: string;
  status: ProviderSyncStatus;
  attemptsText?: string;
  title?: string;
};

const PROVIDER_ICON_SOURCES: Record<string, { src: string; alt: string }> = {
  ghl: {
    src: 'https://www.gohighlevel.com/favicon.ico',
    alt: 'GoHighLevel',
  },
  google: {
    src: 'https://www.gstatic.com/images/branding/productlogos/tasks/v9/192px.svg',
    alt: 'Google Tasks',
  },
};

function getProviderSyncTone(status: ProviderSyncStatus) {
  if (status === 'synced') return 'fm-tag--ok';
  if (status === 'processing' || status === 'pending') return 'fm-tag--info';
  if (status === 'retrying') return 'fm-tag--notice';
  if (status === 'dead' || status === 'error') return 'fm-tag--warn';
  return '';
}

function getProviderName(provider: string) {
  const normalized = String(provider || '').toLowerCase();
  if (normalized === 'ghl') return 'GoHighLevel';
  if (normalized === 'google') return 'Google Tasks';
  return provider.toUpperCase();
}

function getProviderStatusLabel(status: ProviderSyncStatus, attemptsText?: string) {
  if (status === 'synced') return 'synced';
  if (status === 'processing') return 'syncing now';
  if (status === 'retrying') return attemptsText ? `retrying (${attemptsText})` : 'retrying';
  if (status === 'pending') return 'queued';
  if (status === 'disabled') return 'disabled';
  if (status === 'dead') return 'attention required';
  return 'sync error';
}

function renderProviderStatusIcon(status: ProviderSyncStatus) {
  if (status === 'synced') return <CheckCircle2 className="h-3 w-3 text-form-accent" />;
  if (status === 'processing') return <Loader2 className="h-3 w-3 animate-spin text-form-body" />;
  if (status === 'pending') return <Clock3 className="h-3 w-3 text-form-body" />;
  if (status === 'retrying') return <Clock3 className="h-3 w-3 text-form-notice" />;
  if (status === 'disabled') return <Ban className="h-3 w-3 text-form-muted" />;
  return <AlertCircle className="h-3 w-3 text-form-danger" />;
}

function ProviderPlatformIcon({ provider }: { provider: string }) {
  const normalized = String(provider || '').toLowerCase();
  const source = PROVIDER_ICON_SOURCES[normalized];
  const [failedToLoad, setFailedToLoad] = useState(false);

  if (!source || failedToLoad) {
    return (
      <span className="inline-flex h-3.5 w-3.5 items-center justify-center rounded bg-form-soft text-xs font-semibold text-form-body">
        {normalized.slice(0, 2).toUpperCase() || '?'}
      </span>
    );
  }

  return (
    <img
      src={source.src}
      alt={source.alt}
      className="h-3.5 w-3.5 shrink-0 rounded-[2px]"
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailedToLoad(true)}
    />
  );
}

function pickProviderOutboxState(outboxJobs: OutboxJob[]) {
  if (!outboxJobs.length) return null;

  const byPriority = ['dead', 'failed', 'processing', 'pending'];
  for (const status of byPriority) {
    const match = outboxJobs
      .filter((job) => (job.status || '').toLowerCase() === status)
      .sort((a, b) => +new Date(b.createdAt || 0) - +new Date(a.createdAt || 0))[0];

    if (match) return match;
  }

  return null;
}

function buildProviderBadges(syncRecords: SyncRecord[], outboxJobs: OutboxJob[]): ProviderBadge[] {
  const providers = new Set<string>();
  syncRecords.forEach((record) => providers.add(String(record.provider || '').toLowerCase()));
  outboxJobs.forEach((job) => providers.add(String(job.provider || '').toLowerCase()));

  const badges: ProviderBadge[] = [];

  for (const provider of providers) {
    if (!provider) continue;

    const syncRecord = syncRecords.find((record) => String(record.provider || '').toLowerCase() === provider);
    const providerOutbox = outboxJobs.filter((job) => String(job.provider || '').toLowerCase() === provider);
    const outboxState = pickProviderOutboxState(providerOutbox);

    if (outboxState) {
      const status = String(outboxState.status || '').toLowerCase();

      if (status === 'dead') {
        badges.push({
          provider,
          key: `${provider}-dead`,
          status: 'dead',
          title: outboxState.lastError || 'Sync is dead; requires manual intervention',
        });
        continue;
      }

      if (status === 'failed') {
        const attempts = Math.max(1, Number(outboxState.attemptCount || 1));
        const nextRetry = formatTaskDueLabel(outboxState.scheduledAt || null);
        const retryTitle = nextRetry
          ? `Retry ${attempts}/${TASK_SYNC_MAX_ATTEMPTS} scheduled for ${nextRetry}`
          : `Retry ${attempts}/${TASK_SYNC_MAX_ATTEMPTS} scheduled`;

        badges.push({
          provider,
          key: `${provider}-retrying`,
          status: 'retrying',
          attemptsText: `${attempts}/${TASK_SYNC_MAX_ATTEMPTS}`,
          title: outboxState.lastError ? `${retryTitle}\n${outboxState.lastError}` : retryTitle,
        });
        continue;
      }

      if (status === 'processing') {
        badges.push({
          provider,
          key: `${provider}-processing`,
          status: 'processing',
          title: 'Sync operation in progress',
        });
        continue;
      }

      badges.push({
        provider,
        key: `${provider}-pending`,
        status: 'pending',
        title: 'Sync queued',
      });
      continue;
    }

    const syncStatus = String(syncRecord?.status || '').toLowerCase();
    if (syncStatus === 'synced') {
      badges.push({
        provider,
        key: `${provider}-synced`,
        status: 'synced',
        title: syncRecord?.lastSyncedAt ? `Last synced ${formatTaskDueLabel(syncRecord.lastSyncedAt)}` : 'Synced',
      });
      continue;
    }

    if (syncStatus === 'disabled') {
      badges.push({
        provider,
        key: `${provider}-disabled`,
        status: 'disabled',
        title: syncRecord?.lastError || 'Sync disabled',
      });
      continue;
    }

    if (syncStatus === 'error') {
      badges.push({
        provider,
        key: `${provider}-error`,
        status: 'error',
        title: syncRecord?.lastError || 'Last sync attempt failed',
      });
      continue;
    }

    badges.push({
      provider,
      key: `${provider}-pending`,
      status: 'pending',
      title: 'Awaiting first successful sync',
    });
  }

  return badges.sort((a, b) => a.provider.localeCompare(b.provider));
}

export function ContactTaskManager({
  contactId,
  conversationId,
  compact = false,
  className,
  title = null,
}: ContactTaskManagerProps) {
  const [tasks, setTasks] = useState<any[]>([]);
  const [counts, setCounts] = useState({ all: 0, open: 0, completed: 0 });
  const [filter, setFilter] = useState<TaskFilter>('open');
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorTask, setEditorTask] = useState<any | null>(null);
  const [busyTaskIds, setBusyTaskIds] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const [taskToDeleteId, setTaskToDeleteId] = useState<string | null>(null);
  const loadRequestIdRef = useRef(0);

  const setTaskBusyState = useCallback((taskId: string, isBusy: boolean) => {
    setBusyTaskIds((prev) => {
      if (isBusy) {
        return { ...prev, [taskId]: true };
      }

      if (!prev[taskId]) return prev;
      const next = { ...prev };
      delete next[taskId];
      return next;
    });
  }, []);

  const loadTasks = useCallback(async (options?: { silent?: boolean }) => {
    const silent = options?.silent ?? false;
    if (!contactId) return;
    const requestId = ++loadRequestIdRef.current;

    if (silent) {
      setRefreshing(true);
    } else {
      setLoading(true);
      setError(null);
    }

    try {
      const res = await listContactTasks(contactId, filter, {
        includeProviderState: true,
      });
      if (requestId !== loadRequestIdRef.current) return;

      if (!res?.success) {
        if (!silent) {
          setTasks([]);
          setCounts({ all: 0, open: 0, completed: 0 });
        }
        setError(res?.error || 'Failed to load tasks');
        return;
      }

      setTasks(Array.isArray(res.tasks) ? res.tasks.map(normalizeTask) : []);
      setCounts(res.counts || { all: 0, open: 0, completed: 0 });
    } catch (e: any) {
      if (requestId !== loadRequestIdRef.current) return;
      setError(e?.message || 'Failed to load tasks');
    } finally {
      if (requestId !== loadRequestIdRef.current) return;
      if (silent) {
        setRefreshing(false);
      } else {
        setLoading(false);
      }
    }
  }, [contactId, filter]);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  const refreshTasksOnMutation = useCallback(() => void loadTasks({ silent: true }), [loadTasks]);
  useTasksMutatedRefresh(refreshTasksOnMutation);

  const openAddTaskModal = useCallback(() => {
    setError(null);
    setEditorTask(null);
    setEditorOpen(true);
  }, []);

  const handleEditorSaved = useCallback(() => {
    setEditorOpen(false);
    setEditorTask(null);
    void loadTasks({ silent: true });
  }, [loadTasks]);

  const handleToggleComplete = async (taskId: string, completed: boolean) => {
    const previousTasks = tasks;
    const previousCounts = counts;
    const targetTask = previousTasks.find((task) => task.id === taskId);
    if (!targetTask) return;

    setTaskBusyState(taskId, true);
    setError(null);

    const wasCompleted = isCompletedTask(targetTask);
    if (wasCompleted !== completed) {
      setCounts((prev) => transitionCompletionCounts(prev, completed));
    }

    setTasks((prev) =>
      prev.flatMap((task) => {
        if (task.id !== taskId) return [task];

        const nextTask = normalizeTask({
          ...task,
          status: completed ? 'completed' : 'open',
          completedAt: completed ? new Date().toISOString() : null,
        });

        if (filter === 'open' && completed) return [];
        if (filter === 'completed' && !completed) return [];
        return [nextTask];
      })
    );

    try {
      const res = await setContactTaskCompletion(taskId, completed);
      if (!res?.success) {
        setTasks(previousTasks);
        setCounts(previousCounts);
        setError(res?.error || 'Failed to update task');
        return;
      }

      const updatedTask = normalizeTask(res.task);
      setTasks((prev) => prev.map((task) => (task.id === taskId ? updatedTask : task)));
      notifyTasksMutated();
    } catch (e: any) {
      setTasks(previousTasks);
      setCounts(previousCounts);
      setError(e?.message || 'Failed to update task');
    } finally {
      setTaskBusyState(taskId, false);
    }
  };

  const handleDelete = async (taskId: string) => {
    const previousTasks = tasks;
    const previousCounts = counts;
    const taskToDelete = previousTasks.find((task) => task.id === taskId);
    if (!taskToDelete) return;

    setError(null);
    setTasks((prev) => prev.filter((task) => task.id !== taskId));
    setCounts((prev) => decrementTaskCounts(prev, taskToDelete));

    try {
      const res = await deleteContactTask(taskId);
      if (!res?.success) {
        setTasks(previousTasks);
        setCounts(previousCounts);
        setError(res?.error || 'Failed to delete task');
        return;
      }

      notifyTasksMutated();
    } catch (e: any) {
      setTasks(previousTasks);
      setCounts(previousCounts);
      setError(e?.message || 'Failed to delete task');
    }
  };

  const confirmDelete = () => {
    const taskId = taskToDeleteId;
    setTaskToDeleteId(null);
    if (taskId) void handleDelete(taskId);
  };

  const showBlockingLoader = loading && tasks.length === 0;

  return (
    <FormScope className={cn('space-y-3', className)} style={{ background: 'transparent' }}>
      <div className={cn('flex flex-wrap items-center gap-2', title ? 'justify-between' : 'justify-end')}>
        {title && <div className="text-sm font-semibold">{title}</div>}
        <div className="flex flex-wrap items-center gap-2">
          {refreshing && <Loader2 className="h-3.5 w-3.5 animate-spin text-form-muted" aria-label="Refreshing" />}
          <SegmentedControl<TaskFilter>
            label="Task filter"
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'open', label: `Open ${counts.open}` },
              { value: 'completed', label: `Done ${counts.completed}` },
              { value: 'all', label: `All ${counts.all}` },
            ]}
          />
          <FormButton variant="primary" size="sm" onClick={openAddTaskModal} icon={<Plus aria-hidden="true" />}>
            Add task
          </FormButton>
        </div>
      </div>

      <TaskEditorDialog
        open={editorOpen}
        onOpenChange={(open) => {
          setEditorOpen(open);
          if (!open) {
            setEditorTask(null);
          }
        }}
        mode={editorTask ? 'edit' : 'create'}
        contactId={contactId}
        conversationId={conversationId}
        task={editorTask}
        onSaved={handleEditorSaved}
      />

      {error && <div className="text-xs text-form-danger">{error}</div>}

      <div className="space-y-2">
        {showBlockingLoader ? (
          <div className="flex items-center gap-2 text-xs text-form-muted py-2">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading tasks…
          </div>
        ) : tasks.length === 0 ? (
          <div className="text-xs text-form-muted py-2">No tasks in this view.</div>
        ) : (
          tasks.map((task) => {
            const isCompleted = task.status === 'completed';
            const dueLabel = formatTaskDueLabel(task.dueAt);
            const syncRecords: SyncRecord[] = Array.isArray(task.syncRecords) ? task.syncRecords : [];
            const outboxJobs: OutboxJob[] = Array.isArray(task.outboxJobs) ? task.outboxJobs : [];
            const providerBadges = buildProviderBadges(syncRecords, outboxJobs);
            const isBusy = Boolean(busyTaskIds[task.id]);

            return (
              <div key={task.id} className="rounded-lg bg-form-surface p-3 text-xs space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    className={cn('flex items-start gap-2 text-left flex-1', isBusy && 'opacity-70 cursor-not-allowed')}
                    onClick={() => handleToggleComplete(task.id, !isCompleted)}
                    disabled={isBusy}
                  >
                    {isCompleted ? (
                      <CheckCircle2 className="h-4 w-4 text-form-accent mt-0.5 shrink-0" />
                    ) : (
                      <Circle className="h-4 w-4 text-form-muted mt-0.5 shrink-0" />
                    )}
                    <span className={cn('font-medium text-sm', isCompleted && 'line-through text-form-muted')}>
                      {task.title}
                    </span>
                  </button>

                  <div className="flex items-center gap-1">
                    <FormButton
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Edit task"
                      title="Edit task"
                      onClick={() => {
                        setEditorTask(task);
                        setEditorOpen(true);
                      }}
                      disabled={isBusy}
                      icon={<Pencil aria-hidden="true" />}
                    />
                    <FormButton
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Delete task"
                      title="Delete task"
                      onClick={() => setTaskToDeleteId(task.id)}
                      disabled={isBusy}
                      icon={isBusy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Trash2 aria-hidden="true" />}
                    />
                  </div>
                </div>

                {task.description && (
                  <div className="ml-6 rounded-md bg-form-soft px-3 py-2 text-xs text-form-body whitespace-pre-wrap">{task.description}</div>
                )}

                <div className="flex flex-wrap items-center gap-1.5 pl-6">
                  <span className={cn('fm-tag', getTaskPriorityTagClass(task.priority))}>
                    {formatTaskPriorityLabel(task.priority)}
                  </span>

                  {dueLabel && (
                    <span className="fm-tag fm-tag--info gap-1">
                      <Clock3 className="h-3 w-3" />
                      {dueLabel}
                    </span>
                  )}

                  {task.assignedUser?.name || task.assignedUser?.email ? (
                    <span className="fm-tag fm-tag--info">
                      {task.assignedUser?.name || task.assignedUser?.email}
                    </span>
                  ) : (
                    <span className="fm-tag">No reminders until assigned</span>
                  )}

                  {!dueLabel && String(task.reminderMode || 'default') !== 'off' && (
                    <span className="fm-tag">Set due date to schedule reminders</span>
                  )}

                  {providerBadges.map((badge) => (
                    <span
                      key={`${task.id}-${badge.key}`}
                      className={cn(
                        'fm-tag gap-1',
                        getProviderSyncTone(badge.status),
                      )}
                      aria-label={`${getProviderName(badge.provider)} ${getProviderStatusLabel(badge.status, badge.attemptsText)}`}
                      title={badge.title}
                    >
                      <ProviderPlatformIcon provider={badge.provider} />
                      {renderProviderStatusIcon(badge.status)}
                    </span>
                  ))}
                </div>
              </div>
            );
          })
        )}
      </div>

      <FormDialog
        open={!!taskToDeleteId}
        onOpenChange={(open) => !open && setTaskToDeleteId(null)}
        title="Delete task?"
        description="This removes the task for everyone. It cannot be undone."
        actions={
          <>
            <FormButton variant="ghost" onClick={() => setTaskToDeleteId(null)}>Cancel</FormButton>
            <FormButton variant="danger" onClick={confirmDelete}>Delete task</FormButton>
          </>
        }
      />
    </FormScope>
  );
}
