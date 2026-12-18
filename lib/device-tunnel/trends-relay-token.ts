/**
 * Studio Trends phase 5 (subtask 3): the Mac's short-lived relay tunnel token.
 *
 * The app issues it to a paired Mac that proves its device credential and names an active `device_relay` lease of exactly that Mac.
 * The Mac opens one WebSocket to the gateway with it. The token is bound to the lease id, the grant version, the Mac's device id, the
 * Location and the app. It lives 60 seconds, works once (the gateway consumes its id) and is separate from the Android tunnel token:
 * a different audience and purpose, so neither can be used as the other. The gateway repeats the SQL fence on connect.
 */
import crypto from "node:crypto";
import jwt from "jsonwebtoken";

export const TRENDS_RELAY_TOKEN_AUDIENCE = "trends-relay-gateway";
export const TRENDS_RELAY_TOKEN_TTL_SECONDS = 60;

export interface TrendsRelayTokenClaims {
  leaseId: string;
  grantVersion: number;
  deviceId: string;
  locationId: string;
  app: "estio" | "substo";
  protocol: number;
  jti: string;
  iat: number;
  exp: number;
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function secret(env: Record<string, string | undefined> = process.env): string {
  const value = String(env.DEVICE_TUNNEL_JWT_SECRET || "").trim();
  if (value.length < 32) throw new Error("DEVICE_TUNNEL_JWT_SECRET must contain at least 32 characters");
  return value;
}

export function issueTrendsRelayToken(input: Omit<TrendsRelayTokenClaims, "jti" | "iat" | "exp">, env?: Record<string, string | undefined>): string {
  if (!UUID.test(input.leaseId) || !UUID.test(input.deviceId) || !Number.isSafeInteger(input.grantVersion) || input.grantVersion < 1
    || !input.locationId || (input.app !== "estio" && input.app !== "substo") || !Number.isSafeInteger(input.protocol) || input.protocol < 1) {
    throw new Error("Relay token scope is invalid");
  }
  return jwt.sign(
    { leaseId: input.leaseId, grantVersion: input.grantVersion, deviceId: input.deviceId, locationId: input.locationId, app: input.app, protocol: input.protocol, purpose: "trends_relay" },
    secret(env),
    { algorithm: "HS256", audience: TRENDS_RELAY_TOKEN_AUDIENCE, jwtid: crypto.randomUUID(), expiresIn: TRENDS_RELAY_TOKEN_TTL_SECONDS },
  );
}

export function verifyTrendsRelayToken(token: string, env?: Record<string, string | undefined>): TrendsRelayTokenClaims {
  const payload = jwt.verify(token, secret(env), { algorithms: ["HS256"], audience: TRENDS_RELAY_TOKEN_AUDIENCE }) as Record<string, unknown>;
  if (payload.purpose !== "trends_relay") throw new Error("Invalid relay token purpose");
  const { leaseId, grantVersion, deviceId, locationId, app, protocol, jti, iat, exp } = payload;
  if (typeof leaseId !== "string" || !UUID.test(leaseId) || typeof deviceId !== "string" || !UUID.test(deviceId)
    || typeof grantVersion !== "number" || !Number.isSafeInteger(grantVersion) || grantVersion < 1
    || typeof locationId !== "string" || !locationId || (app !== "estio" && app !== "substo")
    || typeof protocol !== "number" || !Number.isSafeInteger(protocol) || protocol < 1
    || typeof jti !== "string" || !jti || typeof iat !== "number" || typeof exp !== "number" || exp - iat > TRENDS_RELAY_TOKEN_TTL_SECONDS) {
    throw new Error("Relay token scope is incomplete");
  }
  return { leaseId, grantVersion, deviceId, locationId, app, protocol, jti, iat, exp };
}
