import test from "node:test";
import assert from "node:assert/strict";
import { getSortedRoutes } from "next/dist/shared/lib/router/utils/sorted-routes";
import { existsSync } from "node:fs";
import { signupScreen, isEstioPublicSiteRequest } from "./estio-public-site-policy";
import { classifySubstoRoute, substoPlatformSiteRewrite } from "./host-routing-policy";
import { redirectSource, validateLocalRedirectTarget } from "../website-redirects/policy";

test("exact recovery screens and Clerk paths stay outside both sites and redirects", () => {
  assert.deepEqual(
    getSortedRoutes(["/sign-up/[[...sign-up]]", "/sign-up/reply", "/sign-up/status", "/sign-up/unsubscribe"]),
    ["/sign-up/reply", "/sign-up/status", "/sign-up/unsubscribe", "/sign-up/[[...sign-up]]"],
  );
  for (const path of [
    "/sign-up/status",
    "/sign-up/reply",
    "/sign-up/unsubscribe",
    "/sign-up/unsubscribe/extra",
    "/sign-up",
    "/sign-up/verify-email-address",
    "/sign-up/status/extra",
    "/sign-up/reply-other",
  ]) {
    const expected =
      path === "/sign-up/status" ? "status" : path === "/sign-up/reply" ? "reply" :
        path === "/sign-up/unsubscribe" ? "unsubscribe" : null;
    if (expected) assert.ok(existsSync("app/(main)/(auth)" + path + "/page.tsx"));
    for (const normalized of [path, path + "/"]) {
      assert.equal(signupScreen(normalized), expected);
      assert.equal(classifySubstoRoute(normalized), "auth");
      for (const method of ["GET", "HEAD", "POST"]) {
        assert.equal(isEstioPublicSiteRequest(method, normalized), false);
        assert.equal(substoPlatformSiteRewrite(method, normalized), null);
      }
      for (const realm of ["estio", "substo"] as const)
        assert.equal(redirectSource(normalized, realm), null);
      assert.throws(() => validateLocalRedirectTarget(normalized, new Set()));
    }
  }
  assert.equal(signupScreen("/sign-up-old/status"), null);
  assert.equal(isEstioPublicSiteRequest("GET", "/support"), true);
});
