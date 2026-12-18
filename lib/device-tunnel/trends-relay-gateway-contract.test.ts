/**
 * Source contract for the gateway wiring (subtask 3). The gateway script starts a server on import, so it cannot be imported in a
 * test. These checks read it and pin the properties that keep WhatsApp and the Studio YouTube listener unchanged.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("../../scripts/device-tunnel-gateway.ts", import.meta.url), "utf8");
const at = (needle: string) => { const index = source.indexOf(needle); assert.ok(index >= 0, `missing: ${needle}`); return index; };

test("Trends frames are handled before any WhatsApp stream or send-proof code runs", () => {
  const trends = at("trendsRelays.handleFrame(device.trendsRoute");
  assert.ok(trends < at("device.streams.has(streamId)"), "handleFrame precedes the WhatsApp stream map lookup");
  assert.ok(trends < at('frame.type === "open_result"'), "handleFrame precedes the WhatsApp open_result handler");
  assert.match(source.slice(trends - 10, trends + 140), /\) return;/);
});

test("the WhatsApp allowlist, the Studio YouTube listener and its caps are unchanged", () => {
  assert.match(source, /mode === "studio" \? isAllowedStudioEgressTarget\(host, port\) : isAllowedTunnelTarget\(\{ host, port, allowedSuffixes: ALLOWED_SUFFIXES \}\)/);
  assert.match(source, /createSocksProxy\(device, "studio"\)/);
  assert.match(source, /deviceBase\.studioStreamIds\.size >= STUDIO_EGRESS_MAX_STREAMS/);
  assert.doesNotMatch(source, /createSocksProxy\([^)]*"trends"/, "the Trends listener is its own module, not a mode of the WhatsApp proxy");
});

test("a lost Android route or Mac route ends the Trends listener, and a drain closes them all", () => {
  assert.match(source, /void trendsRelays\.routeLost\(device\.trendsRoute, isCurrentConnection \? "route_lost" : "route_changed"\)/);
  assert.match(source, /void trendsRelays\.routeLost\(route, "route_lost"\)/);
  assert.match(source, /trendsRelays\.closeAll\("gateway_draining"\)/);
});

test("the relay endpoints need the internal secret, and the Mac socket needs a single-use token", () => {
  for (const path of ['"/trends/relay/open"', '"/trends/relay/close"']) {
    const start = at(`url.pathname === ${path}`);
    assert.match(source.slice(start, start + 600), /isInternalAuthorized\(req\)\) return json\(res, 401/, path);
  }
  const status = at("relayStatusMatch && req.method");
  assert.match(source.slice(status, status + 200), /isInternalAuthorized/);
  const mac = at("async function acceptMacRelay");
  const body = source.slice(mac, mac + 900);
  assert.match(body, /verifyTrendsRelayToken/);
  assert.match(body, /consumedTunnelJtis\.consume\(claims\.jti/);
  assert.match(body, /\.verify\(\{/, "the SQL fence is checked before the socket is accepted");
});

test("the Trends listener binds loopback only and never uses the WhatsApp counters", () => {
  const lib = readFileSync(new URL("./trends-relay.ts", import.meta.url), "utf8");
  assert.match(lib, /listen\(0, "127\.0\.0\.1"/);
  assert.doesNotMatch(lib, /sendProof|send_proof|streamAttempts|streamSuccess|stream-health/i);
  assert.doesNotMatch(lib.replace(/\/\*[\s\S]*?\*\//g, ""), /createConnection|[^.\w]connect\(|net\.connect|from "node:dns"/, "the gateway never connects anywhere itself");
});
