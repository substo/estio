import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { outreachDecision, stopsOutreach } from "./outreach";

test("channel requests and support can coexist without creating a broad ban", () => {
    for (const [message, channels] of [
        ["Do not text me.", ["sms"]],
        ["Please remove my phone number from your SMS list.", ["sms"]],
        ["Please remove my number from your texting list.", ["sms"]],
        ["Please unsubscribe my account from SMS reminders.", ["sms"]],
        ["Take my number off the WhatsApp list.", ["whatsapp"]],
        ["Please stop emailing me. My account is broken.", ["email"]],
        ["I no longer want to receive emails from you", ["email"]],
        ["Please remove my email from your list", ["email"]],
        ["I don't want any more emails", ["email"]],
        ["I would like to stop receiving your emails", ["email"]],
        ["Don't send me any more e-mails.", ["email"]],
        ["Remove me from your email, SMS and WhatsApp lists.", ["email", "sms", "whatsapp"]],
        ["Stop emailing me, texting me and calling me.", ["email", "sms", "call"]],
        ["Please stop contacting me by SMS, email and phone. My invoice needs correcting.", ["email", "sms", "call"]],
        ["Stop emailing me, you can still call.", ["email"]],
        ["Stop texting me, call tomorrow.", ["sms"]],
        ["Please stop texting me, but call tomorrow", ["sms"]],
        ["Do not message me on WhatsApp", ["whatsapp"]],
        ["Stop emailing or calling me.", ["email", "call"]],
        ["No more phone calls.", ["call"]],
        ["Remove me from your mailing list", ["email"]],
        ["Please take me off your mailing list. I found a place already.", ["email"]],
        ["Please remove me from the email list", ["email"]],
        ["Please unsubscribe me from SMS reminders", ["sms"]],
        ["Could you please opt me out of WhatsApp?", ["whatsapp"]],
        ["I would like to opt out of email alerts", ["email"]],
        ["Please don’t contact me via SMS.", ["sms"]],
    ] as const) {
        const result = outreachDecision(message);
        assert.equal(result.broad, false, message);
        assert.equal(result.review, false, message);
        assert.deepEqual(result.channels, channels, message);
        assert.equal(stopsOutreach(message), true);
    }
});

test("general opt-outs, uncertain intent and a declined quote have distinct effects", () => {
    for (const message of ["STOP", "STOP\nMy account is broken.", "Please stop contacting me. My email is broken.",
        "Please remove me from your list, my email is broken.", "Please unsubscribe me. Can you fix my SMS?",
        "Please unsubscribe me from all marketing communications including emails.",
        "Leave me alone!", "Unsubscribe", "Remove me from your list", "Never message me again"]) {
        assert.equal(outreachDecision(message).broad, true, message);
    }
    assert.equal(outreachDecision("I am not interested.").review, true);
    const quote = "I am not interested in a quote, but can you fix my broken account?";
    assert.equal(stopsOutreach(quote), false);
    assert.equal(outreachDecision(quote).quoteDeclined, true);
    assert.equal(stopsOutreach(quote + " Also, do not call."), true);
    for (const message of ["Cancel tomorrow's viewing", "Can you help me log in?", "Click here to unsubscribe",
        "Reply STOP to opt out", "Please stop by tomorrow.", "Can you quote this?"]) {
        assert.equal(stopsOutreach(message), false, message);
    }
});

test("a reported opt-out in a setup question never overrides a direct stop", () => {
    for (const question of [
        "How do I switch off the scheduled follow-up for a contact who said ‘stop emailing me’?",
        "My customer asked us to stop texting them. How do I set that up in your app?",
    ]) {
        assert.equal(stopsOutreach(question), false);
        assert.deepEqual(outreachDecision(question + " Please stop calling me.").channels, ["call"]);
        assert.ok(outreachDecision("Stop contacting me. " + question).broad);
    }
    for (const direct of [
        "How do I get you to stop texting me?", "I said ‘stop emailing me’.",
        "My customer asked you to stop texting me. How do I report this in your app?",
        "For my account please ‘stop emailing me’.", "A contact said stop emailing me.",
        "I am a customer who said ‘stop emailing me’. How do I disable reminders in your app?",
    ]) assert.ok(stopsOutreach(direct), direct);
});

test("the direct send action rechecks after setup before GHL receives email or SMS", async () => {
    const source = ts.createSourceFile("actions.ts",
        readFileSync("app/(main)/admin/conversations/actions.ts", "utf8"), ts.ScriptTarget.Latest, true);
    const action = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "sendReply")!;
    const code = ts.transpileModule(action.getText(source), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText;
    const location = { id: "team", ghlAccessToken: "fixture" };
    const contact = { id: "contact", ghlContactId: "remote", email: "fixture@example.test", phone: "123" };
    const conversation = { id: "thread", contactId: contact.id, contact };
    class OutreachHoldError extends Error {}
    for (const channel of ["Email", "SMS"]) {
        const actions: Record<string, Function> = {};
        let revoked = false;
        let calls = 0;
        let checks = 0;
        runInNewContext(code, {
            exports: actions, OutreachHoldError,
            getAuthenticatedConversationContext: async () => ({ access: { internalUserId: "actor" }, location }),
            assertCrmActionAllowed: async () => {}, getAuthenticatedLocation: async () => { revoked = true; return location; },
            buildConversationReferenceWhere: () => ({}), buildConversationVisibilityWhere: () => ({}),
            buildAuthorizedConversationReferenceWhere: async () => ({}),
            db: { conversation: { findFirst: async () => conversation } },
            checkSmsPhoneEligibility: async () => ({ status: "eligible" }),
            requireOutreachDelivery: async (target: any) => {
                checks++;
                assert.equal(target.channel, channel);
                assert.equal(target.actorUserId, "actor");
                if (revoked) {
                    assert.equal(target.expectedRemoteId, "remote");
                    throw new OutreachHoldError("held");
                }
            },
            sendMessage: async () => { calls++; },
        });
        const result = await actions.sendReply("thread", "contact", "Hello", channel);
        assert.equal(result.error, "held");
        assert.equal(checks, 2);
        assert.equal(calls, 0);
    }
});

test("GHL logging failures never fall back to delivery", async t => {
    const path = require.resolve("@/lib/ghl/client");
    const previous = require.cache[path];
    t.after(() => { if (previous) require.cache[path] = previous; else delete require.cache[path]; });
    const endpoints: string[] = [];
    require.cache[path] = { loaded: true, exports: { ghlFetch: async (endpoint: string) => {
        endpoints.push(endpoint);
        throw new Error("logging unavailable");
    } } } as NodeModule;
    const { createInboundMessage } = require("@/lib/ghl/conversations");
    await assert.rejects(createInboundMessage("fixture", { type: "Email", contactId: "person", direction: "inbound" }));
    assert.deepEqual(endpoints, ["/conversations/messages/inbound"]);
});
