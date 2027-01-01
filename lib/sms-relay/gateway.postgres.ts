// Run through scripts/test-sms-relay-gateway.sh only.
import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { generateDeviceToken, hashDeviceToken } from "./auth";

assert.equal(process.env.NODE_ENV, "test");
assert.match(process.env.DATABASE_URL || "", /^postgresql:\/\/sms_test@localhost:57344\/postgres\?host=\/tmp\/sms-gateway\.\w+&connection_limit=4$/);
const db: typeof import("@/lib/db").default = require("@/lib/db").default;
const locationId = "estate", conversationId = "thread", line = "+15555550101", peer = "+15555550102";
const carrier = "sms_relay_iphone";
const events: { messageId: string; status: string }[] = [];
require.cache[require.resolve("@/lib/realtime/conversation-events")] = {
    loaded: true, exports: { publishConversationRealtimeEvent: async ({ payload }: { payload: typeof events[number] }) => events.push(payload) },
} as NodeModule;
const relay = require("./outbox") as typeof import("./outbox");
const jobs = require("@/app/api/sms-relay/gateway/jobs/route") as typeof import("@/app/api/sms-relay/gateway/jobs/route");
const confirmation = require("@/app/api/sms-relay/gateway/confirm/route") as typeof import("@/app/api/sms-relay/gateway/confirm/route");
const results = require("@/app/api/sms-relay/gateway/job-result/route") as typeof import("@/app/api/sms-relay/gateway/job-result/route");

test("only one carrier submission and one committed message status per attempt", async t => {
    t.after(() => db.$disconnect());
    Object.assign(process.env, {
        SMS_RELAY_JWT_SECRET: "fixture", SIMRELAY_IOS_LOCATION_ID: locationId,
        SIMRELAY_IOS_LINE: line, SIMRELAY_IOS_PEER: peer,
    });
    await db.location.create({ data: { id: locationId, smsRelayEnabled: true }, select: { id: true } });
    await db.location.create({ data: { id: "other" }, select: { id: true } });
    await db.user.create({ data: {
        id: "user", email: "fixture@example.test", locations: { connect: { id: locationId } },
        locationRoles: { create: { locationId, role: "ADMIN" } },
    }, select: { id: true } });
    await db.contact.create({ data: { id: "contact", locationId, status: "active", phone: peer }, select: { id: true } });
    await db.conversation.create({ data: { id: conversationId, locationId, contactId: "contact" } });
    const tokens = new Map<string, string>();
    for (const [id, capabilities] of [["phone", ["ios_carrier_sms", "peer:" + peer]], ["android", ["sms_relay"]], ["manual", ["interactive_sms"]]] as const) {
        const token = generateDeviceToken(id, locationId);
        tokens.set(id, token);
        await db.smsRelayDevice.create({ data: {
            id, locationId, label: id, paired: true, deviceApiTokenHash: hashDeviceToken(token), phoneNumber: line,
            platform: id === "android" ? "android" : "ios", capabilities: [...capabilities],
        } });
    }
    const request = (device = "phone", mode = true, body?: object) => new NextRequest("https://example.test/gateway", {
        headers: { authorization: "Bearer " + tokens.get(device), ...(mode ? { "x-relay-mode": "carrier" } : {}) },
        ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
    });
    const poll = async (device = "phone", mode = true) => {
        const response = await jobs.GET(request(device, mode));
        assert.equal(response.status, 200);
        return response.json();
    };
    const confirm = (attempt: object) => confirmation.POST(request("phone", false, attempt));
    const ack = (attempt: object, result: string, device = "phone") =>
        results.POST(request(device, false, { ...attempt, result }));
    const queue = async (id: string, source: string | null = carrier, deviceId = "phone", toNumber = peer, createdAt = new Date()) => {
        await db.message.create({ data: {
            id, userId: "user", clientMessageId: id, source, body: "Hi", conversationId,
            createdAt, direction: "outbound", status: "pending", type: "TYPE_SMS",
        } });
        const input = { locationId, conversationId, deviceId, toNumber, body: "Hi", messageId: id };
        const job = await relay.enqueueSmsRelayOutbox(input);
        await relay.processSmsRelayOutboxJob({ outboxId: job.id });
        return { input, job_id: job.id };
    };
    const read = (job_id: string) => db.smsRelayOutbox.findUniqueOrThrow({ where: { id: job_id }, include: { message: true } });
    const setEnabled = (smsRelayEnabled: boolean) => db.location.update({ where: { id: locationId }, data: { smsRelayEnabled }, select: { id: true } });
    await queue("old", carrier, "phone", peer, new Date(Date.now() - 301000));
    await queue("legacy", "sms_relay");
    await queue("scheduled_1");
    await queue("smsfallback_1");
    await queue("wrong-peer", carrier, "phone", "+1 5555550102");
    await queue("foreign-mode", carrier, "manual");
    assert.deepEqual(await poll(), []);
    assert.deepEqual(await poll("manual", false), []);
    const first = await queue("first");
    assert.deepEqual(await poll("phone", false), []);
    await setEnabled(false);
    assert.equal((await jobs.GET(request())).status, 403);
    await setEnabled(true);
    process.env.SIMRELAY_IOS_PEER = "+15555550103";
    assert.equal((await jobs.GET(request())).status, 403);
    process.env.SIMRELAY_IOS_PEER = peer;
    const polled = (await Promise.all([poll(), poll()])).flat();
    assert.equal(polled.length, 1);
    const [job] = polled;
    assert.equal(job.job_id, first.job_id);
    assert.equal(job.to, peer);
    assert.equal(job.expires_at_ms, +(await read(job.job_id)).message.createdAt + 300000);
    assert.equal(job.attempt_id, (await read(job.job_id)).lockedBy);
    assert.equal((await ack(job, "sent")).ok, false);
    assert.equal((await confirm({ ...job, attempt_id: "stale" })).ok, false);
    await setEnabled(false);
    assert.equal((await confirm(job)).ok, false);
    await setEnabled(true);
    await db.contact.update({ where: { id: "contact" }, data: { tags: ["stop"] } });
    assert.equal((await confirm(job)).ok, false);
    await db.contact.update({ where: { id: "contact" }, data: { tags: [] } });
    process.env.SIMRELAY_IOS_LINE = "+15555550103";
    assert.equal((await confirm(job)).ok, false);
    process.env.SIMRELAY_IOS_LINE = line;
    const initial = await relay.gatewayDevice(request().headers.get("authorization"));
    assert.ok(initial);
    await db.smsRelayDevice.update({ where: { id: "phone" }, data: { paired: false } });
    assert.equal(await relay.confirmCarrierSubmission(initial, job.job_id, job.attempt_id), false);
    await db.smsRelayDevice.update({ where: { id: "phone" }, data: { paired: true } });
    const confirmations = await Promise.all([confirm(job), confirm(job)]);
    assert.deepEqual(confirmations.map(r => r.status).sort(), [200, 409]);
    await db.$disconnect();
    assert.equal((await confirm(job)).ok, false);
    assert.equal((await ack({ job_id: job.job_id }, "sent")).ok, false);
    assert.equal((await ack({ ...job, attempt_id: "stale" }, "sent")).ok, false);
    const device = await relay.gatewayDevice(request().headers.get("authorization"));
    assert.ok(device);
    await db.smsRelayDevice.update({ where: { id: "phone" }, data: { deviceApiTokenHash: "revoked" } });
    assert.equal(await relay.markSmsRelayOutboxResult({
        deviceId: "phone", device, outboxId: job.job_id, attemptId: job.attempt_id, result: "sent",
    }), null);
    assert.equal((await ack(job, "sent")).status, 401);
    await db.smsRelayDevice.update({ where: { id: "phone" }, data: { deviceApiTokenHash: hashDeviceToken(tokens.get("phone")!) } });
    await db.smsRelayOutbox.update({ where: { id: job.job_id }, data: { locationId: "other" } });
    assert.equal((await ack(job, "sent")).ok, false);
    await db.smsRelayOutbox.update({ where: { id: job.job_id }, data: { locationId, lockedAt: new Date(0) } });
    await relay.recoverStaleSmsRelayOutboxLocks();
    assert.equal((await read(job.job_id)).lockedBy, job.attempt_id);
    assert.equal((await read(job.job_id)).message.status, "delivery_unconfirmed");
    assert.equal(events.shift()?.status, "delivery_unconfirmed");
    assert.equal((await relay.enqueueSmsRelayOutbox(first.input)).status, "delivery_unconfirmed");
    assert.deepEqual(await poll(), []);
    // A linked message write failure must roll back the outbox and emit nothing.
    await db.message.update({ where: { id: "first" }, data: { status: "read" } });
    assert.equal((await ack(job, "sent")).ok, false);
    assert.equal((await read(job.job_id)).status, "delivery_unconfirmed");
    assert.equal((await read(job.job_id)).message.status, "read");
    assert.equal(events.length, 0);
    await db.message.update({ where: { id: "first" }, data: { status: "delivery_unconfirmed" } });
    const acks = await Promise.all(["sent", "failed", "cancelled"].map(result => ack(job, result)));
    const winner = await read(job.job_id);
    for (const response of acks) assert.equal((await response.json()).outboxStatus, winner.status);
    assert.equal(events.length, 1);
    assert.equal(events[0].status, winner.message.status);
    assert.equal(winner.attemptCount, 1);

    await queue("two");
    await queue("three");
    for (const [result, expected] of [["unknown", "delivery_unconfirmed"], ["failed", "dead"]]) {
        const batch = await poll();
        assert.equal(batch.length, 1);
        const [attempt] = batch;
        assert.ok((await confirm(attempt)).ok);
        assert.equal((await (await ack(attempt, result)).json()).outboxStatus, expected);
        assert.equal((await (await ack(attempt, "sent")).json()).outboxStatus, expected);
        const saved = await read(attempt.job_id);
        assert.equal(saved.status, expected);
        assert.equal(saved.message.status, result === "failed" ? "failed" : expected);
        assert.equal(events.filter(e => e.messageId === saved.messageId).length, 1);
        assert.equal((await relay.processSmsRelayOutboxJob({ outboxId: attempt.job_id })).outcome, "skipped");
    }
    await queue("expired");
    const [expired] = await poll();
    await db.message.update({ where: { id: "expired" }, data: { createdAt: new Date(0) } });
    assert.equal((await confirm(expired)).ok, false);
    await queue("lost-ack", "sms_relay", "android");
    const [android] = await poll("android", false);
    assert.ok((await ack(android, "failed", "android")).ok);
    const failed = await read(android.job_id);
    assert.equal(failed.status, "dead");
    assert.equal(failed.message.status, "failed");
    assert.equal((await relay.enqueueSmsRelayOutbox({
        locationId, conversationId, deviceId: "android", toNumber: peer, body: "Hi", messageId: "lost-ack",
    })).status, "dead");
    assert.deepEqual(await relay.listDueSmsRelayOutboxIds(), []);
    for (const id of ["android", "manual"]) {
        await queue(id, id === "android" ? null : "sms_relay", id);
        assert.deepEqual(await poll(id), []);
        const [legacy] = await poll(id, false);
        assert.equal(legacy.attempt_id, undefined);
        assert.equal((await confirmation.POST(request(id, false, { job_id: legacy.job_id }))).ok, id === "manual");
        assert.equal((await ack(legacy, "unknown", id)).ok, false);
        assert.ok((await ack(legacy, "sent", id)).ok);
        assert.equal((await (await ack(legacy, "failed", id)).json()).outboxStatus, "sent");
        assert.equal((await read(legacy.job_id)).message.status, "sent");
        assert.equal(events.filter(e => e.messageId === id).length, 1);
    }

    // Reuse actual CRM storage and gateway routes. Only replace queue transport
    // and realtime fanout. There must be a single dedicated iPhone for this test.
    await db.smsRelayDevice.updateMany({ where: { id: { not: "phone" } }, data: { paired: false } });
    require.cache[require.resolve("@/lib/queue/sms-relay-outbox")] = {
        loaded: true, exports: { enqueueSmsRelayOutboxQueueJob: async (args: {outboxId: string}) =>
            ({ accepted: (await relay.processSmsRelayOutboxJob(args)).outcome === "success" }) },
    } as NodeModule;
    const { sendSmsRelayMessage } = require("./send") as typeof import("./send");
    const { POST: inbound } = require("@/app/api/sms-relay/gateway/inbound/route") as typeof import("@/app/api/sms-relay/gateway/inbound/route");
    const send = { actorUserId: "user", locationId, conversationId, contactId: "contact",
        clientMessageId: "pilot-crm", messageBody: "Synthetic dispatch", carrierDeviceId: "phone" };
    await db.smsRelayDevice.update({ where: { id: "phone" }, data: { lastSeenAt: new Date(0) } });
    assert.equal((await sendSmsRelayMessage(send)).success, false);
    await poll();
    assert.equal((await sendSmsRelayMessage({ ...send, carrierDeviceId: undefined })).success, false);
    assert.equal((await sendSmsRelayMessage({ ...send, carrierDeviceId: "android" })).success, false);
    assert.equal((await sendSmsRelayMessage({ ...send, clientMessageId: "scheduled_sms" })).success, false);
    const queued = await sendSmsRelayMessage(send);
    assert.ok(queued.success && queued.queueAccepted);
    const [remote] = await poll();
    assert.equal(remote.job_id, queued.outboxId);
    assert.equal(remote.body, send.messageBody);
    assert.equal((await confirm(remote)).status, 200);
    const received = Date.now();
    const reply = { event_id: "8a470516-76eb-41c5-8741-25a83858cd30", body: "STOP", from: peer, to: line, received_at_ms: received };
    await db.$disconnect();
    assert.equal((await ack(remote, "sent")).status, 200);
    assert.equal((await ack(remote, "sent")).status, 200);
    assert.equal((await (await ack(remote, "failed")).json()).outboxStatus, "sent");
    assert.deepEqual(await poll(), []);
    assert.equal((await (await inbound(request("phone", false, reply))).json()).status, "created");
    assert.equal((await (await inbound(request("phone", false, reply))).json()).status, "duplicate");
    await db.$disconnect();
    const fresh = await db.conversation.findUniqueOrThrow({ where: { id: conversationId } });
    assert.equal(fresh.unreadCount, 1);
    assert.equal(await db.message.count({ where: { conversationId, direction: "inbound", body: "STOP" } }), 1);
    assert.equal((await sendSmsRelayMessage({ ...send, clientMessageId: "after-stop" })).success, false);
});
