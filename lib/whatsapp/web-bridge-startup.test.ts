import test from "node:test";
import assert from "node:assert/strict";
import type { NextRequest } from "next/server";

test("late startup events cannot erase the QR, downgrade readiness or reopen a disconnected phone", async () => {
    const environment = process.env;
    process.env = { ...environment };
    process.env.DATABASE_URL = "postgresql://test:test@127.0.0.1:1/test";
    process.env.DEVICE_TUNNEL_RUNTIME_LEASE_ENFORCEMENT = "false";
    process.env.WHATSAPP_WEB_BRIDGE_SECRET = "test-webhook";
    const row = { id: "fixture", locationId: "test", sessionId: "browser", status: "starting",
        qrCode: null as string | null, phone: null as string | null, lastReadyAt: null as Date | null, isDefaultOutbound: false };
    const previous = globalThis.prisma;
    // The test runs server code outside the Next bundler.
    const marker = require.resolve("server-only");
    const priorMarker = require.cache[marker];
    require.cache[marker] = { loaded: true, exports: {} } as NodeModule;
    globalThis.prisma = { whatsAppWebBridgeSession: {
        findUnique: async () => ({ ...row }),
        upsert: async ({ update }: any) => Object.assign(row, update),
        updateMany: async ({ where, data }: any) => {
            if (where.locationId !== row.locationId || where.sessionId !== row.sessionId ||
                !where.status.in.includes(row.status)) return { count: 0 };
            Object.assign(row, data);
            return { count: 1 };
        },
    } } as any;
    try {
        const { POST } = await import("../../app/api/webhooks/whatsapp-web-bridge/route");
        const send = async (event: string, fields = {}) => {
            const req = new Request("https://example.test/", { method: "POST",
                headers: { "x-whatsapp-web-bridge-secret": "test-webhook" },
                body: JSON.stringify({ event, locationId: row.locationId, sessionId: row.sessionId, ...fields }) });
            assert.equal((await POST(req as NextRequest)).status, 200);
        };
        await send("qr", { qrCode: "fixture" });
        await send("loading");
        assert.equal(row.qrCode, "fixture");
        await send("authenticated");
        assert.equal(row.qrCode, null);
        assert.equal(row.status, "authenticated");
        await send("ready", { phone: "fixture" });
        const readyAt = row.lastReadyAt;
        assert.ok(readyAt);
        await Promise.all([send("loading"), send("authenticated")]);
        assert.equal(row.status, "ready");
        assert.equal(row.phone, "fixture");
        assert.equal(row.isDefaultOutbound, true);
        assert.equal(row.lastReadyAt, readyAt);
        await send("disconnected");
        await send("authenticated");
        assert.equal(row.status, "disconnected");
        assert.equal(row.phone, "fixture");
        assert.equal(row.isDefaultOutbound, true);
        const { upsertWhatsAppWebBridgeSession } = await import("./web-bridge");
        await upsertWhatsAppWebBridgeSession(row.locationId, { phone: null, isDefaultOutbound: false });
        assert.equal(row.phone, null);
        assert.equal(row.isDefaultOutbound, false);
    } finally {
        process.env = environment;
        globalThis.prisma = previous;
        if (priorMarker) require.cache[marker] = priorMarker;
        else delete require.cache[marker];
    }
});
