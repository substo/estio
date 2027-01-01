import { acceptsRelayHost } from "@/lib/sms-relay/realm";
import { isCarrierDevice } from "@/lib/sms-relay/carrier-pilot";
/**
 * PATCH /api/sms-relay/gateway/heartbeat
 *
 * Sent by the Android foreground service every ~60 seconds to signal
 * that the device is still alive and reachable. Updates lastSeenAt
 * and ensures status is "online".
 *
 * Auth: Bearer <device_api_token>
 */

import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import db from "@/lib/db";
import { extractDeviceFromAuthHeader, hashDeviceToken } from "@/lib/sms-relay/auth";
import {
    normalizeStoReconnectGeneration,
    sanitizeStoReconnectErrorCode,
    sanitizeStoRuntimeState,
    shouldAutoRequestStoReconnect,
    shouldRecordStoReconnectAttempt,
} from "@/lib/device-tunnel/reconnect-control";

export const dynamic = "force-dynamic";

export async function PATCH(req: NextRequest) {
    const authHeader = req.headers.get("authorization");
    const devicePayload = extractDeviceFromAuthHeader(authHeader);
    if (!devicePayload) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { deviceId, locationId } = devicePayload;

    try {
        const rawToken = authHeader!.replace(/^Bearer\s+/i, "");
        const tokenHash = hashDeviceToken(rawToken);
        const body = await req.json().catch(() => ({}));
        const appliedGeneration = normalizeStoReconnectGeneration(body?.sto_reconnect_applied_generation);
        const diagnosticCode = sanitizeStoReconnectErrorCode(body?.sto_error_code);
        const runtimeState = sanitizeStoRuntimeState(body?.sto_state);

        const device = await (db as any).smsRelayDevice.findFirst({
            where: {
                id: deviceId,
                locationId,
                paired: true,
                deviceApiTokenHash: tokenHash,
            },
            select: {
                id: true,
                platform: true, location: { select: { authRealm: true } },
                capabilities: true,
                tunnelBinding: {
                    select: {
                        id: true,
                        assignmentEpoch: true,
                        desiredState: true,
                        status: true,
                        lastSeenAt: true,
                        reconnectGeneration: true,
                        lastReconnectRequestedAt: true,
                    },
                },
            },
        });

        if (!device || !acceptsRelayHost(req, device.platform, device.location.authRealm)) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        // The iPhone pilot signals readiness only by actively fetching jobs.
        if (isCarrierDevice(device)) return NextResponse.json({ error: "Use foreground polling." }, { status: 403 });
        const now = new Date();
        const binding = device.tunnelBinding?.desiredState === "active"
            && device.tunnelBinding.status !== "revoked" && device.capabilities.includes("whatsapp_egress")
            ? device.tunnelBinding : null;
        const recordAttempt = binding && shouldRecordStoReconnectAttempt({
            requestedGeneration: binding.reconnectGeneration,
            appliedGeneration,
        });
        const autoReconnect = binding && shouldAutoRequestStoReconnect({
            bindingStatus: binding.status,
            bindingLastSeenAt: binding.lastSeenAt,
            lastReconnectRequestedAt: binding.lastReconnectRequestedAt,
            requestedGeneration: binding.reconnectGeneration,
            appliedGeneration,
            runtimeState,
            diagnosticCode,
            now,
        });
        const results = await (db as any).$transaction([
            (db as any).smsRelayDevice.update({
                where: { id: device.id },
                data: {
                    lastSeenAt: now,
                    status: "online",
                    ...(typeof body?.app_version === "string"
                        ? { appVersion: body.app_version.trim().slice(0, 64) || undefined }
                        : {}),
                },
            }),
            ...(binding ? [
                (db as any).deviceTunnelBinding.update({
                    where: {
                        id: binding.id, deviceId: device.id, locationId,
                        desiredState: "active", assignmentEpoch: binding.assignmentEpoch,
                    },
                    data: {
                        ...(autoReconnect ? {
                            reconnectGeneration: { increment: 1 },
                            lastReconnectRequestId: `auto:${crypto.randomUUID()}`,
                            lastReconnectRequestedAt: now,
                            lastReconnectAttemptedAt: null,
                        } : recordAttempt ? { lastReconnectAttemptedAt: now } : {}),
                        lastReconnectErrorCode: diagnosticCode,
                        lastDeviceRuntimeState: runtimeState,
                        ...(typeof body?.battery_optimization_ignored === "boolean"
                            ? { batteryOptimizationIgnored: body.battery_optimization_ignored }
                            : {}),
                    },
                    select: {
                        reconnectGeneration: true,
                        lastReconnectRequestedAt: true,
                    },
                }),
            ] : []),
        ]);
        const updatedBinding = binding ? results[1] : null;

        return NextResponse.json({
            status: "ok",
            ts: now.toISOString(),
            sto_should_run: Boolean(binding),
            sto_reconnect_generation: normalizeStoReconnectGeneration(
                updatedBinding?.reconnectGeneration ?? binding?.reconnectGeneration,
            ),
            sto_reconnect_requested_at:
                updatedBinding?.lastReconnectRequestedAt?.toISOString?.()
                || binding?.lastReconnectRequestedAt?.toISOString?.()
                || null,
        });
    } catch (error: any) {
        console.error("[SmsRelay] Heartbeat error:", error);
        return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
    }
}
