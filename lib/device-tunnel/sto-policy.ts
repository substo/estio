import type { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import { resolveDeviceTunnelCanary, testRoutePermitted } from "./canary-control";

type Database = Pick<PrismaClient, "$queryRaw">;
type Scope = { id: string; deviceId: string; sessionId: string; locationId: string; gatewayNodeId: string | null };
export function authorizedScope(binding: Scope) {
  if (!binding.gatewayNodeId) return null;
  const check = resolveDeviceTunnelCanary({ bindingId: binding.id, sessionId: binding.sessionId,
    locationId: binding.locationId, gatewayNodeId: binding.gatewayNodeId });
  return check.active && testRoutePermitted(binding.deviceId, check.active) ? check.scope : null;
}

// A Location administrator may authorize only a computer they personally paired.
// Keep this independent of all Trends permissions, provider keys and work queues.
export async function stoComputers(db: Database, location: string, subject: string) {
  return db.$queryRaw<{ id: string; name: string; supported: boolean }[]>`
    SELECT d.id::text, d.name, COALESCE(d.report->>'stoRelay'='1',false) supported
    FROM studio.studio_devices d JOIN "Location" l ON l.id=d.location_id AND d.app=l."authRealm"::text
    WHERE d.created_by=${subject} AND d.location_id=${location}
      AND d.platform IN ('darwin','macOS') AND d.revoked_at IS NULL AND d.token_hash IS NOT NULL
    ORDER BY d.name,d.id`;
}

export type RouteGrant = Scope & {
  gatewayNodeId: string; assignmentEpoch: number; tunnelCredentialVersion: number;
  stoPolicyId: string; stoComputerId: string | null; macAvailable: boolean;
};

// Re-read consent, the current assignment and the actor's role. A revoked
// computer is different from a sleeping one. Revocation invalidates the plan.
export async function readRouteGrants(db: Database, node: string | null, macHash: string | null = null, realm: string | null = null) {
  return db.$queryRaw<RouteGrant[]>`
    SELECT b.id,b."deviceId",b."sessionId",b."locationId",b."gatewayNodeId",b."assignmentEpoch",
      d."tunnelCredentialVersion",b."stoPolicyId",b."stoComputerId",
      COALESCE(mac.seen_at BETWEEN NOW()-interval '85 seconds' AND NOW()+interval '5 seconds'
        AND NOT mac.paused AND mac.report->>'draining' IS DISTINCT FROM 'true'
        AND mac.report->>'stoRelay'='1',false) AS "macAvailable"
    FROM "DeviceTunnelBinding" b
    JOIN "Location" l ON l.id=b."locationId"
    JOIN "User" u ON u."clerkId"=b."stoAdminId" AND u."authRealm"=l."authRealm"
    JOIN access_request a ON a.realm=l."authRealm"::text AND a.subject=u."clerkId" AND a.state='active'
    JOIN "_LocationToUser" m ON m."A"=l.id AND m."B"=u.id
    JOIN "UserLocationRole" r ON r."userId"=u.id AND r."locationId"=l.id AND r.role='ADMIN'
    JOIN "SmsRelayDevice" d ON d.id=b."deviceId" AND d."locationId"=l.id
    JOIN "WhatsAppWebBridgeSession" w ON w.id=b."sessionId" AND w."locationId"=l.id AND w."egressMode"='device_tunnel'
    LEFT JOIN studio.studio_devices mac ON mac.id::text=b."stoComputerId" AND mac.location_id=l.id
      AND mac.app=l."authRealm"::text AND mac.created_by=u."clerkId" AND mac.revoked_at IS NULL
      AND mac.platform IN ('darwin','macOS') AND mac.token_hash IS NOT NULL
    WHERE b."stoPolicyId" IS NOT NULL AND b."stoEpoch"=b."assignmentEpoch"
      AND b."desiredState"='active' AND b.status <> 'revoked' AND b."gatewayNodeId" IS NOT NULL
      AND (b."stoComputerId" IS NULL OR mac.id IS NOT NULL)
      AND d.paired AND d."tunnelRevokedAt" IS NULL AND d."deviceApiTokenHash" IS NOT NULL
      AND d."tunnelPublicKey" IS NOT NULL AND 'whatsapp_egress'=ANY(d.capabilities)
      AND (l."authRealm"='estio' OR (d.platform='ios' AND 'interactive_sms'=ANY(d.capabilities)))
      AND (b."gatewayNodeId"=${node} OR (mac.token_hash=${macHash} AND mac.app=${realm}))`;
}

const audience = "sto-computer";
function secret() {
  const key = process.env.DEVICE_TUNNEL_JWT_SECRET?.trim();
  if (!key || key.length < 32) throw new Error("Missing gateway key");
  return key;
}

export async function computerHeartbeat(db: Database, tokenHash: string, app: string) {
  const grants = await readRouteGrants(db, null, tokenHash, app);
  const grant = grants.length === 1 ? grants[0] : null;
  if (!grant?.macAvailable || !grant.stoComputerId) return;
  const scope = authorizedScope(grant);
  if (!scope) return;
  const token = jwt.sign({ binding: grant.id, policy: grant.stoPolicyId, computer: grant.stoComputerId,
    node: grant.gatewayNodeId }, secret(), { audience, algorithm: "HS256", jwtid: randomUUID(), expiresIn: 60 });
  return { token, endpoint: scope.gatewayUrl + "/v1/device", policy: grant.stoPolicyId };
}

export function verifyComputer(token: string, node: string) {
  const claims = jwt.verify(token, secret(), { audience, algorithms: ["HS256"] });
  if (typeof claims === "string" || claims.node !== node || !claims.binding || !claims.policy ||
      !claims.computer || !claims.jti || !claims.exp) throw new Error("Invalid STO computer grant");
  return { binding: claims.binding as string, policy: claims.policy as string, computer: claims.computer as string,
    jti: claims.jti, exp: claims.exp };
}
