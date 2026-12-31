import test from "node:test";
import assert from "node:assert/strict";
import type { ReviewedConversationTaskInput } from "./conversation-task-review";

const socket = process.env.PGHOST;
const fixture = process.env.NODE_ENV === "test" && socket && /^\/tmp\/conversation-tasks\.[a-zA-Z0-9]+$/.test(socket)
  && process.env.DATABASE_URL === `postgresql://task_test@localhost:57343/postgres?host=${socket}&connection_limit=6`;

test("Next steps persists one task and both worker queues", { skip: !fixture && "Run lib/tasks/test-conversation-task-review.sh" }, async t => {
  function stub(name: string, exports: object) {
    const id = require.resolve(name);
    require.cache[id] = { id, exports, loaded: true } as NodeModule;
  }
  let realm = "estio";
  let accountId = "";
  let locationId = "";
  stub("server-only", {});
  stub("@clerk/nextjs/server", { auth: async () => ({ userId: accountId }) });
  stub("@/lib/auth/request-realm", { getRequestAuthRealm: async () => realm });
  stub("next/headers", { cookies: async () => ({ get: () => ({ value: locationId }) }) });
  const db = (require("@/lib/db") as typeof import("@/lib/db")).default;
  t.after(() => db.$disconnect());
  await db.$executeRaw`CREATE TABLE access_request (realm text, subject text, state text)`;
  const actions = require("@/app/(main)/admin/tasks/actions") as typeof import("@/app/(main)/admin/tasks/actions");
  const { reviewConversationTask: review, createReviewedConversationTask: create } = actions;
  for (realm of ["estio", "substo"]) {
    locationId = "workspace-" + realm;
    accountId = "account-" + realm;
    await db.$executeRaw`INSERT INTO access_request VALUES (${realm}, ${accountId}, 'active')`;
    const userId = "operator-" + realm;
    const contactId = "participant-" + realm;
    const conversationId = "conversation-" + realm;
    const latestMessageId = "request-" + realm;
    const body = "How much for Friday?";
    const authRealm = realm as "estio" | "substo";
    await db.location.create({ data: { id: locationId, authRealm, ghlLocationId: locationId, ghlAccessToken: "fixture" } });
    await db.user.create({ data: {
      id: userId, clerkId: accountId, email: realm + "@fixture.invalid", authRealm, locations: { connect: { id: locationId } },
      locationRoles: { create: { locationId, role: "MEMBER", contactAccessScope: "LOCATION_WIDE" } },
      taskReminderPreference: { create: { defaultOffsets: [60, 0], quietHoursEnabled: false } },
    } });
    await db.settingsSecret.create({ data: {
      scopeType: "USER", scopeId: userId, domain: "user.integrations.google", secretKey: "google_access_token",
      ciphertext: "fixture", iv: "fixture", authTag: "fixture", keyId: "fixture",
    } });
    await db.contact.create({ data: { id: contactId, locationId, assignedUserId: userId, status: "active" } });
    await db.conversation.create({ data: { id: conversationId, contactId, locationId } });
    const incoming = { id: latestMessageId, conversationId, body, direction: "inbound", type: "SMS", status: "received", createdAt: new Date() };
    await db.message.create({ data: incoming });

    const target = { locationId, accountId, contactId, conversationId, latestMessageId, body };
    const fields = { title: "Check Friday", owner: "me" as const, description: "Internal only", dueAt: "2030-07-12T10:00:00.000Z" };
    async function bind() {
      const open = await review(target);
      assert.ok(open.success);
      assert.equal(open.taskId, null);
      const bound = await review({ ...target, ...fields, reviewId: open.reviewId });
      assert.ok(bound.success);
      return { ...target, ...fields, reviewId: bound.reviewId };
    }
    const initial = await review(target);
    assert.ok(initial.success);
    assert.equal((await db.$queryRaw<unknown[]>`SELECT 1 FROM "ConversationTaskReview" WHERE "taskId" IS NULL`).length, 0);
    const expired = await bind();
    await db.$executeRaw`UPDATE "ConversationTaskReview" SET "reviewedAt" = now() - INTERVAL '1 hour' WHERE "reviewId" = ${expired.reviewId}::uuid`;
    assert.equal((await create(expired)).success, false);
    const superseded = await bind();
    const update = await review({ ...target, ...fields, title: "Revised", reviewId: initial.reviewId });
    assert.ok(update.success && update.reviewId !== superseded.reviewId);
    assert.equal((await create(superseded)).success, false);
    const original = await bind();
    for (const change of [{ title: "Other" }, { reviewId: "invented" }, { locationId: "other" }, { owner: "unassigned" },
      { contactId: "other" }, { accountId: "other" }, { dueAt: "2030-07-12T10:00" }, { body: "edited" }, { owner: "colleague" }]) {
      assert.equal((await create({ ...original, ...change } as ReviewedConversationTaskInput)).success, false);
    }
    await db.contact.update({ where: { id: contactId }, data: { assignedUserId: null } });
    assert.equal((await create(original)).success, false);
    await db.contact.update({ where: { id: contactId }, data: { assignedUserId: userId } });
    const pending = await bind();
    await db.message.update({ where: { id: latestMessageId }, data: { body: "Correction" } });
    assert.equal((await create(pending)).success, false);
    await db.message.update({ where: { id: latestMessageId }, data: { body } });
    assert.equal((await create(pending)).success, false);
    const beforeReply = await bind();
    await db.message.create({ data: { ...incoming, id: "tie", direction: "outbound" } });
    assert.equal((await create(beforeReply)).success, false);
    await db.message.update({ where: { id: "tie" }, data: { createdAt: new Date(Date.now() + 1000) } });
    assert.equal((await create(beforeReply)).success, false);
    await db.message.delete({ where: { id: "tie" } });
    const beforeParticipant = await bind();
    await db.conversationParticipant.create({ data: { conversationId, identityKey: "added" } });
    assert.equal((await create(beforeParticipant)).success, false);
    const beforeRoleChange = await bind();
    await db.userLocationRole.updateMany({ where: { userId, locationId }, data: { role: "ADMIN" } });
    assert.equal((await create(beforeRoleChange)).success, false);
    await db.userLocationRole.updateMany({ where: { userId, locationId }, data: { role: "MEMBER" } });
    const ready = await bind();
    assert.equal(await db.contactTask.count({ where: { locationId } }), 0);
    // Fail the last queue insert. Neither a partial local task nor an orphan reminder can survive.
    await db.$executeRaw`ALTER TABLE "ContactTaskOutbox" ADD CONSTRAINT fixture_failure CHECK (false) NOT VALID`;
    await assert.rejects(create(ready));
    await db.$executeRaw`ALTER TABLE "ContactTaskOutbox" DROP CONSTRAINT fixture_failure`;
    assert.equal(await db.contactTask.count({ where: { locationId } }), 0);
    assert.equal(await db.taskReminderJob.count({ where: { locationId } }), 0);

    const results = await Promise.all([create(ready), create(ready), create(ready)]);
    assert.equal(results.filter(result => result.success && !result.replayed).length, 1);
    const task = await db.contactTask.findFirstOrThrow({ where: { locationId } });
    for (const result of results) {
      assert.ok(result.success);
      assert.equal(result.taskId, task.id);
    }
    assert.equal(task.assignedUserId, userId);
    assert.equal(task.createdByUserId, userId);
    assert.equal(task.dueAt?.toISOString(), fields.dueAt);
    await db.$disconnect();
    const reload = await review(target);
    assert.ok(reload.success);
    assert.equal(reload.taskId, task.id);
    assert.equal(reload.reminders, 2);
    assert.equal(reload.sync, realm === "estio" ? 2 : 1);
    assert.equal((await review({ ...ready, title: "Different after reload" })).success, false);
    const where = { taskId: task.id };
    const jobs = await db.contactTaskOutbox.findMany({ where, orderBy: { provider: "asc" } });
    assert.deepEqual(jobs.map(job => job.provider), realm === "estio" ? ["ghl", "google"] : ["google"]);
    assert.ok(jobs.every(job => job.status === "pending" && job.idempotencyKey === `${task.id}:${job.provider}:create:v1`));
    const reminders = await db.taskReminderJob.findMany({ where, orderBy: { scheduledFor: "asc" } });
    assert.ok(reminders.every(job => job.status === "pending" && job.userId === userId));
    assert.deepEqual(reminders.map(job => job.scheduledFor.toISOString()), ["2030-07-12T09:00:00.000Z", fields.dueAt]);
    await db.contactTaskOutbox.updateMany({ where, data: { status: "completed" } });
    await db.taskReminderJob.updateMany({ where, data: { status: "completed" } });
    const replay = await create(ready);
    assert.ok(replay.success && replay.replayed && replay.taskId === task.id);
    assert.equal(await db.contactTask.count({ where: { locationId } }), 1);
    assert.equal(await db.contactTaskSync.count({ where }), reload.sync);
    assert.equal(await db.contactTaskOutbox.count({ where: { ...where, status: "completed" } }), reload.sync);
    assert.equal(await db.taskReminderJob.count({ where: { ...where, status: "completed" } }), 2);
    const list = await actions.listLocationTasks("open");
    assert.deepEqual(list.tasks.map(row => [row.id, row.title, row.conversation?.id]), [[task.id, fields.title, conversationId]]);
    const thread = await actions.listContactTasks(contactId, "open");
    assert.deepEqual(thread.tasks.map(row => row.id), [task.id]);
    assert.equal((await db.message.findUniqueOrThrow({ where: { id: latestMessageId } })).status, "received");
    await db.contactTask.update({ where: { id: task.id }, data: { deletedAt: new Date() } });
    assert.equal((await create(ready)).success, false);
    assert.equal(await db.contactTask.count({ where: { locationId } }), 1);

    // A later message can have a separate task. No owner or integrations means no queued effects.
    await db.location.update({ where: { id: locationId }, data: { ghlAccessToken: null } });
    await db.settingsSecret.deleteMany({ where: { scopeId: userId } });
    const next = { ...target, latestMessageId: "next-" + realm };
    await db.message.create({ data: { ...incoming, id: next.latestMessageId, createdAt: new Date(incoming.createdAt.getTime() + 2000) } });
    const open = await review(next);
    assert.ok(open.success);
    const unassigned = { ...next, title: "Review", owner: "unassigned" as const, dueAt: fields.dueAt };
    const approval = await review({ ...unassigned, reviewId: open.reviewId });
    assert.ok(approval.success);
    const newTask = await create({ ...unassigned, reviewId: approval.reviewId });
    assert.ok(newTask.success && newTask.taskId !== task.id);
    assert.equal(newTask.reminders, 0);
    assert.equal(newTask.sync, 0);
    assert.equal((await db.contactTask.findUniqueOrThrow({ where: { id: newTask.taskId } })).assignedUserId, null);
  }
});
