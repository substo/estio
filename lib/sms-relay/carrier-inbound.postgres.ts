// Run from the checkout root with node_modules/.bin/tsx --test lib/sms-relay/carrier-inbound.postgres.ts.
// Requires local PostgreSQL tools. Use a fresh private socket, never an existing database.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { NextRequest } from "next/server";
import { generateDeviceToken, hashDeviceToken } from "./auth";
import { mapConversationRowToUi } from "@/lib/conversations/conversation-row-mapper";

function isolatedDatabase(t: TestContext) {
    assert.equal(globalThis.prisma, undefined);
    assert.ok(!process.cwd().includes("'"), "pg_ctl requires an unquoted checkout path");
    const dir = mkdtempSync(process.cwd() + "/.sms-pg-");
    const pg = (cmd: string, ...args: string[]) => execFileSync(cmd, args, { env: { NODE_ENV: "test", PATH: process.env.PATH, LC_ALL: "C" } });
    let started = false;
    t.after(() => {
        if (started) pg("pg_ctl", "-D", dir + "/data", "-m", "immediate", "-w", "stop");
        rmSync(dir, { recursive: true, force: true });
    });
    pg("initdb", "-D", dir + "/data", "--username=reply_test", "--encoding=UTF8", "--no-locale", "--no-sync", "--auth=trust");
    pg("pg_ctl", "-D", dir + "/data", "-l", dir + "/pg.log", "-o",
        `-h '' -p 57249 -k '${dir}' -c shared_buffers=12MB -c timezone=UTC`, "-w", "start");
    started = true;
    const url = `postgresql://reply_test@localhost:57249/postgres?host=${encodeURIComponent(dir)}&connection_limit=4`;
    const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, NODE_ENV: "test", DATABASE_URL: url, DIRECT_URL: url };
    const schema = execFileSync("node_modules/.bin/prisma",
        ["migrate", "diff", "--from-empty", "--to-schema-datamodel", "prisma/schema.prisma", "--script"], { env });
    execFileSync("psql", ["-X", "-h", dir, "-p", "57249", "-U", "reply_test", "-d", "postgres", "-v", "ON_ERROR_STOP=1"],
        { env, input: schema });
    Object.assign(process.env, env);
}

test("iPhone inbound pilot through the authenticated gateway", async t => {
    isolatedDatabase(t);
    const locationId = "test-estio";
    const line = "+12025550122", peer = "+12025550123";
    Object.assign(process.env, {
        SIMRELAY_IOS_LOCATION_ID: locationId, SIMRELAY_IOS_LINE: line, SIMRELAY_IOS_PEER: peer,
        SMS_RELAY_JWT_SECRET: randomUUID(),
    });
    const events: unknown[] = [];
    function stub(name: string, exports: object) {
        require.cache[require.resolve(name)] = { exports, loaded: true } as NodeModule;
    }
    stub("server-only", {});
    stub("@/lib/realtime/conversation-events", { publishConversationRealtimeEvent: async (e: unknown) => events.push(e) });
    let feedback = 0;
    stub("@/lib/property-match-campaigns/feedback-service", { queueInboundPropertyFeedback: () => feedback++ });
    stub("@/lib/sms-relay/send", { processSmsRelayManualOutbound: () => assert.fail("unexpected send") });
    const db: typeof import("@/lib/db").default = require("@/lib/db").default;
    t.after(() => db.$disconnect());
    const inbound: typeof import("@/app/api/sms-relay/gateway/inbound/route").POST = require("@/app/api/sms-relay/gateway/inbound/route").POST;
    const manual: typeof inbound = require("@/app/api/sms-relay/gateway/manual-outbound/route").POST;
    const now = Date.now();
    const sentAt = new Date(now - 60_000);
    const reply = { event_id: randomUUID(), from: peer, to: line, received_at_ms: now - 1000, body: "Ready for the test" };
    const post = (overrides = {}, device = "carrier", route = inbound) => route(new NextRequest("https://test.invalid/", {
        method: "POST", headers: { authorization: "Bearer " + tokens[device] }, body: JSON.stringify({ ...reply, ...overrides }),
    }));
    const tokens: Record<string, string> = {};
    await db.location.create({ data: { id: locationId, smsRelayEnabled: true } });
    for (const id of ["carrier", "interactive", "otherDevice"]) {
        tokens[id] = generateDeviceToken(id, locationId);
        await db.smsRelayDevice.create({ data: {
            id, locationId, platform: "ios", label: id, paired: true, phoneNumber: line,
            capabilities: id === "interactive" ? ["interactive_sms"] : ["ios_carrier_sms", "peer:" + peer],
            deviceApiTokenHash: hashDeviceToken(tokens[id]),
        } });
    }
    const makeThread = async (id: string) => {
        await db.contact.create({ data: { id, locationId, phone: peer, status: "active" } });
        await db.conversation.create({ data: { id, locationId, contactId: id, lastMessageAt: sentAt, unreadCount: 2 } });
        await db.message.create({ data: {
            id, conversationId: id, type: "TYPE_SMS", direction: "outbound", source: "sms_relay_iphone",
            status: "sent", body: "Test", createdAt: sentAt,
        } });
        await db.smsRelayOutbox.create({ data: {
            id, locationId, conversationId: id, messageId: id, deviceId: "carrier", toNumber: peer,
            body: "Test", status: "sent", processedAt: sentAt, idempotencyKey: id,
        } });
    };
    const where = { id: "original" };
    await t.test("no CRM send, interactive mode and manual uploads stay blocked", async () => {
        assert.equal((await post()).status, 422);
        assert.equal((await post({}, "interactive")).status, 403);
        for (const id of ["carrier", "interactive"]) assert.equal((await post({}, id, manual)).status, 403);
        assert.equal(await db.contact.count(), 0);
        assert.equal(await db.conversation.count(), 0);
    });
    await makeThread(where.id);
    await t.test("invalid content, missing consent, stale history and unrelated devices never write", async () => {
        for (const bad of [
            { event_id: undefined }, { event_id: "bad" }, { body: " " }, { body: "OTP: 34 56" }, { body: "123456" },
            { body: "Your verification code is AX3Q" }, { from: "+442025550123" }, { to: peer },
            { received_at_ms: undefined }, { received_at_ms: String(now) }, { received_at_ms: now + 3600000 },
            { received_at_ms: +sentAt - 1 },
        ]) assert.equal((await post(bad)).status, 422);
        assert.equal((await post({}, "otherDevice")).status, 422);
        delete process.env.SIMRELAY_IOS_PEER;
        assert.equal((await post()).status, 403);
        process.env.SIMRELAY_IOS_PEER = peer;
        await db.location.update({ where: { id: locationId }, data: { smsRelayEnabled: false } });
        assert.equal((await post()).status, 403);
        await db.location.update({ where: { id: locationId }, data: { smsRelayEnabled: true } });
        await db.location.update({ where: { id: locationId }, data: { authRealm: "substo" } });
        assert.equal((await post()).status, 403);
        await db.location.update({ where: { id: locationId }, data: { authRealm: "estio" } });
        await db.message.update({ where, data: { source: "sms_relay" } });
        assert.equal((await post()).status, 422);
        await db.message.update({ where, data: { source: "sms_relay_iphone" } });
        await db.smsRelayOutbox.update({ where, data: { status: "processing" } });
        assert.equal((await post()).status, 422);
        await db.smsRelayOutbox.update({ where, data: { status: "sent", processedAt: new Date(now - 8 * 86400000) } });
        assert.equal((await post()).status, 422);
        await db.smsRelayOutbox.update({ where, data: { processedAt: sentAt } });
        await db.contact.update({ where, data: { phone: "+442025550123" } });
        assert.equal((await post()).status, 422);
        await db.contact.update({ where, data: { phone: peer } });
        await db.conversation.update({ where, data: { archivedAt: new Date() } });
        assert.equal((await post()).status, 422);
        await db.conversation.update({ where, data: { archivedAt: null, deletedAt: new Date() } });
        assert.equal((await post()).status, 422);
        await db.conversation.update({ where, data: { deletedAt: null } });
        assert.equal(await db.message.count({ where: { direction: "inbound" } }), 0);
        assert.equal((await db.conversation.findUniqueOrThrow({ where })).unreadCount, 2);
        assert.deepEqual(events, []);
    });
    await t.test("concurrent retries commit once, distinct identical SMS survive and late replies preserve the preview", async () => {
        const responses = await Promise.all([post(), post({ event_id: reply.event_id.toUpperCase() })]);
        const results = await Promise.all(responses.map(r => r.json()));
        assert.deepEqual(results.map(r => r.status).sort(), ["created", "duplicate"]);
        assert.equal(results[0].message_id, results[1].message_id);
        assert.equal((await post({ event_id: randomUUID() })).status, 200);
        assert.equal((await post({ event_id: randomUUID(), body: "Delayed", received_at_ms: now - 3000 })).status, 200);
        await db.$disconnect();
        assert.equal((await (await post()).json()).status, "duplicate");
        const row = await db.conversation.findUniqueOrThrow({ where, include: {
            messages: { orderBy: { createdAt: "desc" } }, contact: true,
        } });
        assert.deepEqual(row.messages.map(m => m.body), [reply.body, reply.body, "Delayed", "Test"]);
        const ui = mapConversationRowToUi({ ...row, latestMessage: row.messages[0] }, { id: locationId });
        assert.equal(ui.lastMessageBody, reply.body);
        assert.equal(ui.lastMessageDate, Math.floor(reply.received_at_ms / 1000));
        assert.equal(ui.unreadCount, 5);
        assert.equal(ui.lastMessageChannel, "SMS_RELAY");
        assert.deepEqual(events, Array(3).fill({ type: "message.inbound", locationId, conversationId: where.id }));
    });
    await t.test("a second thread with a sent SMS for this number fails closed", async () => {
        await db.contact.update({ where, data: { phone: null } });
        await makeThread("other");
        assert.equal((await post({ event_id: randomUUID() })).status, 422);
        assert.equal((await db.conversation.findUniqueOrThrow({ where: { id: "other" } })).unreadCount, 2);
        assert.equal(await db.message.count({ where: { direction: "inbound" } }), 3);
    });
    await t.test("Android still accepts an unknown sender through the existing lead workflow", async () => {
        assert.equal(feedback, 0);
        tokens.android = generateDeviceToken("android", locationId);
        await db.smsRelayDevice.create({ data: {
            id: "android", locationId, label: "test", paired: true, deviceApiTokenHash: hashDeviceToken(tokens.android),
        } });
        const response = await post({ from: "+12025550144", event_id: undefined, contact_name: "Test Sender" }, "android");
        assert.equal(response.status, 200);
        const saved = await db.message.findUniqueOrThrow({
            where: { id: (await response.json()).message_id }, include: { conversation: { include: { contact: true } } },
        });
        assert.equal(saved.source, "sms_relay");
        assert.equal(saved.conversation.contact.name, "Test Sender");
        assert.equal(feedback, 1);
    });
});
