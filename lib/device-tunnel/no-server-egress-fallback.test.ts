import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { DEVICE_EGRESS_FAILURE_SCENARIOS, planDeviceEgressFailureResponse } from "./multi-node-operations";

test("device-egress operator unbinding cannot activate server egress", async () => {
    const source = await readFile(new URL("../../app/api/admin/whatsapp-egress/bind/route.ts", import.meta.url), "utf8");
    assert.doesNotMatch(source, /egressMode:\s*["']server["']/);
    assert.match(source, /egressMode:\s*["']device_tunnel["']/);
});

test("every multi-node failure remains fail-closed without server fallback", () => {
    for (const scenario of DEVICE_EGRESS_FAILURE_SCENARIOS) {
        assert.equal(planDeviceEgressFailureResponse(scenario).serverEgressFallback, false, scenario);
    }
});

test("STO outbound dispatch cannot switch a Web Bridge send to Cloud API", async () => {
    const source = await readFile(new URL("../whatsapp/outbound-dispatch.ts", import.meta.url), "utf8");
    const webBridgeBranch = source.split('} else if (transport === "web_bridge") {')[1]?.split('} else if (transport === "twilio") {')[0] || "";
    assert.doesNotMatch(webBridgeBranch, /canUseCloudFallback/);
    assert.doesNotMatch(webBridgeBranch, /sendWhatsAppCloud(?:Text|Media|Template)/);
    assert.match(webBridgeBranch, /throw createDeviceEgressOfflineError/);
});

import { checkedBrowserRoute } from "./browser-route";

test("the browser may use direct routing only for a matching explicit server session", () => {
    const direct = { id: "session", sessionId: "bridge", egressMode: "server", tunnelBinding: null };
    const binding = { id: "binding", desiredState: "active", status: "online" };
    const routed = { ...direct, egressMode: "device_tunnel", tunnelBinding: binding };
    assert.equal(checkedBrowserRoute(direct, "bridge", false), null);
    assert.deepEqual(checkedBrowserRoute(routed, "bridge", true), { id: "session", bindingId: "binding" });
    assert.throws(() => checkedBrowserRoute(direct, "bridge", true));
    for (const row of [null, { ...direct, sessionId: "other" }, { ...direct, tunnelBinding: binding },
        { ...routed, tunnelBinding: null }, { ...routed, tunnelBinding: { ...binding, desiredState: "disabled" } },
        { ...routed, tunnelBinding: { ...binding, status: "revoked" } }]) {
        assert.throws(() => checkedBrowserRoute(row, "bridge", false), { code: "DEVICE_EGRESS_OFFLINE" });
    }
});
