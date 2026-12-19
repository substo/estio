/** The Android app embeds the Trends relay rules in Kotlin. This test fails when they drift from the TypeScript source of truth. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PLATFORM_DESTINATIONS } from "../studio/trends/devices/policy";
import { MIN_ANDROID_TRENDS_RELAY_VERSION, RELAY_LIMITS, TRENDS_RELAY_LISTENER_TAG, TRENDS_RELAY_PROTOCOL_VERSION, versionAtLeast } from "../studio/trends/devices/relay-policy";

const root = new URL("../../SIMRelay/simrelay-android/", import.meta.url);
const kotlin = readFileSync(new URL("app/src/main/java/com/estio/simrelay/TrendsRelayPolicy.kt", root), "utf8");
const client = readFileSync(new URL("app/src/main/java/com/estio/simrelay/DeviceTunnelClient.kt", root), "utf8");
const gradle = readFileSync(new URL("gradle.properties", root), "utf8");

test("the Kotlin platform lists equal PLATFORM_DESTINATIONS, in order", () => {
  const block = kotlin.slice(kotlin.indexOf("val PLATFORM_DESTINATIONS"), kotlin.indexOf("private val BLOCKED_NAME"));
  const parsed: Record<string, string[]> = {};
  for (const match of block.matchAll(/"(\w+)" to listOf\(([^)]*)\)/g)) parsed[match[1]] = [...match[2].matchAll(/"([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(parsed, { ...PLATFORM_DESTINATIONS });
});

test("the Kotlin protocol, tag, stream and byte caps equal the server's", () => {
  const num = (name: string) => Number(kotlin.match(new RegExp(`const val ${name} = ([0-9L_ *]+)`))![1].replace(/L/g, "").replace(/_/g, "").split("*").map(Number).reduce((a, b) => a * b, 1));
  assert.equal(num("PROTOCOL_VERSION"), TRENDS_RELAY_PROTOCOL_VERSION);
  assert.equal(num("MAX_STREAMS"), RELAY_LIMITS.maxStreams);
  assert.equal(num("HARD_STREAM_BYTES"), RELAY_LIMITS.hardStreamBytes);
  assert.equal(kotlin.match(/LISTENER_TAG = "(\w+)"/)![1], TRENDS_RELAY_LISTENER_TAG);
});

test("the Android app version meets the server's minimum, and the client reports the capability", () => {
  const name = gradle.match(/^SIMRELAY_VERSION_NAME=(.+)$/m)![1].trim();
  const code = Number(gradle.match(/^SIMRELAY_VERSION_CODE=(\d+)$/m)![1]);
  assert.equal(versionAtLeast(name, MIN_ANDROID_TRENDS_RELAY_VERSION), true, `app ${name} vs minimum ${MIN_ANDROID_TRENDS_RELAY_VERSION}`);
  assert.ok(code >= 2, "the version code was bumped for the relay");
  assert.match(client, /put\("trendsRelay", JSONObject\(\)\.put\("protocolVersion", TrendsRelayPolicy\.PROTOCOL_VERSION\)\)/);
});

test("the WhatsApp list in the Android client is unchanged and Trends is opt-in by tag", () => {
  assert.match(client, /listOf\("whatsapp\.com", "whatsapp\.net", "fbcdn\.net"\)/);
  assert.match(client, /else -> isAllowedHost\(host\) && port == 443 && sockets\.size < 64/);
  assert.match(client, /listener\.isNotEmpty\(\) && !trends -> false/);
  assert.match(client, /trends -> TrendsRelayPolicy\.hostIssue\(platform, host, port\) == null/);
});
