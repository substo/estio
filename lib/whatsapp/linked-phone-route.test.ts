import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { linkedPhoneBlock } from "./linked-phone-route";
import { getFriendlyLinkedPhoneStatus } from "../../app/(main)/settings/connections/whatsapp/linked-phone-status";

test("an assigned iPhone needs its own live route before QR, even with cached ready state", async () => {
    const locationId = "test-location";
    const health = { reachable: true, ok: true };
    const device = {
        id: "approved-iphone", locationId, platform: "ios", capabilities: ["interactive_sms", "whatsapp_egress"],
        paired: true, tunnelRevokedAt: null, deviceApiTokenHash: "fixture",
        tunnelPublicKey: generateKeyPairSync("ec", { namedCurve: "prime256v1" }).publicKey
            .export({ format: "der", type: "spki" }).toString("base64"),
    };
    const binding = {
        id: "test-binding", locationId, sessionId: "test-session", device,
        status: "online", desiredState: "active", lastSeenAt: new Date(),
    };
    const session = { id: binding.sessionId, egressMode: "device_tunnel", location: { authRealm: "estio" }, tunnelBinding: binding };
    const db = { whatsAppWebBridgeSession: { findUnique: async () => session } } as any;
    const scope = {
        locationId, sessionId: session.id, bindingId: binding.id, gatewayNodeId: "gateway",
        gatewayUrl: "wss://estio.co/device-tunnel", changeRef: "test", expiresAt: new Date(Date.now() + 60000).toISOString(),
    };
    const orig = process.env;
    try {
        process.env = {
            NODE_ENV: "test",
            DEVICE_TUNNEL_DISTRIBUTED_PLACEMENT: "true", DEVICE_TUNNEL_RUNTIME_LEASE_ENFORCEMENT: "true",
            DEVICE_TUNNEL_TRUSTED_HOST_SUFFIXES: "estio.co", WHATSAPP_SESSION_AUTH_MODE: "encrypted_snapshot",
            WHATSAPP_SESSION_AUTH_KMS_KEY_PATH: "projects/p/locations/global/keyRings/r/cryptoKeys/k",
            CLOUDFLARE_R2_ACCOUNT_ID: "a".repeat(32), WHATSAPP_SESSION_AUTH_R2_ACCESS_KEY_ID: "dedicated-access",
            WHATSAPP_SESSION_AUTH_R2_SECRET_ACCESS_KEY: "dedicated-secret", WHATSAPP_SESSION_AUTH_R2_BUCKET: "private-auth",
        };
        for (const bad of [[], [{ ...scope, bindingId: "other" }], [{ ...scope, expiresAt: new Date(0).toISOString() }]]) {
            process.env.DEVICE_TUNNEL_CANARY_SCOPES = JSON.stringify(bad);
            const block = await linkedPhoneBlock(db, locationId, null);
            assert.equal(block, "gateway_required");
            const status = getFriendlyLinkedPhoneStatus({ linkedPhoneBlock: block, webBridgeSession: { status: "ready", qrCode: "stale" },
                webBridgeDiagnostics: { reachable: true, workerReady: true } });
            assert.equal(status.label, "Gateway authorization needed");
            assert.doesNotMatch(status.description, /fetch failed|try again shortly/i);
        }
        process.env.DEVICE_TUNNEL_CANARY_SCOPES = JSON.stringify([scope]);
        assert.equal(await linkedPhoneBlock(db, locationId, health), null);
        process.env.DEVICE_TUNNEL_TEST_DEVICE_ID = "another-phone";
        assert.equal(await linkedPhoneBlock(db, locationId, health), "gateway_required");
        process.env.DEVICE_TUNNEL_TEST_DEVICE_ID = device.id;
        assert.equal(await linkedPhoneBlock(db, locationId, health), null);
        process.env.DEVICE_TUNNEL_CANARY_SCOPES = JSON.stringify([{ ...scope, expiresAt: new Date(Date.now() + 2 * 86400000).toISOString() }]);
        assert.equal(await linkedPhoneBlock(db, locationId, health), "gateway_required");
        process.env.DEVICE_TUNNEL_CANARY_SCOPES = JSON.stringify([scope]);
        delete process.env.DEVICE_TUNNEL_TEST_DEVICE_ID;
        assert.equal(await linkedPhoneBlock(db, locationId, null), "service_offline");
        binding.lastSeenAt = new Date(Date.now() - 46000);
        assert.equal(await linkedPhoneBlock(db, locationId, health), "iphone_offline");
        binding.lastSeenAt = new Date();
        assert.equal(await linkedPhoneBlock(db, locationId, health), null);
        binding.desiredState = "disabled";
        assert.equal(await linkedPhoneBlock(db, locationId, health), "device_required");
        binding.desiredState = "active";
        device.locationId = "other";
        assert.equal(await linkedPhoneBlock(db, locationId, health), "device_required");
        db.whatsAppWebBridgeSession.findUnique = async () => { throw Error("offline"); };
        assert.equal(await linkedPhoneBlock(db, locationId, health), "route_unknown");
        db.whatsAppWebBridgeSession.findUnique = async () => null;
        assert.equal(await linkedPhoneBlock(db, locationId, health), null);
    } finally { process.env = orig; }
});

test("the test cannot use an unselected compatibility token or restore unrelated browsers", async () => {
    const { testRoutePermitted } = await import("../device-tunnel/canary-control");
    const isolated = { NODE_ENV: "test", DEVICE_TUNNEL_TEST_DEVICE_ID: "iphone" } as const;
    assert.equal(testRoutePermitted("iphone", true, isolated), true);
    assert.equal(testRoutePermitted("iphone", false, isolated), false);
    assert.equal(testRoutePermitted("unrelated", true, isolated), false);
    assert.equal(testRoutePermitted(undefined, false, isolated), false);
    assert.equal(testRoutePermitted("ordinary", false, { NODE_ENV: "test" }), true);
    const { readFileSync } = await import("node:fs");
    const bridge = readFileSync("scripts/whatsapp-web-bridge-service.ts", "utf8");
    assert.match(bridge, /function bootstrapPersistedSessions\(\) \{[^{}]+if \(process.env.DEVICE_TUNNEL_TEST_DEVICE_ID\) return;/);
    assert.match(bridge, /checkedBrowserRoute\(stored, sessionId, isolated \|\| Boolean\(expectedOwnership\)\)/);
    assert.match(bridge, /if \(isolated && !testRoutePermitted/);
    assert.match(bridge, /const runtimeLeaseEnforced = isolated \|\|/);
});
