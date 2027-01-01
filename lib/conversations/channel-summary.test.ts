import assert from "node:assert/strict";
import test from "node:test";

import {
    deriveComposerInitialChannel,
    deriveConversationDisplayChannel,
    getConversationDisplayChannelLabel,
} from "./channel-summary";

test("deriveConversationDisplayChannel maps WhatsApp messages", () => {
    assert.equal(deriveConversationDisplayChannel({
        lastMessageType: "TYPE_WHATSAPP",
        type: "TYPE_SMS",
        lastMessageSource: null,
    }), "WhatsApp");
});

test("deriveConversationDisplayChannel maps email messages", () => {
    assert.equal(deriveConversationDisplayChannel({
        lastMessageType: "TYPE_EMAIL",
        type: "TYPE_SMS",
        lastMessageSource: null,
    }), "Email");
});

test("deriveConversationDisplayChannel maps SMS relay source to Device SMS", () => {
    const channel = deriveConversationDisplayChannel({
        lastMessageType: "TYPE_SMS",
        type: "TYPE_SMS",
        lastMessageSource: "sms_relay",
    });

    assert.equal(channel, "SMS_RELAY");
    assert.equal(getConversationDisplayChannelLabel(channel), "Device SMS");
});

test("deriveConversationDisplayChannel maps native SMS sources to SMS", () => {
    assert.equal(deriveConversationDisplayChannel({
        lastMessageType: "TYPE_SMS",
        type: "TYPE_SMS",
        lastMessageSource: "ghl",
    }), "SMS");

    assert.equal(deriveConversationDisplayChannel({
        lastMessageType: "TYPE_SMS",
        type: "TYPE_SMS",
        lastMessageSource: null,
    }), "SMS");
});

test("deriveConversationDisplayChannel falls back to conversation type", () => {
    assert.equal(deriveConversationDisplayChannel({
        lastMessageType: undefined,
        type: "TYPE_EMAIL",
        lastMessageSource: null,
    }), "Email");
});

test("deriveConversationDisplayChannel maps internal notes to Note", () => {
    const channel = deriveConversationDisplayChannel({
        lastMessageType: "TYPE_NOTE",
        type: "TYPE_SMS",
        lastMessageSource: null,
    });

    assert.equal(channel, "Note");
    assert.equal(getConversationDisplayChannelLabel(channel), "Note");
    assert.equal(deriveComposerInitialChannel({
        lastMessageType: "TYPE_NOTE",
        type: "TYPE_SMS",
        lastMessageSource: null,
    }), "SMS");
});

test("deriveComposerInitialChannel can default to SMS relay when enabled", () => {
    const conversation = {
        lastMessageType: "TYPE_SMS",
        type: "TYPE_SMS",
        lastMessageSource: "sms_relay",
    };

    assert.equal(deriveComposerInitialChannel(conversation, { smsRelayEnabled: true }), "SMS_RELAY");
    assert.equal(deriveComposerInitialChannel(conversation, { smsRelayEnabled: false }), "SMS");
});

test("an iPhone reply keeps the next draft on the device channel", () => {
    assert.equal(deriveComposerInitialChannel({ type: "TYPE_SMS", lastMessageType: "TYPE_SMS", lastMessageSource: "sms_relay_iphone" },
        { smsRelayEnabled: true }), "SMS_RELAY");
});
