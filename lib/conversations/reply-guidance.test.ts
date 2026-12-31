import { test } from "node:test";
import assert from "node:assert/strict";
import { chooseReplySkill, defaultReplyRules as defaults, replySkills } from "./reply-rules";

test("the two catalogs match specific intent and respect refusals and disabled rules", () => {
    const choose = (text: string) => chooseReplySkill("estio", defaults, text)?.id;
    assert.equal(chooseReplySkill("substo", defaults, "Remove me from your list", "Arrange a call"), null);
    assert.equal(choose("Prepare reservation paperwork"), "closer");
    assert.equal(choose("Reply to the counter offer"), "negotiator");
    assert.equal(choose("Cancel my viewing tomorrow"), "cancellation");
    assert.equal(choose("Can I book a viewing?"), "viewing_management");
    assert.equal(choose("Can you find similar homes?"), "property_search");
    assert.equal(choose("Please send the brochure today"), undefined);
    assert.equal(choose("Don't mention a viewing"), undefined);
    assert.equal(chooseReplySkill("substo", defaults, "Can we schedule a call?")?.id, "appointment");
    assert.equal(chooseReplySkill("substo", defaults, "Do you have a media kit?")?.id, "partnership");
    assert.equal(chooseReplySkill("substo", defaults, "Can I book a viewing?"), null);
    assert.equal(chooseReplySkill("estio", { ...defaults, disabledSkills: ["cancellation"] }, "Cancel my viewing"), null);
    assert.equal(chooseReplySkill("estio", defaults, "Can we book a viewing?", "Do not discuss price"), null);
    assert.doesNotMatch(JSON.stringify(replySkills("substo")), /property|viewing|listing/i);
});

test("saved workspace rules reach the next draft without changing operator text or granting actions", async t => {
    function stub(path: string, exports: object) {
        const key = require.resolve(path);
        const previous = require.cache[key];
        require.cache[key] = { exports, loaded: true } as NodeModule;
        t.after(() => { if (previous) require.cache[key] = previous; else delete require.cache[key]; });
    }
    let enabled = true;
    let teamEnabled = true;
    let policyReads = 0;
    let body = "Book a viewing";
    stub("@/lib/db", { __esModule: true, default: {
        message: { findMany: async () => [], findFirst: async ({ where }: any) => {
            assert.equal(where.conversation.locationId, "team");
            assert.equal(where.conversationId, "thread");
            assert.equal(where.direction, "inbound");
            return { id: "latest", body };
        } },
        aiSkillPolicy: { findMany: async () => [{ skillId: "viewing_management", enabled, version: 3 }], findUnique: async ({ where }: any) => {
            assert.equal(where.locationId_skillId.locationId, "team");
            policyReads++;
            return { enabled, stylePolicy: { customInstructions: "Existing preference" } };
        } },
    } });
    stub("@/lib/settings/service", { settingsService: { getDocument: async ({scopeId, domain}: any) => {
        assert.equal(scopeId, "team");
        assert.equal(domain, "location.replies");
        return { version: 2, payload: { ...defaults, enabled: teamEnabled, style: "Short sentences", instructions: { viewing_management: "Use local times" } } };
    } } });
    const { resolveReplyGuidance } = require("./reply-guidance");
    const args = { realm: "estio", conversationId: "thread", locationId: "team", instruction: "Reply" };
    const result = await resolveReplyGuidance(args);
    assert.equal(result.instruction, "Reply");
    assert.match(result.teamGuidance.replaceAll("\n", " "), /Existing preference.*Short sentences.*Use local times/);
    enabled = false;
    assert.equal((await resolveReplyGuidance(args)).selectedSkillId, null);
    assert.equal((await resolveReplyGuidance({ ...args, baseDraft: "Already typed" })).selectedSkillId, null);
    body = "Can we arrange a call?";
    assert.equal((await resolveReplyGuidance({ ...args, realm: "substo" })).selectedSkillId, "appointment");
    const planned = (latestInbound: string) => resolveReplyGuidance({
        ...args, planned: { skillId: "viewing_management", latestInbound },
    });
    assert.match((await planned("Can I visit?")).teamGuidance, /Use local times/);
    assert.ok((await planned("Cancel the viewing")).hold);
    assert.ok((await planned("Please stop messaging me")).hold);
    assert.equal(policyReads, 2);
    const { currentSuggestionPolicy } = require("./reply-guidance");
    const allowed = await currentSuggestionPolicy("team", "estio");
    assert.equal(allowed(null), false);
    assert.equal(allowed({ replyRulesVersion: 1 }), false);
    assert.equal(allowed({ replyRulesVersion: 2, skillId: "viewing_management" }), false);
    assert.equal(allowed({ replyRulesVersion: 2, skillId: null }), true);
    body = "Can I view it Friday at 3 pm?";
    teamEnabled = false;
    assert.equal((await resolveReplyGuidance({ ...args, baseDraft: "Already typed" })).requiresCalendarReview, true);
    assert.equal((await resolveReplyGuidance({ ...args, realm: "substo" })).requiresCalendarReview, false);
    body = "I am not interested in a quote, but can you help me get back into my account?";
    for (teamEnabled of [true, false]) {
        const refined = await resolveReplyGuidance({ ...args, baseDraft: "Existing reply" });
        assert.equal(refined.direct, true);
        assert.match(refined.teamGuidance, /declined a quote/);
    }
});

test("specialized replies distinguish new enquiries, changes and delivery", () => {
    for (const [message, skill] of [
        ["We are looking to buy", "lead_qualification"], ["Is this villa available?", "lead_intake_booking"],
        ["After the viewing I am unsure", "viewing_feedback"], ["My new budget is 250,000", "requirements"],
        ["Please resume my search", "reconnect"],
    ]) assert.equal(chooseReplySkill("estio", defaults, message)?.id, skill);
    for (const [message, skill] of [
        ["I would like to hire you", "enquiry"], ["Which package fits?", "service_fit"],
        ["Follow up on the quote", "proposal"], ["Any project update?", "delivery"],
        ["That is over my budget", "concern"],
    ]) assert.equal(chooseReplySkill("substo", defaults, message)?.id, skill);
});
