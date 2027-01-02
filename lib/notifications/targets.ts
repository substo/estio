import { DEVICE_ROUTES } from "../settings/device-routes";
import { buildTaskReminderDeepLink } from "../tasks/reminder-links";
import { acceptedImportText, type ImportResult } from "../studio/import-knowledge-policy";
import { importReviewJobIds, subjectUpdatesHref } from "../studio/knowledge-update-review-policy";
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

export function importResultTarget(recordId: string, result: Pick<ImportResult, "subjectId" | "bindingId" | "jobIds" | "taught">) {
  const { taught, subjectId, bindingId, jobIds } = result;
  return taught.review > 0 || acceptedImportText(taught)
    ? subjectUpdatesHref(subjectId, { sourceId: recordId, bindingId: bindingId ?? undefined, jobIds, applied: !taught.review })
    : `/studio/library/${recordId}#knowledge-import`;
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

export function savedImportNotificationScope(notification: NotificationTarget) {
  if (notification.type !== "studio_library_import") return null;
  const recordId = payloadString(notification.payload, "recordId");
  const subjectId = payloadString(notification.payload, "subjectId");
  const bindingId = payloadString(notification.payload, "bindingId");
  const jobIds = importReviewJobIds(payloadString(notification.payload, "runs"));
  return recordId && recordLinkId(recordId) && subjectId && recordLinkId(subjectId) && jobIds?.length
    && (!bindingId || recordLinkId(bindingId)) ? { recordId, subjectId, bindingId, jobIds } : null;
}

export function legacyImportReviewRecord(notification: NotificationTarget) {
  if (notification.type !== "studio_library_import" || payloadString(notification.payload, "kind") !== "review") return;
  const recordId = payloadString(notification.payload, "recordId");
  const subjectId = payloadString(notification.payload, "subjectId");
  if (recordId && recordLinkId(recordId) && !(subjectId && recordLinkId(subjectId))) return recordId;
}

export function notificationTarget(notification: NotificationTarget, legacySubjectId?: string) {
  if (notification.type === "studio_library_import") {
    const scope = savedImportNotificationScope(notification);
    if (scope) return localTarget(notification.deepLinkUrl) ?? `/studio/library/${scope.recordId}#knowledge-import`;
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
  // Saved Mac notices identify the device by fragment. Build the link from
  // that identity so a notification created before the move still opens it.
  if (notification.type === "studio_knowledge_cli") {
    const device = stored?.match(/#knowledge-cli-([a-zA-Z0-9_-]+)$/);
    if (device) return DEVICE_ROUTES.computer + device[0];
  }
  if (stored) return stored;
  if (notification.type === "security_location_session") return locationSessionNotificationTarget;
  if (notification.taskId) return buildTaskReminderDeepLink({ taskId: notification.taskId, conversationId: notification.conversationId });
  if (notification.conversationId || notification.type === "whatsapp_inbound") return conversationNotificationTarget(notification.conversationId);
  if (notification.contactId) return `/admin/contacts/${encodeURIComponent(notification.contactId)}/view`;
  if (notification.type === "task_deadline") return "/admin/conversations?view=tasks";
  return settingsTarget;
}
