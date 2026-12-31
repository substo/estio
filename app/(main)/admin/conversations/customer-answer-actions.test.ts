import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseReplySkill, defaultReplyRules, heldIssue, replyStarter, stopsOutreach, type ReplyRules } from "@/lib/conversations/reply-rules";
import { practiceAnswers } from "../../settings/conversations/customer-answer-practice";
import { fixture } from "./customer-answer-fixture";

const target = { locationId: "workspace", accountId: "account", conversationId: "chat", contactId: "contact", latestMessageId: "in" };
const expiresAt = new Date(Date.now() + 86_400_000).toISOString();
const entry = { topic: "Opening hours", text: "PUBLIC · Open weekdays." };
const approve = { action: "approve" as const, collection: { expiresAt, entries: [entry] } };

for (const app of ["substo", "estio"] as const) {
    test(`${app} customer answers are off until explicit, scoped administrator approval`, async () => {
        const { state, saveCustomerAnswers: save, getCustomerAnswers: get, lookupCustomerAnswers: lookup } = fixture(app);
        assert.equal((await get("workspace", "session"))?.collection, null);
        assert.equal(await lookup(target, "session"), null);
        for (const [location, session] of [["other", "session"], ["workspace", "wrong"]]) {
            assert.equal(await get(location, session), null);
            assert.ok((await save(location, session, 0, approve)).error);
        }
        state.actor = true;
        assert.ok((await save("workspace", "session", 0, approve)).error);
        state.actor = false;
        state.role = "MEMBER";
        assert.equal(await get("workspace", "session"), null);
        assert.ok((await save("workspace", "session", 0, approve)).error);
        state.role = "ADMIN";
        for (const invalid of [
            { ...approve, approvedBy: "forged" },
            { ...approve, collection: { entries: [entry, { topic: "OPENING   HOURS", text: "Conflicting" }], expiresAt } },
            { ...approve, collection: { entries: [entry], expiresAt: "2000-01-01T00:00:00Z" } },
        ]) assert.ok((await save("workspace", "session", 0, invalid)).error);
        assert.equal(state.version, 0);
        assert.equal((await save("workspace", "session", 0, approve)).version, 1);
        assert.equal(state.payload.approvedBy, "local");
        assert.deepEqual((await get("workspace", "session"))?.collection?.entries, [entry]);
        assert.ok((await save("workspace", "session", 0, approve)).error);
        assert.equal(state.version, 1);
    });

    test(`${app} exact evidence cannot survive a change in revision, permissions, restrictions or approval`, async () => {
        const { state, saveCustomerAnswers: save, lookupCustomerAnswers: lookup } = fixture(app);
        await save("workspace", "session", 0, approve);
        state.role = "MEMBER";
        const list = await lookup(target, "session");
        assert.ok(list);
        assert.doesNotMatch(JSON.stringify(list), /PUBLIC|PRIVATE-NOTES|STAFF-KNOWLEDGE|approvedBy/);
        const pin = { revision: list.revision, index: 0 };
        const read = () => lookup(target, "session", pin);
        const result = await read();
        assert.equal(result?.answer?.text, entry.text);
        assert.doesNotMatch(JSON.stringify(result), /PRIVATE-NOTES|STAFF-KNOWLEDGE|approvedBy/);
        assert.equal(await lookup(target, "other", pin), null);
        for (const patch of [{ accountId: "other" }, { locationId: "other" }, { enquiry: "pasted" }, { latestMessageId: "new" }, { contactId: "other" }]) {
            assert.equal(await lookup({ ...target, ...patch }, "session", pin), null);
        }
        for (const patch of [{ blocked: true }, { revision: "chat-2" }, { allowed: false }, { actor: true }, { app: app === "estio" ? "substo" : "estio" }]) {
            const previous = { ...state };
            Object.assign(state, patch);
            assert.equal(await read(), null);
            Object.assign(state, previous);
        }
        const original = state.payload;
        for (const patch of [
            { audience: "staff" }, { locationId: "other" }, { status: "pending" }, { entries: [{ ...entry, text: "replaced" }] },
            { approvedAt: "2000-01-01T00:00:00Z", expiresAt: "2001-01-01T00:00:00Z" },
        ]) {
            state.payload = { ...original, ...patch };
            assert.equal(await read(), null);
        }
        state.payload = original;
        state.role = "ADMIN";
        assert.equal((await save("workspace", "session", 1, approve)).version, 2);
        assert.equal(await read(), null, "same text, new approval");
        const latest = await lookup(target, "session");
        assert.ok(latest);
        state.revokeDuringCheck = true;
        assert.equal(await lookup(target, "session", { ...pin, revision: latest.revision }), null);
        assert.equal(await lookup(target, "session"), null);
        state.revokeDuringCheck = false;
        await save("workspace", "session", 3, { action: "approve", collection: { expiresAt, entries: [{ ...entry, text: "New quote" }] } });
        const quote = await lookup(target, "session");
        assert.ok(quote);
        assert.equal(await lookup(target, "session", { ...pin, revision: quote.revision }), null);
        assert.equal((await save("workspace", "session", 4, { action: "revoke" })).version, 5);
        assert.equal(await lookup(target, "session"), null);
    });
}

for (const app of ["estio", "substo"] as const) {
    test(app + " compares direct starters and one approved answer with fictional practice", async t => {
        const rules: ReplyRules = { ...defaultReplyRules, setup: { role: app === "estio" ? "agency" : "business", profileVersion: 1 } };
        const prompts = [
            { body: "Where is the office entrance?", topic: "Directions", fact: /north entrance beside the clock tower/i },
            { body: "What are your weekday opening hours?", topic: "Opening hours", fact: /9 am.*5 pm.*weekdays/i },
            { body: "Is there accessible parking?", topic: null, fact: /accessible parking/i },
        ];
        let direct = 0, assisted = 0;
        for (const { body, topic, fact } of prompts) {
            const api = fixture(app, { body, rules });
            api.state.role = "MEMBER";
            const starter = await api.starter(target);
            assert.ok(starter?.revision && "skillId" in starter);
            const practice = replyStarter(app, rules, body);
            assert.equal(starter.reply, practice.reply);
            assert.equal(starter.next, practice.next);
            assert.equal(starter.skillId, chooseReplySkill(app, rules, body)?.id ?? null);
            assert.equal(await api.lookupCustomerAnswers(target, "session"), null);
            if (fact.test(starter.reply)) direct++;
            api.state.role = "ADMIN";
            const approval = await api.saveCustomerAnswers("workspace", "session", 0,
                { action: "approve", collection: { entries: practiceAnswers, expiresAt } });
            assert.equal(approval.version, 1);
            api.state.role = "MEMBER";
            const list = await api.lookupCustomerAnswers(target, "session");
            assert.ok(list);
            assert.deepEqual(list.topics, practiceAnswers.map(row => row.topic));
            // The operator chooses the topic. No match means staff review.
            const index = list.topics.findIndex(label => label === topic);
            if (!topic) {
                assert.equal(index, -1);
                assert.equal(list.answer, null);
                continue;
            }
            const selection = { index, revision: list.revision };
            const read = () => api.lookupCustomerAnswers(target, "session", selection);
            const result = await read();
            assert.ok(result?.answer);
            assert.equal(result.answer.text, practiceAnswers[index].text);
            assert.equal((await read())?.answer?.text, result.answer.text);
            if (fact.test(result.answer.text)) assisted++;
            api.state.role = "ADMIN";
            assert.equal((await api.saveCustomerAnswers("workspace", "session", 1, { action: "revoke" })).version, 2);
            api.state.role = "MEMBER";
            assert.equal(await read(), null);
        }
        t.diagnostic("Verified factual answers in three synthetic enquiries. Direct " + direct + ", with operator lookup " + assisted);
        assert.equal(direct, 0);
        assert.equal(assisted, 2);

        for (const body of ["Stop texting me. Is there a way to track the parcel online instead?",
            "Please stop contacting me by SMS, email and phone. My invoice needs correcting."]) {
            const api = fixture(app, { body, rules });
            const approval = await api.saveCustomerAnswers("workspace", "session", 0,
                { action: "approve", collection: { entries: practiceAnswers, expiresAt } });
            assert.equal(approval.version, 1);
            api.state.role = "MEMBER";
            const held = await api.starter(target);
            assert.ok(stopsOutreach(body) && held?.blocked);
            assert.equal(held.reply, "");
            assert.equal(held.brief?.next, heldIssue(body) + " Keep outreach on hold.");
            assert.equal(await api.lookupCustomerAnswers(target, "session"), null);
        }
    });
}
