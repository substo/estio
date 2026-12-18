import assert from "node:assert/strict";
import test from "node:test";
import { TrendsConnectorError } from "../connectors";
import { TrendsFetchError, parseRetryAfter } from "../http/read-only-fetch";
import {
  MonitorAdapterError, MonitorRunError, PAUSE_REASONS, classifyMonitorError, defaultRateLimitWait, failRunArgs, secondsToPacificMidnight,
} from "./errors";

const NOW = new Date("2026-12-18T12:00:00.000Z");
const fe = (...args: ConstructorParameters<typeof TrendsFetchError>) => new TrendsFetchError(...args);

test("Retry-After: seconds, an HTTP date, clamped to a day; anything else is null", () => {
  assert.equal(parseRetryAfter("120"), 120);
  assert.equal(parseRetryAfter(" 7 "), 7);
  assert.equal(parseRetryAfter("999999999"), 86_400);
  assert.equal(parseRetryAfter("Fri, 18 Dec 2026 12:05:00 GMT", NOW.getTime()), 300);
  assert.equal(parseRetryAfter("Fri, 18 Dec 2026 11:00:00 GMT", NOW.getTime()), 0, "a date in the past waits 0");
  assert.equal(parseRetryAfter("-5"), null);
  assert.equal(parseRetryAfter("soon"), null);
  assert.equal(parseRetryAfter(null), null);
  assert.equal(parseRetryAfter("x".repeat(200)), null);
});

test("the mapping table: code, retry, wait and pause reason", () => {
  const rows: Array<[string, TrendsFetchError, { code: string; retryable: boolean; retryAfterSeconds: number | null; pauseReason: string | null }]> = [
    ["rate limit with Retry-After", fe("rate_limited", 429, 4, null, 120), { code: "rate_limited", retryable: true, retryAfterSeconds: 120, pauseReason: null }],
    ["Retry-After under the SQL floor is raised to 60 s", fe("rate_limited", 429, null, null, 5), { code: "rate_limited", retryable: true, retryAfterSeconds: 60, pauseReason: null }],
    ["Meta code 4 without a header: a rolling hour", fe("rate_limited", 400, 4), { code: "rate_limited", retryable: true, retryAfterSeconds: 3600, pauseReason: null }],
    ["Meta code 613", fe("rate_limited", 400, 613), { code: "rate_limited", retryable: true, retryAfterSeconds: 3600, pauseReason: null }],
    ["auth", fe("auth_invalid", 401, 190), { code: "auth", retryable: false, retryAfterSeconds: null, pauseReason: PAUSE_REASONS.connection }],
    ["permission", fe("permission_denied", 403, 10), { code: "permission", retryable: false, retryAfterSeconds: null, pauseReason: PAUSE_REASONS.permission }],
    ["not found", fe("not_found", 404), { code: "not_found", retryable: false, retryAfterSeconds: null, pauseReason: null }],
    ["provider 5xx", fe("unavailable", 503), { code: "transient", retryable: true, retryAfterSeconds: null, pauseReason: null }],
    ["provider 5xx with Retry-After", fe("unavailable", 503, null, null, 90), { code: "transient", retryable: true, retryAfterSeconds: 90, pauseReason: null }],
    ["network failure (no status)", fe("unavailable"), { code: "transient", retryable: true, retryAfterSeconds: null, pauseReason: null }],
    ["a 400 is our request, not the provider's outage", fe("unavailable", 400, 100), { code: "invalid", retryable: false, retryAfterSeconds: null, pauseReason: null }],
    ["malformed body on a 200", fe("invalid_response", 200), { code: "invalid", retryable: false, retryAfterSeconds: null, pauseReason: null }],
    ["unusable body on a 502", fe("invalid_response", 502), { code: "transient", retryable: true, retryAfterSeconds: null, pauseReason: null }],
    ["blocked before sending", fe("blocked_request"), { code: "invalid", retryable: false, retryAfterSeconds: null, pauseReason: null }],
  ];
  for (const [name, error, expected] of rows) {
    const f = classifyMonitorError(error, { platform: "instagram", calls: 2, now: NOW });
    assert.equal(f.code, expected.code, name);
    assert.equal(f.retryable, expected.retryable, name);
    assert.equal(f.retryAfterSeconds, expected.retryAfterSeconds, name);
    assert.equal(f.pauseReason, expected.pauseReason, name);
    assert.equal(f.calls, 2, name);
  }
});

test("provider defaults for a rate limit without Retry-After", () => {
  assert.equal(defaultRateLimitWait("tiktok", fe("rate_limited", 429, "rate_limit_exceeded"), NOW), 60);
  assert.equal(defaultRateLimitWait("facebook", fe("rate_limited", 429, 17), NOW), 3600);
  // 12:00 UTC on 18 Dec is 04:00 in Los Angeles: 20 hours to the next Pacific midnight.
  assert.equal(secondsToPacificMidnight(NOW), 20 * 3600);
  assert.equal(defaultRateLimitWait("youtube", fe("rate_limited", 403, "quotaExceeded"), NOW), 20 * 3600);
  assert.equal(defaultRateLimitWait("youtube", fe("rate_limited", 403, "rateLimitExceeded"), NOW), 60);
  const last = new Date("2026-12-19T07:59:59.000Z"); // 23:59:59 Pacific
  assert.equal(secondsToPacificMidnight(last), 60, "never below the SQL floor");
});

test("an API key that is rejected pauses with credential_invalid, not a reconnect request", () => {
  assert.equal(classifyMonitorError(fe("auth_invalid", 400, "keyInvalid"), { platform: "youtube", credential: "api_key" }).pauseReason, PAUSE_REASONS.apiKey);
});

test("connector and adapter errors", () => {
  assert.deepEqual(
    [classifyMonitorError(new TrendsConnectorError("grant_invalid")).code, classifyMonitorError(new TrendsConnectorError("unsupported_operation")).code, classifyMonitorError(new TrendsConnectorError("invalid_input")).code],
    ["invalid", "invalid", "invalid"]);
  const missing = classifyMonitorError(new TrendsConnectorError("missing_credential"));
  assert.deepEqual([missing.code, missing.retryable, missing.pauseReason], ["auth", false, PAUSE_REASONS.credentialMissing]);
  const scope = classifyMonitorError(new MonitorAdapterError("scope_refused"));
  assert.deepEqual([scope.code, scope.retryable, scope.pauseReason], ["permission", false, PAUSE_REASONS.scope]);
  for (const code of ["grant_mismatch", "missing_input", "invalid_page"] as const) assert.equal(classifyMonitorError(new MonitorAdapterError(code)).code, "invalid");
  assert.equal(classifyMonitorError(new Error("anything else")).code, "invalid");
  assert.equal(classifyMonitorError("a string").code, "invalid");
});

test("a failure keeps the highest call count and survives being re-classified", () => {
  const first = classifyMonitorError(fe("rate_limited", 429, null, null, 100), { calls: 3 });
  const again = classifyMonitorError(new MonitorRunError(first), { calls: 1 });
  assert.deepEqual(again, first);
  assert.equal(classifyMonitorError(new MonitorRunError(first), { calls: 5 }).calls, 5);
});

test("pause reasons match the SQL pattern and fail_run arguments use its names", () => {
  for (const reason of Object.values(PAUSE_REASONS)) assert.match(reason, /^[a-z][a-z0-9_]{0,63}$/);
  const args = failRunArgs(classifyMonitorError(fe("auth_invalid", 401), { calls: 1 }));
  assert.deepEqual(args, { p_code: "auth", p_retryable: false, p_retry_after_seconds: null, p_calls: 1, p_pause_reason: "connection_needs_reconnect" });
});

test("a failure never carries provider text, tokens, urls or ids", () => {
  const dirty = fe("rate_limited", 429, 4);
  Object.assign(dirty, { message: "Request for ACCOUNT_12345 failed with TOKEN_SECRET at https://graph.facebook.com/x" });
  for (const error of [dirty, new Error("TOKEN_SECRET ACCOUNT_12345"), new TrendsConnectorError("grant_invalid")]) {
    const text = JSON.stringify(classifyMonitorError(error, { platform: "instagram" })) + new MonitorRunError(classifyMonitorError(error)).message;
    assert.ok(!/TOKEN_SECRET|ACCOUNT_12345|graph\.facebook\.com/.test(text));
  }
});
