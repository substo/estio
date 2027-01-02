// Run through scripts/test-sms-relay-gateway.sh only.
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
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
    const request = (device = "phone", mode = true, body?: object) => new NextRequest("https://estio.co/gateway", {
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
    const initial = await relay.gatewayDevice(request());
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
    const device = await relay.gatewayDevice(request());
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
    // A WhatsApp grant must not invalidate the pilot or change its inbound/outbound checks.
    await db.smsRelayDevice.update({ where: { id: "phone" }, data: { capabilities: { push: "whatsapp_egress" } } });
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

test("an iPhone needs consent, an active binding and its signing key, including after a rebind", async t => {
    t.after(() => db.$disconnect());
    const locationId = "egress-test";
    await db.location.create({ data: { id: locationId }, select: { id: true } });
    let admin = true, actorLocation = locationId;
    function stub(path: string, value: unknown) {
        require.cache[require.resolve(path)] = { loaded: true, exports: value } as NodeModule;
    }
    stub("@clerk/nextjs/server", { auth: () => ({ userId: "operator" }) });
    stub("@/lib/auth/location-context", { getLocationContext: () => ({ id: actorLocation }) });
    stub("@/lib/auth/permissions", { verifyUserIsLocationAdmin: () => admin });
    const { clearWhatsAppWebBridgeSession } = require("@/lib/whatsapp/web-bridge");
    stub("@/lib/whatsapp/web-bridge", {
        buildWhatsAppWebBridgeSessionId: () => "bridge-test",
        getWhatsAppWebBridgeHealth: async () => null,
        clearWhatsAppWebBridgeSession: async () => ({ workerCleared: true }),
    });
    Object.assign(process.env, {
        SMS_RELAY_JWT_SECRET: "fixture", DEVICE_TUNNEL_JWT_SECRET: "fixture".repeat(6),
        DEVICE_TUNNEL_PUBLIC_URL: "wss://example.test/device-tunnel",
        DEVICE_TUNNEL_DISTRIBUTED_PLACEMENT: "false", DEVICE_TUNNEL_RUNTIME_LEASE_ENFORCEMENT: "false",
        DEVICE_TUNNEL_CANARY_SCOPES: "[]", DEVICE_TUNNEL_PRODUCTION_SCOPES: "[]",
    });
    const { issuePairingCode } = require("@/app/api/sms-relay/devices/initiate-pairing/issue");
    const { POST: pair } = require("@/app/api/sms-relay/gateway/pair/route");
    const { POST: unpair } = require("@/app/api/sms-relay/gateway/unpair/route");
    const { POST: bind, PUT: saveOrder, DELETE: disable } = require("@/app/api/admin/whatsapp-egress/bind/route");
    const { GET: status } = require("@/app/api/admin/whatsapp-egress/status/route");
    const { POST: reconnect } = require("@/app/api/admin/whatsapp-egress/reconnect/route");
    const { POST: token } = require("@/app/api/device-relay/v1/tunnel-token/route");
    const { verifyDeviceTunnelToken } = require("@/lib/device-tunnel/auth");
    const { authorizeDeviceTunnelGatewayConnection, iphoneConnectionFilter } = require("@/lib/device-tunnel/gateway-authorization");
    const request = (body: object, authorization = "") => new NextRequest("https://estio.co", {
        method: "POST", headers: { authorization }, body: JSON.stringify(body),
    });
    const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const pairPhone = async (grant: boolean) => {
        const input = { platform: "ios", capabilities: grant ? ["interactive_sms", "whatsapp_egress"] : ["interactive_sms"] };
        const { data } = await issuePairingCode(locationId, input);
        const result = await pair(request({ ...input, pair_code: data.pairCode,
            tunnel_public_key: grant ? keys.publicKey.export({ type: "spki", format: "der" }).toString("base64") : undefined }));
        assert.equal(result.status, 200);
        return result.json();
    };
    const sms = await pairPhone(false);
    assert.equal((await bind(request({ deviceId: sms.device_id }))).status, 409);
    const phone = await pairPhone(true);
    const deviceId = phone.device_id;
    const bearer = "Bearer " + phone.device_api_token;
    const challenge = () => token(request({}, bearer));
    const assign = () => bind(request({ deviceId }));
    const state = async () => (await status()).json();
    assert.equal((await challenge()).status, 403);
    admin = false;
    assert.equal((await assign()).status, 403);
    admin = true;
    actorLocation = "other";
    assert.equal((await assign()).status, 409);
    actorLocation = locationId;
    const android = await db.smsRelayDevice.create({ data: {
        locationId, label: "Existing Android", paired: true, deviceApiTokenHash: "fixture",
        platform: "android", capabilities: ["sms_relay", "whatsapp_egress"],
        tunnelPublicKey: keys.publicKey.export({ type: "spki", format: "der" }).toString("base64"),
    } });
    assert.equal((await bind(request({ deviceId: android.id }))).status, 200);
    await db.deviceTunnelBinding.update({ where: { deviceId: android.id }, data: { status: "online", lastSeenAt: new Date() } });
    assert.equal((await assign()).status, 409);
    assert.equal((await state()).binding.device.id, android.id);
    assert.equal((await state()).tunnelStatus, "online");
    assert.equal((await disable()).status, 200);

    process.env.DEVICE_TUNNEL_DISTRIBUTED_PLACEMENT = "true";
    process.env.DEVICE_TUNNEL_RUNTIME_LEASE_ENFORCEMENT = "true";
    assert.equal((await assign()).status, 503);
    assert.equal((await state()).gatewayUnavailable, true);
    const pending = await (await challenge()).json();
    const denied = await token(request({
        action: "exchange", challenge: pending.challenge,
        signature: sign("sha256", Buffer.from(pending.challenge), keys.privateKey).toString("base64"),
    }, bearer));
    assert.equal(denied.status, 503);
    assert.equal((await denied.json()).tunnelToken, undefined);

    process.env.DEVICE_TUNNEL_DISTRIBUTED_PLACEMENT = "false";
    process.env.DEVICE_TUNNEL_RUNTIME_LEASE_ENFORCEMENT = "false";
    assert.equal((await assign()).status, 200);
    assert.equal((await state()).gatewayUnavailable, false);
    assert.equal((await state()).tunnelStatus, "offline");
    assert.equal((await reconnect(request({}))).status, 409);
    assert.equal((await token(request({}, phone.device_api_token))).status, 401);
    const { challenge: nonce } = await (await challenge()).json();
    const exchange = (key = keys.privateKey) => token(request({
        action: "exchange", challenge: nonce, signature: sign("sha256", Buffer.from(nonce), key).toString("base64"),
    }, bearer));
    assert.equal((await exchange(generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey)).status, 401);
    const response = await exchange();
    assert.equal(response.status, 200);
    assert.equal((await exchange()).status, 401);
    const { tunnelToken, nodeId } = await response.json();
    const grant = verifyDeviceTunnelToken(tunnelToken, nodeId);
    const authorize = () => authorizeDeviceTunnelGatewayConnection({ db, token: grant, gatewayNodeId: nodeId, distributedPlacement: false });
    const initial = await authorize();
    assert.equal(initial.deviceId, deviceId);
    const connectionActive = async (generation: number) => Boolean(await db.deviceTunnelBinding.findFirst({
        where: iphoneConnectionFilter(grant, generation), select: { id: true },
    }));
    assert.equal(await connectionActive(initial.reconnectGeneration), true);
    await db.deviceTunnelBinding.update({ where: { deviceId }, data: { status: "online", lastSeenAt: new Date() } });
    assert.equal((await state()).tunnelStatus, "online");
    assert.equal((await state()).browserStatus, "unavailable");
    assert.equal((await reconnect(request({}))).status, 202);
    assert.equal(await connectionActive(initial.reconnectGeneration), false);
    assert.equal((await state()).tunnelStatus, "offline");
    const refreshed = await authorize();
    assert.equal(refreshed.reconnectGeneration, initial.reconnectGeneration + 1);
    assert.equal(await connectionActive(refreshed.reconnectGeneration), true);
    const scope = { locationId, bindingId: grant.bindingId, sessionId: grant.sessionId };
    const node = await db.deviceTunnelGatewayNode.create({ data: {
        id: "fixture-node", startedAt: new Date(), lastHeartbeatAt: new Date(), status: "online",
        publicUrl: "wss://fixture.egress.estio.co/device-tunnel",
    } });
    const attached = {
        state: "attached", gatewayNodeId: node.id, ownerInstanceId: "owner", assignmentEpoch: 1,
        leaseEpoch: 3, authEpoch: 7, currentGeneration: 5, lastKnownGoodGeneration: 4,
    };
    const placement = await db.whatsAppSessionAuthPlacement.create({ data: { ...scope, ...attached } });
    const assertReset = async () => {
        const row = await db.whatsAppSessionAuthPlacement.findUniqueOrThrow({ where: { id: placement.id } });
        assert.equal(row.state, "relink_required");
        assert.equal(row.gatewayNodeId, null);
        assert.equal(row.ownerInstanceId, null);
        assert.equal(row.leaseEpoch, 0);
        assert.equal(row.authEpoch, 8);
        assert.equal(row.currentGeneration, 0);
        assert.equal(row.lastKnownGoodGeneration, 0);
    };
    const originalFetch = globalThis.fetch;
    try {
        globalThis.fetch = async () => Response.json({ success: true });
        // A previous phone's delayed unlink must not clear the new selection.
        assert.equal((await clearWhatsAppWebBridgeSession(locationId, android.id)).skipped, true);
        await clearWhatsAppWebBridgeSession(locationId);
    } finally {
        globalThis.fetch = originalFetch;
    }
    await assertReset();
    await db.whatsAppSessionAuthPlacement.update({ where: { id: placement.id }, data: attached });
    await db.whatsAppSessionAuthAuditEvent.create({ data: {
        ...scope, placementId: placement.id, eventType: "fixture", outcome: "success",
        assignmentEpoch: 0, leaseEpoch: 0, authEpoch: 0,
    } });
    assert.equal((await disable()).status, 200);
    assert.equal((await state()).tunnelStatus, "unbound");
    assert.equal((await challenge()).status, 403);
    await assert.rejects(authorize);
    assert.equal(await connectionActive(refreshed.reconnectGeneration), false);
    assert.equal((await assign()).status, 200);
    await assert.rejects(authorize);
    assert.equal(await connectionActive(refreshed.reconnectGeneration), false);
    Object.assign(process.env, {
        DEVICE_TUNNEL_DISTRIBUTED_PLACEMENT: "true", DEVICE_TUNNEL_RUNTIME_LEASE_ENFORCEMENT: "true",
        DEVICE_TUNNEL_TRUSTED_HOST_SUFFIXES: "egress.estio.co",
        DEVICE_TUNNEL_PRODUCTION_SCOPES: JSON.stringify([{ ...scope, gatewayNodeId: node.id,
            gatewayUrl: node.publicUrl, changeRef: "fixture" }]),
        WHATSAPP_SESSION_AUTH_MODE: "encrypted_snapshot",
        WHATSAPP_SESSION_AUTH_KMS_KEY_PATH: "projects/p/locations/global/keyRings/r/cryptoKeys/k",
        CLOUDFLARE_R2_ACCOUNT_ID: "a".repeat(32), WHATSAPP_SESSION_AUTH_R2_BUCKET: "fixture",
        WHATSAPP_SESSION_AUTH_R2_ACCESS_KEY_ID: "fixture", WHATSAPP_SESSION_AUTH_R2_SECRET_ACCESS_KEY: "fixture",
    });
    const approved = await (await challenge()).json();
    const distributed = await token(request({
        action: "exchange", challenge: approved.challenge,
        signature: sign("sha256", Buffer.from(approved.challenge), keys.privateKey).toString("base64"),
    }, bearer));
    assert.equal(distributed.status, 200);
    assert.equal((await distributed.json()).placementMode, "distributed_canary");

    const { readRouteGrants, computerHeartbeat, verifyComputer } = await import("../device-tunnel/sto-policy");
    await db.user.create({ data: { email: "operator@example.test", clerkId: "operator",
        locations: { connect: { id: locationId } }, locationRoles: { create: { locationId, role: "ADMIN" } } } });
    await db.$executeRaw`CREATE TABLE access_request (realm text,subject text,state text)`;
    await db.$executeRaw`INSERT INTO access_request VALUES ('estio','operator','active')`;
    await db.$executeRaw`CREATE SCHEMA studio`;
    await db.$executeRaw`CREATE TABLE studio.studio_devices (id uuid,app text,location_id text,created_by text,platform text,
        revoked_at timestamptz,seen_at timestamptz,paused boolean,report jsonb,token_hash text,name text)`;
    await db.$executeRaw`INSERT INTO studio.studio_devices VALUES (gen_random_uuid(),'estio',${locationId},'operator',
        'darwin',NULL,now(),false,'{"stoRelay":1}','hash','Mac')`;
    const order = (await state()).binding.order;
    assert.equal(order.available, true);
    assert.equal(order.computers[0].supported, true);
    const input = { deviceId, bindingId: order.id, epoch: order.epoch, policy: null, automatic: true,
        allowServer: true, computer: order.computers[0].id };
    assert.equal((await saveOrder(request({ ...input, allowServer: false }))).status, 400);
    assert.equal((await saveOrder(request({ ...input, computer: "foreign" }))).status, 403);
    assert.equal((await saveOrder(request(input))).status, 200);
    assert.equal((await saveOrder(request(input))).status, 409);
    assert.equal((await readRouteGrants(db, node.id))[0]?.macAvailable, true);
    assert.equal(await computerHeartbeat(db, "hash", "substo"), undefined);
    const computer = await computerHeartbeat(db, "hash", "estio");
    assert.ok(computer);
    assert.equal(verifyComputer(computer.token, node.id).computer, input.computer);
    assert.throws(() => verifyComputer(computer.token, "different"));
    await db.$executeRaw`UPDATE studio.studio_devices SET paused=true`;
    assert.equal((await readRouteGrants(db, node.id))[0]?.macAvailable, false);
    await db.$executeRaw`UPDATE studio.studio_devices SET revoked_at=now()`;
    assert.equal((await readRouteGrants(db, node.id)).length, 0);
    await db.$executeRaw`UPDATE studio.studio_devices SET revoked_at=NULL`;
    await db.$executeRaw`UPDATE access_request SET state='suspended'`;
    assert.equal((await readRouteGrants(db, node.id)).length, 0);
    const policy = (await state()).binding.order.policy;
    assert.equal((await saveOrder(request({ ...input, policy, automatic: false }))).status, 200);
    assert.equal((await state()).binding.order.automatic, false);
    assert.equal((await unpair(request({}, bearer))).status, 200);
    await assertReset();
    assert.equal((await assign()).status, 409);
    assert.equal((await challenge()).status, 403);
    assert.equal((await state()).tunnelStatus, "unbound");
    assert.equal(await db.whatsAppSessionAuthAuditEvent.count({ where: scope }), 1);
});

test("Substo approval codes, jobs and revocation stay on their own host", async t => {
    t.after(() => db.$disconnect());
    process.env.SUBSTO_APP_HOSTS = "substo.com";
    process.env.SMS_RELAY_JWT_SECRET = "fixture";
    const { issuePairingCode } = require("@/app/api/sms-relay/devices/initiate-pairing/issue");
    const { POST: pair } = require("@/app/api/sms-relay/gateway/pair/route");
    const { POST: unpair } = require("@/app/api/sms-relay/gateway/unpair/route");
    const locationId = "substo-secondary";
    await db.location.create({ data: { id: locationId, authRealm: "substo", smsRelayEnabled: true }, select: { id: true } });
    for (const input of [{ platform: "android" }, { platform: "ios", capabilities: ["ios_carrier_sms"] }]) {
        assert.equal((await issuePairingCode(locationId, input)).status, 403);
    }
    const input = { platform: "ios", capabilities: ["interactive_sms"] };
    const { data } = await issuePairingCode(locationId, input);
    const redeem = (host: string) => pair(new NextRequest("https://" + host + "/", {
        method: "POST", body: JSON.stringify({ ...input, pair_code: data.pairCode }),
    }));
    assert.equal((await redeem("estio.co")).status, 403);
    assert.equal((await redeem("substo.com.invalid")).status, 403);
    const response = await redeem("substo.com");
    assert.equal(response.status, 200);
    const { device_api_token: token, device_id: approvalDeviceId } = await response.json();
    const poll = (host: string) => new NextRequest("https://" + host + "/", { headers: { authorization: "Bearer " + token } });
    assert.equal((await jobs.GET(poll("estio.co"))).status, 401);
    assert.equal((await unpair(poll("estio.co"))).status, 401);
    assert.equal((await jobs.GET(poll("substo.com"))).status, 200);
    process.env.SMS_RELAY_ENABLED = "on";
    const actorUserId = "substo-actor", contactId = "substo-contact", conversationId = "substo-thread";
    await db.user.create({ data: {
        id: actorUserId, email: "fixture@example.test", authRealm: "substo", locations: { connect: { id: locationId } },
        locationRoles: { create: { locationId, role: "ADMIN" } },
    }, select: { id: true } });
    await db.contact.create({ data: { id: contactId, locationId, status: "active", phone: peer }, select: { id: true } });
    await db.conversation.create({ data: { id: conversationId, locationId, contactId } });
    const { sendSmsRelayMessage } = require("./send") as typeof import("./send");
    const sendInput = { actorUserId, locationId, contactId, conversationId, approvalDeviceId,
        clientMessageId: "cmid_secondary", messageBody: "Synthetic approval" };
    assert.equal((await sendSmsRelayMessage({ ...sendInput, approvalDeviceId: "phone" })).success, false);
    assert.equal((await sendSmsRelayMessage({ ...sendInput, clientMessageId: "scheduled_sms" })).success, false);
    const queued = await sendSmsRelayMessage(sendInput);
    assert.ok(queued.success && queued.queueAccepted, JSON.stringify(queued));
    const [job] = await (await jobs.GET(poll("substo.com"))).json();
    assert.equal(job?.job_id, queued.outboxId);
    const post = (host: string, body: object) => new NextRequest("https://" + host + "/", {
        method: "POST", headers: { authorization: "Bearer " + token }, body: JSON.stringify(body),
    });
    const receipt = { job_id: job.job_id, result: "sent" };
    assert.equal((await confirmation.POST(post("estio.co", receipt))).status, 401);
    assert.equal((await results.POST(post("estio.co", receipt))).status, 401);
    assert.equal((await confirmation.POST(post("substo.com", receipt))).status, 200);
    await db.location.update({ where: { id: locationId }, data: { smsRelayEnabled: false }, select: { id: true } });
    assert.equal((await confirmation.POST(post("substo.com", receipt))).status, 409);
    await db.location.update({ where: { id: locationId }, data: { smsRelayEnabled: true }, select: { id: true } });
    assert.equal((await results.POST(post("substo.com", receipt))).status, 200);
    const saved = await db.smsRelayOutbox.findUniqueOrThrow({ where: { id: job.job_id }, include: { message: true } });
    assert.equal(saved.message.status, "sent");
    assert.equal(saved.deviceId, approvalDeviceId);
    assert.equal((await unpair(poll("substo.com"))).status, 200);
    assert.equal((await jobs.GET(poll("substo.com"))).status, 401);
});
