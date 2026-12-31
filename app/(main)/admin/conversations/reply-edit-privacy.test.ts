import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { NextRequest } from "next/server";

test("sending through the conversation action never records the edit as feedback", () => {
    const source = readFileSync(require.resolve("./actions"), "utf8");
    assert.equal(source.match(/record(?:SendAgent|Agent)Feedback|options\?\.agentFeedback|\.agentFeedback\.create/g), null);
});

test("a legacy SMS client cannot save the original draft and sent reply as training feedback", async t => {
    function stub(path: string, exports: object) {
        const key = require.resolve(path);
        const previous = require.cache[key];
        require.cache[key] = { exports, loaded: true } as NodeModule;
        t.after(() => { if (previous) require.cache[key] = previous; else delete require.cache[key]; });
    }
    const writes: unknown[] = [];
    const sends: unknown[] = [];
    stub("@/lib/auth/location-context", { getLocationContext: async () => ({ id: "team" }) });
    stub("@/lib/contacts/active-location-access", { getActiveContactsAccess: async () => ({ internalUserId: "member" }) });
    stub("@/lib/db", { __esModule: true, default: {
        conversation: { findFirst: async () => ({ id: "chat", contactId: "person" }) },
        contact: { findFirst: async () => ({ id: "person" }) },
        agentFeedback: { create: async (input: unknown) => { writes.push(input); } },
    } });
    stub("@/lib/sms-relay/send", { sendSmsRelayMessage: async (input: unknown) => {
        sends.push(input);
        return { success: true };
    } });
    const { POST } = require("@/app/api/sms-relay/send/route") as typeof import("@/app/api/sms-relay/send/route");
    const result = await POST(new NextRequest("https://fixture.invalid/api/sms-relay/send", {
        method: "POST",
        body: JSON.stringify({ conversationId: "chat", contactId: "person", messageBody: "I will check on Monday.",
            agentFeedback: { aiOutput: "All booked!", humanOutput: "I will check on Monday." } }),
    }));
    assert.equal(result.status, 200);
    assert.equal(sends.length, 1);
    assert.doesNotMatch(JSON.stringify(sends), /All booked|agentFeedback/);
    assert.equal(writes.length, 0);
});
