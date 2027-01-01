import assert from "node:assert/strict";
import test from "node:test";
import { generateKeyPairSync } from "node:crypto";
import { NextRequest } from "next/server";
import { hashDeviceToken } from "@/lib/sms-relay/auth";
import { carrierPilot } from "@/lib/sms-relay/carrier-pilot";

function stub(path: string, value: unknown) {
    require.cache[require.resolve(path)] = { exports: value, loaded: true } as NodeModule;
}

const locationId = "test-location";
const pilot = { line: "+12025550100", peer: "+12025550101" };
const carrier = { platform: "ios", capabilities: ["ios_carrier_sms"] };
const interactive = { platform: "ios", capabilities: ["interactive_sms"] };
const rows: any[] = [];
let enabled = true, admin = true, canceled = "";
const db = {
    location: { findUnique: () => ({ smsRelayEnabled: enabled, authRealm: "estio" }) },
    smsRelayDevice: {
        deleteMany() {},
        create({ data }: any) {
            const row = { ...data, id: "phone-" + rows.length, paired: false };
            rows.push(row);
            return row;
        },
        findFirst({ where }: any) {
            return rows.find(row => {
                if (where.locationId && where.locationId !== row.locationId) return false;
                if (where.id) return where.id === row.id;
                if (where.pairTokenHash) return !row.paired && where.pairTokenHash === row.pairTokenHash;
                return row.paired && (!where.capabilities || row.capabilities.includes(where.capabilities.has));
            });
        },
        updateMany({ where, data }: any) {
            const row = rows.find(row => row.id === where.id && row.locationId === where.locationId &&
                (!where.pairTokenHash || (row.pairTokenHash === where.pairTokenHash
                    && row.paired === where.paired && row.pairExpiresAt > where.pairExpiresAt.gt)));
            if (row) Object.assign(row, data);
            return { count: row ? 1 : 0 };
        },
    },
    message: { updateMany: () => ({ count: 1 }) },
    smsRelayOutbox: { updateMany({ where }: any) { canceled = where.deviceId; return { count: 1 }; } },
    $transaction: (fn: any) => fn(db),
    $queryRaw(parts: TemplateStringsArray, ...args: string[]) {
        assert.match(parts.join(""), /FOR UPDATE/);
        if (parts[0].includes('SELECT "smsRelayEnabled"')) {
            assert.deepEqual(args, [locationId]);
            return [{ smsRelayEnabled: enabled, authRealm: "estio" }];
        }
        return rows.filter(row => row.id === args[0] && row.locationId === args[1] &&
            row.paired && row.deviceApiTokenHash === args[2]).map(row => ({ ...row, authRealm: "estio" }));
    },
};
stub("@/lib/db", db);
stub("@clerk/nextjs/server", { auth: () => ({ userId: "user" }) });
stub("@/lib/auth/location-context", { getLocationContext: () => ({ id: locationId }) });
stub("@/lib/auth/permissions", { verifyUserIsLocationAdmin: () => admin });
stub("@/lib/whatsapp/web-bridge", {});
stub("@/lib/studio/trends/devices/android-disconnect", {});
const initiate = require("../../devices/initiate-pairing/route").POST;
const pair = require("./route").POST;
const unpair = require("../unpair/route").POST;

function request(body: unknown, authorization = "") {
    return new NextRequest("https://estio.co", { method: "POST", headers: { authorization }, body: JSON.stringify(body) });
}

test.beforeEach(() => {
    Object.assign(process.env, {
        SIMRELAY_IOS_LOCATION_ID: locationId, SIMRELAY_IOS_LINE: pilot.line,
        SIMRELAY_IOS_PEER: pilot.peer, SMS_RELAY_JWT_SECRET: "fixture-only",
    });
    rows.length = 0;
    enabled = admin = true;
    canceled = "";
});

test("only admins can issue a code and carrier consent must match the current pilot", async () => {
    admin = false;
    assert.equal((await initiate(request({}))).status, 403);
    admin = true;
    assert.equal((await initiate(request(carrier))).status, 403);
    assert.equal((await initiate(request({ ...carrier, pilot: { ...pilot, peer: pilot.line } }))).status, 403);
    enabled = false;
    assert.equal((await initiate(request({ ...carrier, pilot }))).status, 403);
    assert.equal(rows.length, 0);
});

test("pilot consent survives redemption, blocks mode changes, and revokes only the bearer device", async () => {
    const { pairCode: pair_code } = await (await initiate(request({ ...carrier, pilot }))).json();
    const { pairCode: android } = await (await initiate(request({ label: "other" }))).json();
    const body = { pair_code, ...carrier, device_label: "Phone", app_version: "1" };
    assert.deepEqual(carrierPilot(rows[0]), pilot);
    assert.equal((await pair(request({ pair_code }))).status, 403);
    assert.equal((await pair(request({ pair_code, ...interactive }))).status, 403);
    assert.equal((await pair(request({ ...body, phone_number: pilot.peer }))).status, 403);
    assert.equal((await pair(request({ ...body, capabilities: [...carrier.capabilities, "sms_relay"] }))).status, 400);
    process.env.SIMRELAY_IOS_PEER = "+12025550102";
    assert.equal((await pair(request(body))).status, 403);
    process.env.SIMRELAY_IOS_PEER = pilot.peer;
    enabled = false;
    assert.equal((await pair(request(body))).status, 403);
    enabled = true;
    const reply = await (await pair(request(body))).json();
    assert.deepEqual(reply.capabilities, carrier.capabilities);
    assert.equal(reply.carrier_line, pilot.line);
    assert.equal(reply.carrier_peer, pilot.peer);
    assert.equal(reply.tunnel_enabled, false);
    assert.deepEqual(carrierPilot(rows[0]), pilot);
    assert.equal(rows[0].deviceApiTokenHash, hashDeviceToken(reply.device_api_token));
    assert.equal((await pair(request(body))).status, 401);
    assert.equal((await pair(request({ pair_code: android }))).status, 409);
    assert.equal((await initiate(request(interactive))).status, 409);

    enabled = false;
    delete process.env.SIMRELAY_IOS_PEER;
    const forgedBody = { deviceId: rows[1].id };
    const header = "Bearer " + reply.device_api_token;
    assert.equal((await unpair(request(forgedBody, reply.device_api_token))).status, 401);
    rows[0].deviceApiTokenHash = "revoked";
    assert.equal((await unpair(request(forgedBody, header))).status, 401);
    rows[0].deviceApiTokenHash = hashDeviceToken(reply.device_api_token);
    assert.deepEqual(await (await unpair(request(forgedBody, header))).json(), { success: true, status: "ok" });
    assert.equal(rows[0].paired, false);
    assert.equal(rows[0].deviceApiTokenHash, null);
    assert.equal(canceled, rows[0].id);
    assert.equal((await unpair(request({}, header))).status, 401);
});

test("Android and interactive keep their distinct contracts and block a pending pilot", async () => {
    const { pairCode: pilotCode } = await (await initiate(request({ ...carrier, pilot }))).json();
    const { pairCode: pair_code } = await (await initiate(request({}))).json();
    assert.equal((await pair(request({ pair_code, ...carrier }))).status, 403);
    const android = await (await pair(request({ pair_code }))).json();
    assert.deepEqual(android.capabilities, ["sms_relay"]);
    assert.equal((await pair(request({ pair_code: pilotCode, ...carrier }))).status, 409);
    const { pairCode: code } = await (await initiate(request(interactive))).json();
    assert.equal((await pair(request({ pair_code: code, ...carrier }))).status, 403);
    const response = await (await pair(request({ pair_code: code, ...interactive }))).json();
    assert.deepEqual(response.capabilities, interactive.capabilities);
    assert.equal(response.carrier_line, undefined);
    assert.equal(response.carrier_peer, undefined);
});

test("an Android QR code still supports the signed tunnel, while an expired code cannot issue a token", async () => {
    const { pairCode: pair_code } = await (await initiate(request({}))).json();
    const { publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const body = {
        pair_code,
        capabilities: ["sms_relay", "whatsapp_egress"],
        tunnel_public_key: publicKey.export({ format: "der", type: "spki" }).toString("base64"),
    };
    rows[0].pairExpiresAt = new Date(0);
    assert.equal((await pair(request(body))).status, 409);
    assert.equal(rows[0].deviceApiTokenHash, undefined);
    rows[0].pairExpiresAt = new Date(Date.now() + 60_000);
    const response = await (await pair(request(body))).json();
    assert.deepEqual(response.capabilities, body.capabilities);
    assert.equal(response.tunnel_enabled, true);
    assert.equal(rows[0].tunnelPublicKey, body.tunnel_public_key);
});

for (const sms of [interactive, carrier]) {
    test(`${sms.capabilities[0]} binds WhatsApp consent to this code, with a matching P-256 key`, async () => {
        const capabilities = [...sms.capabilities, "whatsapp_egress"];
        const grant = { platform: "ios", capabilities };
        const key = (namedCurve: string) => generateKeyPairSync("ec", { namedCurve }).publicKey
            .export({ format: "der", type: "spki" }).toString("base64");
        const tunnel_public_key = key("prime256v1");
        admin = false;
        assert.equal((await initiate(request({ ...grant, pilot }))).status, 403);
        admin = true;
        for (const invalid of [["whatsapp_egress"], [...capabilities].reverse(), [...capabilities, "whatsapp_egress"],
            [...sms.capabilities, "peer:" + pilot.peer], [...interactive.capabilities, ...carrier.capabilities]]) {
            assert.equal((await initiate(request({ platform: "ios", capabilities: invalid, pilot }))).status, 400);
        }
        const { pairCode: smsCode } = await (await initiate(request({ ...sms, pilot, label: "SMS" }))).json();
        assert.equal((await pair(request({ ...grant, pair_code: smsCode, tunnel_public_key }))).status, 403);
        assert.equal((await pair(request({ ...sms, pair_code: smsCode, tunnel_public_key }))).status, 400);
        assert.equal(rows[0].paired, false);
        const { pairCode: pair_code } = await (await initiate(request({ ...grant, pilot }))).json();
        assert.equal((await pair(request({ ...sms, pair_code }))).status, 403);
        for (const invalid of [undefined, "", "garbage", key("secp384r1"), key("secp256k1"),
            tunnel_public_key.trimEnd() + " ", tunnel_public_key.replace(/=+$/, "")]) {
            assert.equal((await pair(request({ ...grant, pair_code, tunnel_public_key: invalid }))).status, 400);
        }
        assert.equal(rows[1].paired, false);
        const body = { ...grant, pair_code, tunnel_public_key };
        const reply = await (await pair(request(body))).json();
        assert.deepEqual(reply.capabilities, capabilities);
        assert.equal(reply.tunnel_enabled, true);
        assert.equal(rows[1].tunnelPublicKey, tunnel_public_key);
        assert.deepEqual(carrierPilot(rows[1]), sms === carrier ? pilot : null);
        assert.equal((await pair(request(body))).status, 401);
    });
}
