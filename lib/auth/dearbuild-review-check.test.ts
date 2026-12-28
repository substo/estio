import assert from "node:assert/strict";
import test from "node:test";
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

function modes(settings: NodeJS.ProcessEnv) {
  const prior = process.env;
  try {
    process.env = { ...settings };
    return [closedReviewCheckOnly(), ownerReviewEnabled(), reviewEnabled()];
  } finally {
    process.env = prior;
  }
}

test("only the owner's complete production check configuration admits a closed probe", () => {
  assert.deepEqual(modes(config), [true, false, false]);
  for (const key of Object.keys(config)) {
    const partial: NodeJS.ProcessEnv = { ...config };
    delete partial[key];
    assert.deepEqual(modes(partial), [false, false, false], key);
  }
});

test("capture secrets, conflicting flags and malformed modes cannot authorize a session", () => {
  for (const [key, value] of Object.entries(active))
    assert.deepEqual(modes({ ...config, [key]: value }), [false, false, false], key);
  for (const mode of ["", "false", "0", "1", "unknown"])
    assert.deepEqual(modes({ ...config, ...active, DEARBUILD_REVIEW_CHECK_ONLY: mode }), [false, false, false]);
  const normal: NodeJS.ProcessEnv = { ...config, ...active };
  delete normal.DEARBUILD_REVIEW_CHECK_ONLY;
  assert.deepEqual(modes(normal), [false, true, true]);
});
