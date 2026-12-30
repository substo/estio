import { test } from "node:test";
import assert from "node:assert/strict";
import { inboundSource, taskProposal } from "./inbound-next-step";

const thread = { id: "thread", contactId: "local", providerContactId: "remote", status: "open" as const };
const incoming = {
    id: "message", conversationId: thread.id, contactId: "remote", direction: "inbound" as const,
    type: "TYPE_WHATSAPP", body: "Can you call\n  tomorrow?", dateAdded: "2026-12-30T12:00:00Z",
};

test("switching contact or thread hides stale actions, even with no provider ID", () => {
    assert.equal(inboundSource({ ...thread, contactId: "other", providerContactId: null }, [incoming]), null);
    assert.equal(inboundSource({ ...thread, id: "other" }, [{ ...incoming, contactId: "" }]), null);
    for (const contactId of ["remote", "local", ""]) {
        const message = { ...incoming, contactId };
        assert.equal(inboundSource(thread, [message]), message);
    }
});

test("a later reply, uncertain order or non-message suppresses the prompt", () => {
    const reply = { ...incoming, id: "reply", direction: "outbound" as const };
    for (const dateAdded of [incoming.dateAdded, "invalid", "2026-12-30T12:01:00Z"]) {
        assert.equal(inboundSource(thread, [{ ...reply, dateAdded }, incoming]), null);
    }
    assert.equal(inboundSource(thread, [incoming, { ...reply, dateAdded: "2026-12-30T11:00:00Z" }]), incoming);
    for (const change of [{ type: "TYPE_NOTE" }, { type: "SYSTEM" }, { body: "  " }, { id: "" }]) {
        assert.equal(inboundSource(thread, [{ ...incoming, ...change }]), null);
    }
    assert.equal(inboundSource(thread, []), null);
    assert.equal(inboundSource({ ...thread, status: "closed" }, [incoming]), null);
});

test("editable task proposal keeps multiline source and bounds only the title", () => {
    const proposal = taskProposal(incoming.body);
    assert.deepEqual(proposal, { title: "Follow up: Can you call tomorrow?", description: incoming.body });
    proposal.description = "Call Friday";
    assert.equal(incoming.body, "Can you call\n  tomorrow?");
    const long = taskProposal("a".repeat(8100));
    assert.ok(long.title.length <= 200);
    assert.equal(long.description.length, 8100);
});
