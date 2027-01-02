import assert from "node:assert/strict";
import test from "node:test";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Conversation } from "@/lib/ghl/conversations";

// Replace the server boundary before loading the client hooks. No provider or database is needed.
require.cache[require.resolve("../reply-learning-actions")] = { exports: {} } as NodeModule;
const actions = require.resolve("../actions");
require.cache[actions] = { exports: {} } as NodeModule;
Object.assign(globalThis, { React: require("react") });
let textarea: ComponentProps<"textarea">;
let copy: ComponentProps<"button">;
let approval: ComponentProps<"button">;
const fieldPath = require.resolve("@/components/ui/textarea");
const buttonPath = require.resolve("@/components/ui/button");
const { Button } = require(buttonPath);
require.cache[fieldPath] = { exports: {
    Textarea(props: ComponentProps<"textarea">) {
        textarea = props;
        return createElement("textarea", props);
    },
} } as NodeModule;
require.cache[buttonPath]!.exports = {
    ...require.cache[buttonPath]!.exports,
    Button(props: ComponentProps<"button">) {
        if (props.children === "Copy reply") copy = props;
        if (props.children === "Request SMS approval") approval = props;
        return createElement(Button, props);
    },
};
const { CrmRealmProvider } = require("../../_components/crm-realm") as typeof import("../../_components/crm-realm");
const { ConversationComposer } = require("./conversation-composer") as typeof import("./conversation-composer");

test("Substo preserves a manual reply even with a reachable WhatsApp contact and delivery handlers", async () => {
    const sent: string[] = [];
    const copied: string[] = [];
    let clears = 0;
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
        writeText: async (text: string) => { copied.push(text); },
    } });
    const render = (value: "estio" | "substo", draft = "Synthetic reply") =>
        renderToStaticMarkup(createElement(CrmRealmProvider, { value },
            createElement(ConversationComposer, {
                conversation: { id: "synthetic", type: "WhatsApp", lastMessageType: "TYPE_WHATSAPP",
                    lastMessageChannel: "WhatsApp", lastMessageId: "inbound", contactPhone: "+12025550123" } as Conversation,
                draft, onDraftChange() {}, onDraftClear() { clears++; },
                onSendMessage: (body) => { sent.push(body); }, onAddActivityEntry: async () => {},
                onScheduleMessage() {}, onSendMedia: async () => {}, onGenerateDraft: async () => null,
                translationWriteEnabled: true, onPreviewTranslatedReply: async () => ({ success: true }),
            })));
    const shortcut = (key: "metaKey" | "ctrlKey") => textarea.onKeyDown!({
        key: "Enter", [key]: true, preventDefault() {},
    } as unknown as React.KeyboardEvent<HTMLTextAreaElement>);

    const html = render("substo");
    assert.match(html, /Copy reply/);
    assert.match(html, /Synthetic reply/);
    assert.match(html, /Note/);
    assert.match(html, /Preview/);
    assert.doesNotMatch(html, /Send message|type="file"|Start WhatsApp call|Send media|Send replies in|Schedule message/);
    shortcut("metaKey");
    shortcut("ctrlKey");
    copy.onClick!({} as React.MouseEvent<HTMLButtonElement>);
    await Promise.resolve();
    assert.deepEqual(copied, ["Synthetic reply"]);
    assert.deepEqual(sent, []);
    assert.equal(clears, 0);
    render("substo", " ");
    assert.equal(copy.disabled, true);
    assert.match(render("estio"), /Start WhatsApp call/);
    shortcut("ctrlKey");
    await Promise.resolve();
    assert.deepEqual(sent, ["Synthetic reply"]);
});

test("the composer shortcut submits the displayed iPhone ID and cannot schedule it", async () => {
    const { availableChannel, createDefaultChannelCapabilities } = require("@/lib/conversations/channel-capabilities");
    const capabilities = createDefaultChannelCapabilities();
    capabilities.WhatsApp = availableChannel();
    capabilities.SMS_RELAY = { ...availableChannel("iPhone SMS · Test line"), carrierDeviceId: "phone-123" };
    const sent: unknown[] = [];
    const render = () => renderToStaticMarkup(createElement(CrmRealmProvider, { value: "estio" },
        createElement(ConversationComposer, {
            conversation: { id: "conv", lastMessageType: "TYPE_SMS", lastMessageSource: "sms_relay_iphone",
                contactPhone: "+12025550123" } as Conversation,
            draft: "Hello", smsRelayEnabled: true, onDraftChange() {}, onDraftClear() {},
            onSendMessage: (...args) => { sent.push(args); }, onScheduleMessage() {},
        })));
    const shortcut = () => textarea.onKeyDown!({
        key: "Enter", metaKey: true, preventDefault() {},
    } as unknown as React.KeyboardEvent<HTMLTextAreaElement>);
    render();
    shortcut();
    assert.deepEqual(sent, []);
    const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    try {
        Object.defineProperty(globalThis, "window", { configurable: true, value: {
            sessionStorage: { getItem: () => JSON.stringify({ savedAt: Date.now(), capabilities }) },
        } });
        const html = render();
        assert.doesNotMatch(html, /Schedule message/);
        shortcut();
        await Promise.resolve();
        assert.deepEqual(sent, [["Hello", "SMS_RELAY", { carrierDeviceId: "phone-123" }]]);
    } finally {
        if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
        else Reflect.deleteProperty(globalThis, "window");
    }
});

test("Substo requires an explicit approval click and never enables general send controls", async () => {
    const { availableChannel, createDefaultChannelCapabilities } = require("@/lib/conversations/channel-capabilities");
    const capabilities = createDefaultChannelCapabilities();
    capabilities.WhatsApp = availableChannel();
    capabilities.SMS_RELAY = { ...availableChannel("Approve on iPhone · Fixture"), approvalDeviceId: "phone" };
    const sent: unknown[] = [];
    const render = (enabled: boolean) => renderToStaticMarkup(createElement(CrmRealmProvider, { value: "substo" },
        createElement(ConversationComposer, {
            conversation: { id: "conv", lastMessageType: "TYPE_WHATSAPP", contactPhone: "+12025550123" } as Conversation,
            draft: "Review this", smsRelayEnabled: enabled, onDraftChange() {}, onDraftClear() {},
            onSendMessage: (...args) => { sent.push(args); }, onScheduleMessage() {},
        })));
    const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    try {
        Object.defineProperty(globalThis, "window", { configurable: true, value: {
            sessionStorage: { getItem: () => JSON.stringify({ savedAt: Date.now(), capabilities }) },
        } });
        assert.doesNotMatch(render(false), /Request SMS approval/);
        const html = render(true);
        assert.match(html, /Approve on iPhone · Fixture/);
        assert.match(html, /Request SMS approval/);
        assert.match(html, /Copy reply/);
        assert.doesNotMatch(html, /Schedule message|Start WhatsApp call|Send media|Send message/);
        textarea.onKeyDown!({ key: "Enter", metaKey: true, preventDefault() {} } as React.KeyboardEvent<HTMLTextAreaElement>);
        assert.deepEqual(sent, []);
        approval.onClick!({} as React.MouseEvent<HTMLButtonElement>);
        assert.deepEqual(sent, [["Review this", "SMS_RELAY", { approvalDeviceId: "phone" }]]);
        capabilities.WhatsApp = { ...availableChannel(), linkedWhatsApp: true };
        assert.match(render(false), /Send WhatsApp/);
        capabilities.SMS_RELAY = { ...availableChannel(), carrierDeviceId: "pilot" };
        assert.doesNotMatch(render(true), /Request SMS approval/);
    } finally {
        if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
        else Reflect.deleteProperty(globalThis, "window");
    }
});
