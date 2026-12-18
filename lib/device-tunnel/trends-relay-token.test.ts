import assert from "node:assert/strict";
import test from "node:test";
import jwt from "jsonwebtoken";
import { issueDeviceTunnelToken, verifyDeviceTunnelToken } from "./auth";
import { issueTrendsRelayToken, TRENDS_RELAY_TOKEN_TTL_SECONDS, verifyTrendsRelayToken } from "./trends-relay-token";

const env = { DEVICE_TUNNEL_JWT_SECRET: "s".repeat(40) };
const base = { leaseId: "11111111-2222-4333-8444-555555555555", grantVersion: 3, deviceId: "d0000000-0000-4000-8000-000000000011", locationId: "loc-a", app: "estio" as const, protocol: 1 };

test("a relay token carries the lease, the grant version, the Mac and the Location, and lives one minute", () => {
  const claims = verifyTrendsRelayToken(issueTrendsRelayToken(base, env), env);
  assert.deepEqual({ leaseId: claims.leaseId, grantVersion: claims.grantVersion, deviceId: claims.deviceId, locationId: claims.locationId, app: claims.app, protocol: claims.protocol }, base);
  assert.equal(claims.exp - claims.iat, TRENDS_RELAY_TOKEN_TTL_SECONDS);
  assert.ok(claims.jti.length >= 16);
  assert.notEqual(claims.jti, verifyTrendsRelayToken(issueTrendsRelayToken(base, env), env).jti, "every token has its own id");
});

test("another secret, an expired token, a bad scope and a wrong audience or purpose are refused", () => {
  const token = issueTrendsRelayToken(base, env);
  assert.throws(() => verifyTrendsRelayToken(token, { DEVICE_TUNNEL_JWT_SECRET: "t".repeat(40) }));
  assert.throws(() => verifyTrendsRelayToken(token, {}));
  assert.throws(() => issueTrendsRelayToken(base, { DEVICE_TUNNEL_JWT_SECRET: "short" }));
  const expired = jwt.sign({ ...base, purpose: "trends_relay" }, env.DEVICE_TUNNEL_JWT_SECRET, { algorithm: "HS256", audience: "trends-relay-gateway", jwtid: "x".repeat(20), expiresIn: -5 });
  assert.throws(() => verifyTrendsRelayToken(expired, env));
  const noPurpose = jwt.sign({ ...base }, env.DEVICE_TUNNEL_JWT_SECRET, { algorithm: "HS256", audience: "trends-relay-gateway", jwtid: "x".repeat(20), expiresIn: 30 });
  assert.throws(() => verifyTrendsRelayToken(noPurpose, env));
  const longLived = jwt.sign({ ...base, purpose: "trends_relay" }, env.DEVICE_TUNNEL_JWT_SECRET, { algorithm: "HS256", audience: "trends-relay-gateway", jwtid: "x".repeat(20), expiresIn: 3600 });
  assert.throws(() => verifyTrendsRelayToken(longLived, env), /incomplete/);
  const noneAlg = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString("base64url")}.${Buffer.from(JSON.stringify({ ...base, purpose: "trends_relay", aud: "trends-relay-gateway", jti: "a".repeat(20), iat: 1, exp: 9999999999 })).toString("base64url")}.`;
  assert.throws(() => verifyTrendsRelayToken(noneAlg, env));
  for (const bad of [{ ...base, leaseId: "nope" }, { ...base, deviceId: "android-test-0001" }, { ...base, grantVersion: 0 }, { ...base, locationId: "" }, { ...base, app: "tenant" as never }, { ...base, protocol: 0 }]) {
    assert.throws(() => issueTrendsRelayToken(bad, env), /invalid/);
  }
});

test("the Android tunnel token and the relay token cannot stand in for each other", () => {
  const previous = process.env.DEVICE_TUNNEL_JWT_SECRET;
  process.env.DEVICE_TUNNEL_JWT_SECRET = env.DEVICE_TUNNEL_JWT_SECRET;
  try {
    const android = issueDeviceTunnelToken({ nodeId: "n", sessionId: "s", deviceId: "d", locationId: "l", bindingId: "b", assignmentEpoch: 0, credentialVersion: 1 });
    assert.throws(() => verifyTrendsRelayToken(android, env));
    const relay = issueTrendsRelayToken(base, env);
    assert.throws(() => verifyDeviceTunnelToken(relay));
  } finally {
    if (previous === undefined) delete process.env.DEVICE_TUNNEL_JWT_SECRET; else process.env.DEVICE_TUNNEL_JWT_SECRET = previous;
  }
});
