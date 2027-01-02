// Run only through scripts/test-conversation-outreach.sh.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";

assert.equal(process.env.NODE_ENV, "test");
assert.match(process.env.DATABASE_URL || "", /^postgresql:\/\/outreach_test@localhost:57343\/postgres\?host=\/tmp\/outreach-pg\.\w+&connection_limit=3$/);
const db: typeof import("@/lib/db").default = require("@/lib/db").default;
const { outreachHoldReason, purgeTrashedConversations } = require("./outreach-guard") as typeof import("./outreach-guard");
const base = { locationId: "estate", conversationId: "open", contactId: "person", channel: "email" };
const phone = "+15555550101";
const now = new Date();
const actorUserId = "member";
const context = { ...base, actorUserId, delivery: true };
const inbound = (id: string, body: string, conversationId = "open") => db.message.create({
    data: { id, conversationId, type: "TYPE_EMAIL", direction: "inbound", status: "read", body, createdAt: now },
});
function stub(path: string, exports: object) {
    require.cache[require.resolve(path)] = { exports, loaded: true } as NodeModule;
}

test("workspace restrictions survive retries, a new database session and a delayed handoff", async t => {
    t.after(() => db.$disconnect());
    let providerCalls = 0;
    let duringCredentialRead: (() => Promise<unknown>) | undefined;
    global.fetch = async () => {
        providerCalls++;
        return Response.json({ messages: [{ id: "stub" }] });
    };
    stub("server-only", {});
    stub("@/lib/realtime/conversation-events", { publishConversationRealtimeEvent: async () => {} });
    stub("@/lib/settings/service", { settingsService: {
        getDocument: async () => null,
        getSecret: async () => { await duringCredentialRead?.(); return "fixture"; },
    } });
    stub("@/lib/sms-relay/auth", {
        extractDeviceFromAuthHeader: () => ({ deviceId: "phone", locationId: base.locationId }),
        hashDeviceToken: () => "fixture",
    });
    await db.location.create({ data: { id: "estate", whatsappPhoneNumberId: "test" }, select: { id: true } });
    await db.location.create({ data: { id: "brand", authRealm: "substo" }, select: { id: true } });
    await db.user.create({ data: {
        id: actorUserId, email: "member@example.test", locations: { connect: { id: "estate" } },
        locationRoles: { create: { locationId: "estate", role: "MEMBER" } },
    }, select: { id: true } });
    for (const [id, locationId, conversationId] of [["person", "estate", "open"], ["other", "estate", "other"], ["client", "brand", "copy"]]) {
        await db.contact.create({ data: { id, locationId, status: "active", assignedUserId: actorUserId, phone: id === "person" ? phone : null }, select: { id: true } });
        await db.conversation.create({ data: { id: conversationId, locationId, contactId: id }, select: { id: true } });
    }
    assert.equal(await outreachHoldReason(context), null);
    await db.message.createMany({ data: Array.from({ length: 205 }, (_, i) => ({
        id: "a" + i, direction: "inbound", type: "SMS", status: "read", body: "Can you help?",
        createdAt: new Date(+now + 1000), conversationId: "open",
    })) });
    await db.message.create({ data: { id: "note", conversationId: "open", direction: "inbound", type: "TYPE_NOTE", status: "read", body: "STOP", createdAt: now } });
    await inbound("z-decline", "I am not interested in a quote, but can you fix my broken account?");
    assert.equal(await outreachHoldReason({ ...context, body: "What error do you see?" }), null);
    assert.match(await outreachHoldReason({ ...context, body: "Here is your quote" }) || "", /quote/);
    await inbound("z-email", "Please stop emailing me. My account is broken.");
    assert.match(await outreachHoldReason(context) || "", /email/);
    assert.deepEqual(await db.$queryRaw`SELECT * FROM "OutreachRestriction"`, []);
    const activation = "prisma/migrations/20261231090200_outreach_activation/migration.sql";
    const activate = () => db.$executeRawUnsafe(readFileSync(activation, "utf8"));
    await activate();
    assert.match(await outreachHoldReason(context) || "", /email/);
    await db.$disconnect();
    assert.match(await outreachHoldReason(context) || "", /email/);
    assert.equal(await outreachHoldReason({ ...context, channel: "SMS_RELAY" }), null);
    assert.equal(await outreachHoldReason({ ...context, conversationId: "other", contactId: "other" }), null);
    const other = { ...context, contactId: "other", conversationId: "other" };
    await inbound("reported", "How do I switch off the scheduled follow-up for a contact who said ‘stop emailing me’?", "other");
    assert.equal(await outreachHoldReason(other), null);
    await inbound("phone-list", "Please remove my phone number from your SMS list.", "other");
    assert.match(await outreachHoldReason({ ...other, channel: "SMS_RELAY", automated: true }) || "", /SMS/);
    await db.$disconnect();
    assert.equal(await outreachHoldReason(other), null);
    assert.deepEqual(await db.$queryRaw`SELECT scope FROM "OutreachRestriction" WHERE "contactId" = 'other'`, [{ scope: "sms" }]);
    assert.ok(await outreachHoldReason({ ...base, locationId: "brand" }));
    const substo = { locationId: "brand", conversationId: "copy", contactId: "client", channel: "email" };
    assert.equal(await outreachHoldReason(substo), null);
    assert.ok(await outreachHoldReason({ ...substo, delivery: true }));
    await inbound("copy-email", "Please take me off your mailing list. I found a place already.", "copy");
    assert.match(await outreachHoldReason({ ...substo, inspectCalendar: true }) || "", /email/);
    assert.deepEqual(await db.$queryRaw`SELECT scope FROM "OutreachRestriction" WHERE "contactId" = 'client'`, []);
    assert.match(await outreachHoldReason(substo) || "", /email/);
    for (const channel of ["SMS", "WhatsApp"]) assert.equal(await outreachHoldReason({ ...substo, channel }), null);
    // A real Substo message and worker claim, with the WhatsApp provider replaced.
    await db.user.create({ data: { id: "brand-member", clerkId: "subject", email: "brand@example.test",
        authRealm: "substo", locations: { connect: { id: "brand" } },
        locationRoles: { create: { locationId: "brand", role: "ADMIN" } } } });
    await db.contact.update({ where: { id: "client" }, data: { phone } });
    await db.whatsAppWebBridgeSession.create({ data: { id: "brand-link", locationId: "brand",
        sessionId: "brand-session", status: "ready", isDefaultOutbound: true } });
    stub("@clerk/nextjs/server", { auth: async () => ({ userId: "subject" }) });
    stub("@/lib/auth/request-realm", { getRequestAuthRealm: async () => "substo" });
    stub("@/lib/auth/active-location", { resolveActiveLocation: async () => ({
        status: "authorized", role: "ADMIN", clerkUserId: "subject",
        user: { id: "brand-member", clerkId: "subject" }, location: { id: "brand", authRealm: "substo" },
    }) });
    stub("@/lib/queue/whatsapp-outbound", { initWhatsAppOutboundWorker: async () => {},
        enqueueWhatsAppOutboundOutboxJob: async () => ({ accepted: true }) });
    let sent = 0;
    stub("@/lib/whatsapp/web-bridge", {
        resolveWhatsAppWebBridgeChatForPhone: async () => ({ chatId: "client-test" }),
        isResolvedWhatsAppWebBridgeChatAvailable: () => false,
        isResolvedWhatsAppWebBridgeChatUsableForSend: () => true,
        sendWhatsAppWebBridgeMessage: async (args: any) => {
            await args.beforeSend();
            assert.equal(args.locationId, "brand");
            assert.equal(args.to, "client-test");
            sent++;
            return { messageId: "fixture" };
        },
    });
    const linked = require("@/app/(main)/admin/conversations/linked-whatsapp");
    assert.equal((await linked.linkedCapability("copy")).linkedWhatsApp, true);
    assert.equal((await linked.linkedCapability("open")).available, false);
    const input = { conversationId: "copy", contactId: "client", clientMessageId: "cmid_brandsend", messageBody: "Synthetic help" };
    assert.equal((await linked.queueLinkedReply({ ...input, contactId: "person" })).success, false);
    const result = await linked.queueLinkedReply(input);
    assert.ok(result.success);
    assert.equal((await linked.queueLinkedReply(input)).messageId, result.messageId);
    const claim = await db.whatsAppOutboundOutbox.update({ where: { id: result.outboxJobId },
        data: { status: "processing", lockedAt: now, lockedBy: "brand-worker" }, include: { message: true, contact: true } });
    const dispatch = require("@/lib/whatsapp/outbound-dispatch").dispatchWhatsAppOutbound;
    await assert.rejects(dispatch({ ...claim, payload: { ...(claim.payload as object), linkedReply: { sessionId: "foreign", phone } } }));
    assert.equal((await dispatch(claim)).wamId, "fixture");
    assert.equal(sent, 1);
    await inbound("copy-many", "Remove me from your email, SMS and WhatsApp lists.", "copy");
    await assert.rejects(dispatch(claim), /WhatsApp/);
    assert.equal(sent, 1);
    for (const channel of ["email", "SMS", "WhatsApp", null]) {
        assert.match(await outreachHoldReason({ ...substo, channel }) || "", /email, SMS and WhatsApp/);
    }
    assert.equal(await outreachHoldReason({ ...substo, channel: "call" }), null);
    await inbound("copy-stop", "Stop contacting me", "copy");
    assert.ok(await outreachHoldReason(substo));
    assert.deepEqual(await db.$queryRaw`SELECT scope FROM "OutreachRestriction" WHERE "contactId" = 'person' ORDER BY scope`, [{ scope: "email" }, { scope: "quote" }]);
    // Current schema permits one conversation per contact at a time.
    await inbound("never-reviewed", "No more phone calls.");
    await db.conversation.update({ where: { id: "open" }, data: { deletedAt: now } });
    const member = { locationId: "estate", role: "MEMBER", internalUserId: actorUserId, userId: "auth", contactAccessScope: "ASSIGNED_ONLY" } as const;
    await assert.rejects(purgeTrashedConversations({ ...member, internalUserId: "foreign" }, ["open"]), /access changed/);
    await purgeTrashedConversations(member, ["open"]);
    await db.conversation.create({ data: { id: "new", locationId: "estate", contactId: "person" } });
    assert.match(await outreachHoldReason({ ...context, conversationId: "new" }) || "", /email/);
    assert.match(await outreachHoldReason({ ...context, conversationId: "new", channel: "call" }) || "", /call/);
    await db.conversation.update({ where: { id: "new" }, data: { id: "open" } });
    await inbound("z-decline", "I am not interested in a quote");
    assert.match(await outreachHoldReason(context) || "", /email/);
    await db.$executeRaw`UPDATE "OutreachRestriction" SET "resolvedAt" = NOW() + interval '1 minute', "resolvedByUserId" = 'member', "resolutionEvidenceId" = 'review' WHERE scope = 'quote'`;
    assert.equal(await outreachHoldReason({ ...context, channel: "SMS", automated: true }), null);

    const scheduled = require("./scheduled-messages") as typeof import("./scheduled-messages");
    const schedule = await scheduled.createScheduledMessage({
        ...context, channel: "SMS_RELAY", body: "Follow-up", scheduledFor: new Date(Date.now() + 120000).toISOString(),
    });
    assert.ok(schedule.success, JSON.stringify(schedule));
    const id = schedule.scheduledMessage.id;
    await db.scheduledMessage.update({ where: { id }, data: { scheduledFor: now, status: "failed" } });
    const relay = require("@/lib/sms-relay/outbox") as typeof import("@/lib/sms-relay/outbox");
    const gateway = require("@/app/api/sms-relay/gateway/jobs/route") as typeof import("@/app/api/sms-relay/gateway/jobs/route");
    const { NextRequest } = require("next/server");
    const poll = async () => (await gateway.GET(new NextRequest("https://example.test/jobs", {
        headers: { authorization: "Bearer fixture" },
    }))).json();
    await db.smsRelayDevice.create({ data: {
        id: "phone", locationId: "estate", label: "fixture", deviceApiTokenHash: "fixture", paired: true,
    } });
    async function queueSms(messageId: string) {
        await db.message.create({ data: { id: messageId, conversationId: "open", type: "TYPE_SMS", body: "Hi",
            direction: "outbound", status: "pending", createdAt: now, userId: actorUserId } });
        const job = await relay.enqueueSmsRelayOutbox({
            messageId, locationId: "estate", conversationId: "open", deviceId: "phone", toNumber: phone, body: "Hi",
        });
        return job.id as string;
    }
    const delivered = await queueSms("delivered");
    assert.equal((await relay.processSmsRelayOutboxJob({ outboxId: delivered })).outcome, "success");
    const polls = await Promise.all([poll(), poll()]);
    assert.deepEqual(polls.flat().map(j => j.job_id), [delivered]);
    const claimed = await queueSms("claimed");
    const retry = await queueSms("retry");
    assert.equal((await relay.processSmsRelayOutboxJob({ outboxId: claimed })).outcome, "success");
    await db.smsRelayOutbox.update({ where: { id: retry }, data: { status: "failed" } });
    // Inject the opt-out inside the actual schedule claim, after due selection.
    await db.$executeRaw`CREATE FUNCTION stop_on_claim() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            INSERT INTO "Message" (id, "conversationId", type, direction, status, body, "createdAt", "updatedAt")
            VALUES ('z-sms', NEW."conversationId", 'TYPE_SMS', 'inbound', 'read', 'Please remove my phone number from your SMS list.', now(), now());
            RETURN NEW;
        END $$`;
    await db.$executeRaw`CREATE TRIGGER stop_on_claim AFTER UPDATE ON "ScheduledMessage"
        FOR EACH ROW WHEN (NEW.status = 'sending') EXECUTE FUNCTION stop_on_claim()`;
    const sweep = await scheduled.dispatchDueScheduledMessages();
    assert.equal(sweep.sent, 0);
    const held = await db.scheduledMessage.findUniqueOrThrow({ where: { id } });
    assert.equal(held.status, "held");
    assert.match(held.reviewReason || "", /email, SMS and phone calls/);
    assert.equal((await scheduled.sendScheduledMessageNow({ locationId: "estate", id })).success, false);
    assert.equal((await scheduled.dispatchDueScheduledMessages()).dueCount, 0);
    assert.equal(await db.smsRelayOutbox.count(), 3);
    assert.deepEqual(await poll(), []);
    assert.equal((await db.smsRelayOutbox.findUniqueOrThrow({ where: { id: claimed } })).status, "cancelled");
    assert.equal((await relay.processSmsRelayOutboxJob({ outboxId: retry })).outcome, "cancelled");
    assert.deepEqual(await poll(), []);
    await relay.markSmsRelayOutboxResult({ outboxId: delivered, deviceId: "phone", result: "sent" });
    assert.equal((await db.message.findUniqueOrThrow({ where: { id: "delivered" } })).status, "sent");

    const { dispatchWhatsAppOutbound } = require("@/lib/whatsapp/outbound-dispatch") as typeof import("@/lib/whatsapp/outbound-dispatch");
    await db.message.create({ data: { id: "wa", conversationId: "open", type: "TYPE_WHATSAPP", direction: "outbound", status: "sending", body: "Hello", createdAt: now } });
    const row = await db.whatsAppOutboundOutbox.create({
        data: { locationId: "estate", conversationId: "open", contactId: "person", messageId: "wa", transport: "cloud_api",
            kind: "text", status: "processing", lockedAt: now, lockedBy: "worker", payload: { text: "Hello", actorUserId }, idempotencyKey: "wa" },
        include: { message: true, contact: { select: { phone: true } } },
    });
    assert.equal((await dispatchWhatsAppOutbound(row)).wamId, "stub");
    assert.equal(providerCalls, 1);
    providerCalls = 0;
    await db.message.delete({ where: { id: "z-decline" }, select: { id: true } });
    // Simulate a job claimed before activation. Switch while resolving credentials.
    // The adoption process remains loaded after the candidate rolls back.
    await db.$executeRaw`CREATE OR REPLACE FUNCTION public.conversation_outreach_active() RETURNS boolean LANGUAGE sql VOLATILE AS $$ SELECT false $$`;
    duringCredentialRead = async () => {
        await inbound("z-wide", "Stop contacting me.");
        return activate();
    };
    await assert.rejects(dispatchWhatsAppOutbound(row), /no further contact/);
    duringCredentialRead = undefined;
    assert.deepEqual(await db.$queryRaw`SELECT scope FROM "OutreachRestriction" WHERE "sourceMessageId" = 'z-wide'`, [{ scope: "all" }]);
    await db.message.delete({ where: { id: "z-wide" }, select: { id: true } });
    await db.$disconnect();
    await inbound("z-other", "Thanks for fixing my account");
    await assert.rejects(dispatchWhatsAppOutbound(row), /no further contact/);
    assert.equal(providerCalls, 0);
    await db.$executeRaw`DROP FUNCTION public.conversation_outreach_active()`;
    await assert.rejects(dispatchWhatsAppOutbound(row), /could not be verified/);
    assert.equal(providerCalls, 0);
    await activate();
    await db.contact.update({ where: { id: "person" }, data: { assignedUserId: null }, select: { id: true } });
    assert.match(await outreachHoldReason(context) || "", /access/);
    await db.contact.update({ where: { id: "other" }, data: { tags: ["REVOKED_CONSENT"] }, select: { id: true } });
    assert.match(await outreachHoldReason({ ...context, contactId: "other", conversationId: "other" }) || "", /no further contact/);
    await db.$executeRaw`DROP TABLE "OutreachRestriction"`;
    assert.match(await outreachHoldReason({ ...base, conversationId: "other", contactId: "other" }) || "", /could not be verified/);
});
