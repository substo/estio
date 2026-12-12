import { buildTaskReminderDeepLink } from "../tasks/reminder-links";
import { subjectUpdatesHref } from "../studio/knowledge-update-review-policy";
import { recordLinkId } from "../studio/record-link-policy";
import { subjectChangeHref } from "../studio/knowledge-v2-review-policy";

const settingsTarget = "/settings/notifications";
export const locationSessionNotificationTarget = "/settings/team";

export function conversationNotificationTarget(conversationId?: string | null) {
  return `/admin/conversations?mode=chats${conversationId ? `&id=${encodeURIComponent(conversationId)}` : ""}`;
}

export function importNotificationTarget(recordId: string, kind?: string, subjectId?: string, reason?: string) {
  if (kind === "review" && subjectId && recordLinkId(subjectId)) return subjectUpdatesHref(subjectId, { sourceId: recordId });
  const item = `/studio/library/${recordId}`;
  if (kind === "blocked" && reason === "no_subject") return `${item}?knowledgeSetup=no_subject`;
  if (kind === "blocked" && reason && ["no_mac", "transcription_off", "tools_missing", "companion_outdated"].includes(reason)) {
    return `${item}?transcriptionSetup=${reason}#import-status`;
  }
  return kind === "failed" || kind === "blocked" ? `${item}#import-status` : item;
}

type NotificationTarget = {
  type: string;
  payload?: unknown;
  deepLinkUrl?: string | null;
  taskId?: string | null;
  contactId?: string | null;
  conversationId?: string | null;
};

function localTarget(value?: string | null) {
  return value && /^\/(?![\/\\])/.test(value) && !/[\\\u0000-\u0020\u007f]/.test(value) ? value : null;
}

function payloadString(payload: unknown, key: string) {
  if (!payload || typeof payload !== "object" || !(key in payload)) return undefined;
  const value = (payload as Record<string, unknown>)[key];
  return typeof value === "string" ? value : undefined;
}

export function legacyImportReviewRecord(notification: NotificationTarget) {
  if (notification.type !== "studio_library_import" || payloadString(notification.payload, "kind") !== "review") return;
  const recordId = payloadString(notification.payload, "recordId");
  const subjectId = payloadString(notification.payload, "subjectId");
  if (recordId && recordLinkId(recordId) && !(subjectId && recordLinkId(subjectId))) return recordId;
}

export function notificationTarget(notification: NotificationTarget, legacySubjectId?: string) {
  if (notification.type === "studio_library_import") {
    const recordId = payloadString(notification.payload, "recordId");
    const kind = payloadString(notification.payload, "kind");
    const subjectId = payloadString(notification.payload, "subjectId") ?? legacySubjectId;
    const reason = payloadString(notification.payload, "reason");
    return recordId && recordLinkId(recordId) ? importNotificationTarget(recordId, kind, subjectId, reason) : "/studio/library";
  }
  if (notification.type === "studio_knowledge_change") {
    const subjectId = payloadString(notification.payload, "subjectId");
    const changeId = payloadString(notification.payload, "changeId");
    return subjectId && changeId && recordLinkId(subjectId) && recordLinkId(changeId) ? subjectChangeHref(subjectId, changeId) : settingsTarget;
  }
  const stored = localTarget(notification.deepLinkUrl);
  if (stored) return stored;
  if (notification.type === "security_location_session") return locationSessionNotificationTarget;
  if (notification.taskId) return buildTaskReminderDeepLink({ taskId: notification.taskId, conversationId: notification.conversationId });
  if (notification.conversationId || notification.type === "whatsapp_inbound") return conversationNotificationTarget(notification.conversationId);
  if (notification.contactId) return `/admin/contacts/${encodeURIComponent(notification.contactId)}/view`;
  if (notification.type === "task_deadline") return "/admin/conversations?view=tasks";
  return settingsTarget;
}
