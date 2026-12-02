import assert from "node:assert/strict";
import test from "node:test";
import { checkoutAvailability, nextCheckoutAllowlist } from "./knowledge-checkouts-policy";

test("allowing needs a discovered candidate, keeps reported entries and caps at 20", () => {
  const base = { config: ["/a"], reported: ["/a", "/manual"], candidates: ["/new"] };
  assert.deepEqual(nextCheckoutAllowlist({ ...base, change: { allow: "/new" } }), { ok: true, paths: ["/a", "/manual", "/new"] });
  assert.equal(nextCheckoutAllowlist({ ...base, change: { allow: "/etc" } }).ok, false);
  assert.deepEqual(nextCheckoutAllowlist({ ...base, change: { allow: "/a" } }), { ok: true, paths: ["/a", "/manual"] });
  assert.deepEqual(nextCheckoutAllowlist({ ...base, change: { remove: "/manual" } }), { ok: true, paths: ["/a"] });
  const full = Array.from({ length: 20 }, (_, i) => `/p${i}`);
  assert.equal(nextCheckoutAllowlist({ config: full, reported: [], candidates: ["/new"], change: { allow: "/new" } }).ok, false);
});

test("availability explains the empty states", () => {
  assert.equal(checkoutAvailability(null), "no_mac");
  assert.equal(checkoutAvailability({ online: false, manageVersion: true }), "offline");
  assert.equal(checkoutAvailability({ online: true, manageVersion: false }), "update_needed");
  assert.equal(checkoutAvailability({ online: true, manageVersion: true }), "ready");
});
