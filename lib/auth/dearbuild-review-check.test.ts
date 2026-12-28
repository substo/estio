import assert from "node:assert/strict";
import test from "node:test";
import { isReviewLoopback } from "./review-loopback";
import { closedReviewCheckOnly, ownerReviewEnabled, reviewEnabled } from "./dearbuild-review-http";

const config = {
  DEARBUILD_OWNER_LOOKUP_ONLY: "1",
  DEARBUILD_REVIEW_ENVIRONMENT: "production",
  DEARBUILD_REPORTED_SELECTION_ENABLED: "1",
  DEARBUILD_REVIEW_CHECK_ONLY: "1",
};
const active = {
  DEARBUILD_REVIEW_ENABLED: "1",
  DEARBUILD_OWNER_REPORTED_ENABLED: "1",
  DEARBUILD_OWNER_HISTORY_ENABLED: "1",
  DEARBUILD_REPORTED_LAUNCH_KEY: "a".repeat(64),
};

function modes(settings: Record<string, string>) {
  const prior = process.env;
  try {
    process.env = { ...settings, NODE_ENV: "production" };
    return [closedReviewCheckOnly(), ownerReviewEnabled(), reviewEnabled()];
  } finally {
    process.env = prior;
  }
}

test("only the owner's complete production check configuration admits a closed probe", () => {
  assert.deepEqual(modes(config), [true, false, false]);
  for (const key of Object.keys(config)) {
    const partial: Record<string, string> = { ...config };
    delete partial[key];
    assert.deepEqual(modes(partial), [false, false, false], key);
  }
});

test("capture secrets, conflicting flags and malformed modes cannot authorize a session", () => {
  for (const [key, value] of Object.entries(active))
    assert.deepEqual(modes({ ...config, [key]: value }), [false, false, false], key);
  for (const mode of ["", "false", "0", "1", "unknown"])
    assert.deepEqual(modes({ ...config, ...active, DEARBUILD_REVIEW_CHECK_ONLY: mode }), [false, false, false]);
  const normal: Record<string, string> = { ...config, ...active };
  delete normal.DEARBUILD_REVIEW_CHECK_ONLY;
  assert.deepEqual(modes(normal), [false, true, true]);
});

test("Review accepts the exact IPv4 loopback pair on both listener types", () => {
  for (const address of ["127.0.0.1", "::ffff:127.0.0.1"]) {
    assert.equal(isReviewLoopback({ localAddress: address, remoteAddress: address }), true);
    for (const other of [undefined, "::1", "127.0.0.2", "::ffff:127.0.0.2", "::ffff:192.0.2.1", "0.0.0.0"]) {
      assert.equal(isReviewLoopback({ localAddress: address, remoteAddress: other }), false);
      assert.equal(isReviewLoopback({ localAddress: other, remoteAddress: address }), false);
      assert.equal(isReviewLoopback({ localAddress: other, remoteAddress: other }), false);
    }
  }
  assert.equal(isReviewLoopback({ localAddress: "127.0.0.1", remoteAddress: "::ffff:127.0.0.1" }), false);
});
