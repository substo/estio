'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Loader2, CheckCircle2, Trash2, Pencil, ExternalLink } from 'lucide-react';
import { toast } from 'sonner';
import { deleteConversationTask, getTaskDetail, setConversationTaskCompletion } from '@/app/(main)/admin/tasks/actions';
import { reminderOffsetLabel } from '@/lib/tasks/reminder-config';
import { FormButton, FormDialog, FormScope, formButtonClass } from '@/components/form';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { formatTaskPriorityLabel, getTaskPriorityTagClass } from '@/components/tasks/task-tone';
import { TaskEditorDialog } from '@/components/tasks/task-editor-dialog';

type TaskDetailDialogProps = {
  taskId?: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onTaskMutated?: (taskId: string) => void;
  onOpenConversation?: (conversationId: string) => void;
};

function formatDateTime(input?: Date | string | null, timeZone?: string | null) {
  if (!input) return null;
  const date = new Date(input);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('en-US', {
    timeZone: timeZone || undefined,
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

function getReminderStatusTone(status: string) {
  if (status === 'completed') return 'fm-tag--ok';
  if (status === 'failed' || status === 'dead') return 'fm-tag--warn';
  if (status === 'canceled') return '';
  return 'fm-tag--info';
}

export function TaskDetailDialog({
  taskId,
  open,
  onOpenChange,
  onTaskMutated,
  onOpenConversation,
}: TaskDetailDialogProps) {
  const [loading, setLoading] = useState(false);
  const [task, setTask] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [completing, setCompleting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const busy = completing || deleting;
  const [editorOpen, setEditorOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  useEffect(() => {
    if (!open || !taskId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);

    getTaskDetail(taskId)
      .then((result) => {
        if (cancelled) return;
        if (!result?.success) {
          setTask(null);
          setError(result?.error || 'Failed to load task details');
          return;
        }
        setTask(result.task);
      })
      .catch((nextError) => {
        if (cancelled) return;
        console.error('Failed to load task detail:', nextError);
        setError(nextError?.message || 'Failed to load task details');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, taskId]);

  const assigneeTimeZone = task?.assignedUser?.timeZone || null;
  const dueLabel = formatDateTime(task?.dueAt, assigneeTimeZone);
  const createdAtLabel = formatDateTime(task?.createdAt);
  const updatedAtLabel = formatDateTime(task?.updatedAt);
  const completedAtLabel = formatDateTime(task?.completedAt);

  const pendingReminderJobs = useMemo(
    () => (Array.isArray(task?.reminderJobs) ? task.reminderJobs : []).filter((job: any) => job.status !== 'canceled'),
    [task]
  );

  async function handleToggleComplete() {
    if (!task?.id) return;
    setCompleting(true);
    try {
      const result = await setConversationTaskCompletion(task.id, String(task.status || '').toLowerCase() !== 'completed');
      if (!result?.success) {
        toast.error(String(result?.error || 'Failed to update task'));
        return;
      }
      onTaskMutated?.(task.id);
      onOpenChange(false);
    } catch (nextError: any) {
      console.error('Failed to toggle task completion:', nextError);
      toast.error(nextError?.message || 'Failed to update task');
    } finally {
      setCompleting(false);
    }
  }

  async function handleDelete() {
    if (!task?.id) return;
    setDeleting(true);
    try {
      const result = await deleteConversationTask(task.id);
      if (!result?.success) {
        toast.error(String(result?.error || 'Failed to delete task'));
        return;
      }
      onTaskMutated?.(task.id);
      onOpenChange(false);
    } catch (nextError: any) {
      console.error('Failed to delete task:', nextError);
      toast.error(nextError?.message || 'Failed to delete task');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-[760px] max-h-[90vh] overflow-y-auto">
          <FormScope className="space-y-4" style={{ background: 'transparent' }}>
          <DialogHeader>
            <DialogTitle>{task?.title || 'Task details'}</DialogTitle>
            <DialogDescription>
              Reminder state, assignment, provider sync and related contact and conversation.
            </DialogDescription>
          </DialogHeader>

          {loading ? (
            <div className="flex items-center gap-2 py-8 text-sm text-form-muted">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading task details…
            </div>
          ) : error ? (
            <div className="rounded-md bg-form-soft px-3 py-2 text-sm text-form-danger">
              {error}
            </div>
          ) : !task ? (
            <div className="text-sm text-form-muted">Task not found.</div>
          ) : (
            <div className="space-y-5 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className={cn('fm-tag', getTaskPriorityTagClass(task.priority))}>
                  {formatTaskPriorityLabel(task.priority)}
                </span>
                <span className={cn('fm-tag', String(task.status || '').toLowerCase() === 'completed' ? 'fm-tag--ok' : 'fm-tag--info')}>
                  {formatTaskPriorityLabel(task.status || 'open')}
                </span>
                <span className="fm-tag fm-tag--info">
                  {task.assignedUser?.name || task.assignedUser?.email || 'Unassigned'}
                </span>
                {dueLabel ? (
                  <span className="fm-tag fm-tag--info">Due {dueLabel}</span>
                ) : (
                  <span className="fm-tag">No due date</span>
                )}
                <span className={cn('fm-tag', String(task.reminderMode || 'default') === 'off' ? '' : 'fm-tag--notice')}>
                  Reminders: {task.reminderMode || 'default'}
                </span>
              </div>

              {task.description ? (
                <div className="rounded-md bg-form-soft px-4 py-3 whitespace-pre-wrap text-form-body">
                  {task.description}
                </div>
              ) : null}

              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-3 rounded-lg bg-form-surface p-4">
                  <div className="font-semibold">Contact</div>
                  <div>{task.contact?.name || 'Unknown contact'}</div>
                  {task.contact?.email ? <div className="text-form-muted">{task.contact.email}</div> : null}
                  {task.contact?.phone ? <div className="text-form-muted">{task.contact.phone}</div> : null}
                  {task.contact?.id ? (
                    <Link href={`/admin/contacts/${task.contact.id}/view`} className={formButtonClass({ variant: 'secondary', size: 'sm' })}>
                      <ExternalLink aria-hidden="true" />
                      Open contact
                    </Link>
                  ) : null}
                </div>

                <div className="space-y-3 rounded-lg bg-form-surface p-4">
                  <div className="font-semibold">Conversation</div>
                  {task.conversation?.ghlConversationId ? (
                    <>
                      <div className="text-form-muted">Linked conversation available for this task.</div>
                      <div className="flex gap-2">
                        <FormButton
                          variant="secondary"
                          size="sm"
                          onClick={() => onOpenConversation?.(task.conversation.ghlConversationId)}
                        >
                          Open in workspace
                        </FormButton>
                        <Link
                          href={`/admin/conversations?id=${encodeURIComponent(task.conversation.ghlConversationId)}`}
                          className={formButtonClass({ variant: 'ghost', size: 'sm' })}
                        >
                          Full page
                        </Link>
                      </div>
                    </>
                  ) : (
                    <div className="text-form-muted">No linked conversation.</div>
                  )}
                </div>
              </div>

              <div className="space-y-3 rounded-lg bg-form-surface p-4">
                <div className="font-semibold">Reminder schedule</div>
                {pendingReminderJobs.length === 0 ? (
                  <div className="text-form-muted">
                    {String(task.reminderMode || 'default') === 'off'
                      ? 'This task has reminders turned off.'
                      : !task.assignedUserId
                        ? 'No reminders until assigned.'
                        : !task.dueAt
                          ? 'No reminders until a due date is set.'
                          : 'No pending reminder jobs found.'}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {pendingReminderJobs.map((job: any) => (
                      <div key={job.id} className="rounded-md bg-form-soft px-3 py-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={cn('fm-tag', getReminderStatusTone(job.status || 'pending'))}>
                            {formatTaskPriorityLabel(job.status)}
                          </span>
                          <span className="font-medium">{reminderOffsetLabel(Number(job.offsetMinutes || 0))}</span>
                          <span className="text-form-muted">
                            {formatDateTime(job.scheduledFor, assigneeTimeZone)}
                          </span>
                        </div>
                        {job.notification?.deliveries?.length ? (
                          <div className="mt-2 flex flex-wrap gap-2">
                            {job.notification.deliveries.map((delivery: any) => (
                              <span key={`${job.id}-${delivery.channel}`} className="fm-tag">
                                {delivery.channel}: {delivery.status}
                              </span>
                            ))}
                          </div>
                        ) : null}
                        {job.lastError ? (
                          <div className="mt-2 text-xs text-form-danger">{job.lastError}</div>
                        ) : null}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-3 rounded-lg bg-form-surface p-4">
                <div className="font-semibold">Provider sync</div>
                <div className="flex flex-wrap gap-2">
                  {(task.syncRecords || []).map((record: any) => (
                    <span key={`${record.provider}-${record.status}`} className="fm-tag">
                      {record.provider}: {record.status}
                    </span>
                  ))}
                  {(task.syncRecords || []).length === 0 ? (
                    <span className="text-form-muted">No provider sync records yet.</span>
                  ) : null}
                </div>
              </div>

              <div className="grid gap-2 rounded-lg bg-form-surface p-4 text-xs text-form-muted md:grid-cols-2">
                <div>Created: {createdAtLabel || 'Unknown'}</div>
                <div>Updated: {updatedAtLabel || 'Unknown'}</div>
                <div>Completed: {completedAtLabel || 'Not completed'}</div>
                <div>Created by: {task.createdByUser?.name || task.createdByUser?.email || 'Unknown'}</div>
                <div>Updated by: {task.updatedByUser?.name || task.updatedByUser?.email || 'Unknown'}</div>
              </div>
            </div>
          )}

          <DialogFooter className="sm:justify-between">
            <div className="flex flex-wrap gap-2">
              <FormButton
                variant="secondary"
                onClick={() => setEditorOpen(true)}
                disabled={!task?.id || busy || loading}
                icon={<Pencil aria-hidden="true" />}
              >
                Edit
              </FormButton>
              <FormButton
                variant="primary"
                onClick={handleToggleComplete}
                disabled={!task?.id || busy || loading}
                loading={completing}
                icon={<CheckCircle2 aria-hidden="true" />}
              >
                {String(task?.status || '').toLowerCase() === 'completed' ? 'Reopen' : 'Mark done'}
              </FormButton>
            </div>

            <FormButton
              variant="danger"
              onClick={() => setConfirmDeleteOpen(true)}
              disabled={!task?.id || busy || loading}
              loading={deleting}
              icon={<Trash2 aria-hidden="true" />}
            >
              Delete
            </FormButton>
          </DialogFooter>
          </FormScope>
        </DialogContent>
      </Dialog>

      <FormDialog
        open={confirmDeleteOpen}
        onOpenChange={setConfirmDeleteOpen}
        title="Delete task?"
        description="This removes the task for everyone. It cannot be undone."
        actions={
          <>
            <FormButton variant="ghost" onClick={() => setConfirmDeleteOpen(false)}>Cancel</FormButton>
            <FormButton
              variant="danger"
              onClick={() => {
                setConfirmDeleteOpen(false);
                void handleDelete();
              }}
            >
              Delete task
            </FormButton>
          </>
        }
      />

      <TaskEditorDialog inbox
        open={editorOpen}
        onOpenChange={setEditorOpen}
        mode="edit"
        task={task}
        contactId={task?.contactId}
        conversationId={task?.conversationId}
        onSaved={() => {
          if (!task?.id) return;
          onTaskMutated?.(task.id);
          getTaskDetail(task.id).then((result) => {
            if (result?.success) {
              setTask(result.task);
            }
          });
        }}
      />
    </>
  );
}
