import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Conversation, Message } from "@/lib/ghl/conversations";
import {
    applySendAckByCorrelation, buildOptimisticTextMessage, markMessageFailedById,
} from "./conversation-message-actions";
import { applyRealtimeMessagePatchToMessages } from "./conversation-realtime-message-actions";
import { findSavedIphoneSms, recoverIphoneSms, reconcileIphoneSnapshot } from "./conversation-iphone-sms";
import { MessageBubbleTimestampStatusRow } from "./message-bubble-chrome";
import { getMessageBubbleTheme } from "./message-bubble-theme";

Object.assign(globalThis, { React: require("react") });

const conversation = { id: "conv", contactId: "contact" } as Conversation;
const optimistic = buildOptimisticTextMessage({
    conversation, clientMessageId: "original", type: "SMS_RELAY", text: "Hello",
    options: { carrierDeviceId: "phone" },
});
const saved = { ...optimistic, source: "sms_relay_iphone", type: "TYPE_SMS", id: "saved", status: "pending" };
const bubble = (message: Message) => {
    const flags = { isOutbound: true, isSMS: true, isWhatsApp: false, isEmail: false };
    return renderToStaticMarkup(createElement(MessageBubbleTimestampStatusRow, {
        ...flags, message, theme: getMessageBubbleTheme(flags), onResendMessage: () => {},
    }));
};

test("a lost response cannot offer a GHL resend for an optimistic iPhone SMS", () => {
    const [failed] = markMessageFailedById([optimistic], optimistic.id, { deadOutbox: true });
    assert.equal(optimistic.source, "sms_relay_iphone");
    assert.equal(failed.source, "sms_relay_iphone");
    assert.doesNotMatch(bubble(failed), /Resend/);
    assert.match(bubble({ ...failed, source: "sms_relay" }), /Resend/);
});

for (const status of ["sent", "failed", "delivery_unconfirmed"]) {
    test("late queue acknowledgement and SSE cannot overwrite " + status, () => {
        const [result] = applyRealtimeMessagePatchToMessages([saved], {
            messageId: saved.id, status, outboxStatus: status === "failed" ? "dead" : status,
        }).messages;
        const [ack] = applySendAckByCorrelation([result], {
            optimisticMessageId: optimistic.id, optimisticClientMessageId: "original",
            ack: { queued: true, messageId: saved.id, outboxId: "job" },
        });
        assert.equal(ack.status, status);
        const [late] = applyRealtimeMessagePatchToMessages([ack], {
            messageId: saved.id, status: "pending", outboxStatus: "pending",
        }).messages;
        assert.equal(late.status, status);
        assert.equal(late.outboxState?.status, result.outboxState?.status);
        assert.equal(late.sendState, result.sendState);
    });
}

test("a reloaded SMS with no outbox details shows the unknown outcome without retry", () => {
    const html = bubble({ ...saved, status: "delivery_unconfirmed", sendState: undefined, outboxState: undefined });
    assert.match(html, /Delivery unknown/);
    assert.doesNotMatch(html, /Resend|aria-label="Sent"|aria-label="Sending"/);
});

test("recover a committed SMS by original client ID without creating a second row", () => {
    const unrelated = { ...saved, clientMessageId: "other", id: "other" };
    const match = findSavedIphoneSms([unrelated, { ...saved, status: "sent", sendState: "sent" }], optimistic);
    const recovered = recoverIphoneSms([unrelated, optimistic], optimistic, match);
    assert.equal(recovered.length, 2);
    assert.equal(recovered[0], unrelated);
    assert.equal(recovered[1].id, saved.id);
    assert.equal(recovered[1].source, "sms_relay_iphone");
    assert.equal(recovered[1].status, "sent");
    const [stale] = reconcileIphoneSnapshot(recovered, [{ ...saved, source: undefined }]);
    assert.equal(stale.status, "sent");
    assert.equal(stale.source, "sms_relay_iphone");
});

test("inconclusive lookups stay unknown until a definitive phone result arrives", () => {
    for (const candidate of [undefined, { ...saved, clientMessageId: "other" }, { ...saved, conversationId: "other" }]) {
        const match = findSavedIphoneSms(candidate ? [candidate] : [], optimistic);
        const [unknown] = recoverIphoneSms([optimistic], optimistic, match);
        assert.equal(unknown.status, "delivery_unconfirmed");
        assert.equal(unknown.sendState, "unknown");
        assert.equal(unknown.id, optimistic.id);
        const [linked] = reconcileIphoneSnapshot([unknown], [saved]);
        assert.equal(linked.id, saved.id);
        assert.equal(linked.status, "delivery_unconfirmed");
        const [confirmed] = applyRealtimeMessagePatchToMessages([linked], {
            messageId: saved.id, status: "sent", outboxStatus: "sent",
        }).messages;
        assert.equal(confirmed.status, "sent");
        assert.equal(confirmed.sendState, "sent");
    }
});

test("failed queue notification keeps one saved job without a retry state", () => {
    const [queued] = applySendAckByCorrelation([optimistic], {
        optimisticMessageId: optimistic.id, optimisticClientMessageId: "original",
        ack: { queued: true, queueAccepted: false, messageId: saved.id, outboxId: "job" },
    });
    assert.equal(queued.source, "sms_relay_iphone");
    assert.equal(queued.sendState, "queued");
    assert.equal(queued.outboxState?.id, "job");
    assert.equal(queued.outboxState?.status, "pending");
});
