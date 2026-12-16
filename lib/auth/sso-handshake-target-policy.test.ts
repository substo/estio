import assert from "node:assert/strict";
import test from "node:test";
import { parseSsoHandshakeTarget } from "./sso-handshake-target-policy";

test("accepts a plain https satellite domain URL", () => {
  const url = parseSsoHandshakeTarget("https://www.example-agency.com/properties?page=2");
  assert.equal(url?.origin, "https://www.example-agency.com");
  assert.equal(url?.pathname, "/properties");
});

test("rejects values that are not absolute URLs", () => {
  for (const raw of ["", "/admin", "//attacker.example/", "attacker.example", "not a url"]) {
    assert.equal(parseSsoHandshakeTarget(raw), null, raw);
  }
});

test("rejects protocols other than https", () => {
  for (const raw of ["http://example-agency.com/", "javascript:alert(1)", "data:text/html,x", "ftp://example-agency.com/"]) {
    assert.equal(parseSsoHandshakeTarget(raw), null, raw);
  }
});

test("rejects credentials and non-default ports", () => {
  assert.equal(parseSsoHandshakeTarget("https://user@example-agency.com/"), null);
  assert.equal(parseSsoHandshakeTarget("https://user:pass@example-agency.com/"), null);
  assert.equal(parseSsoHandshakeTarget("https://example-agency.com:8443/"), null);
  assert.equal(parseSsoHandshakeTarget("https://example-agency.com:443/")?.hostname, "example-agency.com");
});

test("rejects the primary domain in every spelling", () => {
  for (const raw of [
    "https://estio.co/",
    "https://www.estio.co/x",
    "https://ESTIO.CO/",
    "https://estio.co./",
    "https://www.estio.co./",
  ]) {
    assert.equal(parseSsoHandshakeTarget(raw), null, raw);
  }
});

test("does not treat look-alike hosts as the primary domain", () => {
  assert.equal(parseSsoHandshakeTarget("https://estio.co.example.com/")?.hostname, "estio.co.example.com");
});
