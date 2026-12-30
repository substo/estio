import { test } from "node:test";
import assert from "node:assert/strict";
import { conversationBrief } from "./inbound-next-step";

const thread = { id: "c", contactId: "local", providerContactId: "provider", status: "open" as const };
const incoming = { id: "m", conversationId: "c", contactId: "provider", direction: "inbound" as const,
    type: "TYPE_SMS", body: "Can we schedule a viewing?", dateAdded: "2026-12-30T12:00:00Z" };
const prior = { ...incoming, id: "p", direction: "outbound" as const, status: "sent",
    body: "I'll call tomorrow.", dateAdded: "2026-12-30T10:00:00Z" };

test("only visible, same-contact customer channels can supply earlier evidence", () => {
    for (const change of [{ conversationId: "other" }, { contactId: "other" }, { type: "TYPE_NOTE" },
        { status: "failed" }, { sendState: "scheduled" }, { status: "" }, { body: "Maybe tomorrow?" }]) {
        assert.equal(conversationBrief(thread, [incoming, { ...prior, ...change }], "estio")?.earlier, undefined);
    }
    const correction = { ...incoming, id: "update", body: "Cancelled. Please reschedule.", dateAdded: "2026-12-30T11:00:00Z" };
    assert.equal(conversationBrief(thread, [correction, incoming, prior], "estio")?.earlier, correction);
    assert.equal(conversationBrief(thread, [prior, incoming], "estio")?.earlier, prior);
    assert.equal(conversationBrief(thread, [incoming, { ...prior, dateAdded: incoming.dateAdded }], "estio"), null);
});

test("only Estio offers property review and Substo keeps business guidance", () => {
    assert.equal(conversationBrief(thread, [incoming], "estio")?.proposal, "viewing");
    assert.equal(conversationBrief(thread, [{ ...incoming, body: "Looking for a villa" }], "estio")?.proposal, "requirements");
    const business = conversationBrief(thread, [incoming], "substo");
    assert.equal(business?.proposal, null);
    assert.match(business!.missing, /time zone/);
    assert.match(conversationBrief(thread, [{ ...incoming, body: "How much for ten?" }], "substo")!.next, /quote/);
});

test("a stop request takes priority over arranging a viewing", () => {
    const brief = conversationBrief(thread, [{ ...incoming, body: "Stop contacting me about this viewing." }], "estio");
    assert.equal(brief?.proposal, null);
    assert.match(brief!.next, /before taking action/);
});

test("cancellation takes precedence over suggesting another booking", () => {
    for (const realm of ["substo", "estio"] as const) {
        const brief = conversationBrief(thread, [{ ...incoming, body: "Cancel my viewing appointment." }], realm);
        assert.match(brief!.next, /Verify the change/);
        assert.doesNotMatch(brief!.next, /offering a time/);
    }
});
