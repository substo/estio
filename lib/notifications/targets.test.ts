import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { legacyImportReviewRecord, notificationTarget } from "./targets";

const recordId = "72627b67-3bb2-4298-ba88-4ef41ca25c40";
const subjectId = "72627b67-3bb2-4298-ba88-4ef41ca25c41";
const libraryItem = `/studio/library/${recordId}`;
const reviewTarget = `/studio/knowledge/subjects/${subjectId}?updates=source%3A${recordId}`;

test("Library imports open the item, the filtered subject, or the item's failure", () => {
  const notice = (kind: string, reason?: string) => ({
    type: "studio_library_import", payload: { recordId, subjectId, kind, reason },
  });
  assert.equal(notificationTarget(notice("done")), libraryItem);
  assert.equal(notificationTarget(notice("review")), reviewTarget);
  assert.equal(notificationTarget(notice("failed")), `${libraryItem}#import-status`);
  assert.equal(notificationTarget(notice("blocked", "no_subject")), `${libraryItem}?knowledgeSetup=no_subject`);
  assert.equal(notificationTarget(notice("blocked", "no_mac")), `${libraryItem}?transcriptionSetup=no_mac#import-status`);
});

test("old review notices recover the subject from the import and fall back to the Library item", () => {
  const old = { type: "studio_library_import", payload: { recordId, kind: "review" } };
  assert.equal(legacyImportReviewRecord(old), recordId);
  assert.equal(legacyImportReviewRecord({ ...old, payload: { ...old.payload, subjectId } }), undefined);
  assert.equal(notificationTarget(old, subjectId), reviewTarget);
  assert.equal(notificationTarget(old), libraryItem);
  assert.equal(notificationTarget({ type: old.type }), "/studio/library");
});

test("CRM notifications without saved targets open their task, conversation, contact or team", () => {
  assert.equal(notificationTarget({ type: "task_deadline", taskId: "task-1", conversationId: "chat-1" }),
    "/admin/conversations?view=tasks&task=task-1&id=chat-1");
  assert.equal(notificationTarget({ type: "task_deadline" }), "/admin/conversations?view=tasks");
  assert.equal(notificationTarget({ type: "whatsapp_inbound", conversationId: "chat/1" }), "/admin/conversations?mode=chats&id=chat%2F1");
  assert.equal(notificationTarget({ type: "whatsapp_inbound" }), "/admin/conversations?mode=chats");
  assert.equal(notificationTarget({ type: "earlier_contact", contactId: "contact-1" }), "/admin/contacts/contact-1/view");
  assert.equal(notificationTarget({ type: "security_location_session" }), "/settings/team");
});

test("stored targets must stay in the app and unknown legacy notices open notification settings", () => {
  assert.equal(notificationTarget({ type: "other", deepLinkUrl: "/admin/tasks?view=today" }), "/admin/tasks?view=today");
  for (const deepLinkUrl of [null, "//external.test", "/\\external.test", "https://external.test", "/\n/external.test"]) {
    assert.equal(notificationTarget({ type: "other", deepLinkUrl }), "/settings/notifications");
  }
});

test("the bell and realtime toast share the action that records the click", () => {
  const bell = readFileSync("components/notifications/admin-notification-bell.tsx", "utf8");
  const server = readFileSync("lib/notifications/server.ts", "utf8");
  assert.match(bell, /onClick: \(\) => void openNotification\(notificationId\)/);
  assert.match(bell, /onClick=\{\(\) => void openNotification\(notification.id\)\}/);
  assert.match(bell, /await markNotificationReadAction\(notificationId, true\)[\s\S]+router.push\(result.href\)/);
  assert.match(server, /readAt: now, .*clickedAt: now/);
});

test("Mac notices open the current Computer page without changing model recovery links", () => {
  const type = "studio_knowledge_cli";
  assert.equal(notificationTarget({ type, deepLinkUrl: "/settings/computer#knowledge-cli-mac-a" }),
    "/settings/devices/computer#knowledge-cli-mac-a");
  assert.equal(notificationTarget({ type, deepLinkUrl: "/settings/ai#ai-task-research" }), "/settings/ai#ai-task-research");
  assert.equal(notificationTarget({ type, deepLinkUrl: "//evil.test/#knowledge-cli-mac-a" }), "/settings/notifications");
});
