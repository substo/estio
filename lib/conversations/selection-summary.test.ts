import test from "node:test";
import assert from "node:assert/strict";
import { parseSummarizeStreamResponse } from "@/app/(main)/admin/conversations/_components/use-chat-window-selection-batch";

test("the summary endpoint and consumer require one confirmed save and expose no rejected text", async t => {
    function stub(path: string, exports: object) {
        const key = require.resolve(path);
        const previous = require.cache[key];
        require.cache[key] = { exports, loaded: true } as NodeModule;
        t.after(() => { if (previous) require.cache[key] = previous; else delete require.cache[key]; });
    }
    let signedIn = false;
    let allowed = false;
    let calls = 0;
    stub("@/lib/auth/location-context", { getLocationContext: async () => ({ id: "brand" }) });
    stub("@clerk/nextjs/server", { auth: async () => ({ userId: signedIn ? "user" : null }) });
    stub("@/app/(main)/admin/conversations/actions", {
        summarizeSelectionToCrmLog: async (id: string, text: string, model: string) => {
            calls++;
            assert.deepEqual([id, text, model], ["thread", "Send the quote", "chosen"]);
            return allowed
                ? { success: true, summary: "Quote requested", entry: "Saved quote", skipped: true }
                : { success: false, error: "Private failure", summary: "Private summary" };
        },
    });
    const { POST } = require("@/app/api/conversations/summarize-stream/route");
    const request = (selectedText = "Send the quote") => POST({
        signal: new AbortController().signal,
        json: async () => ({ conversationId: "thread", selectedText, model: "chosen" }),
    });
    assert.equal((await request()).status, 401);
    signedIn = true;
    assert.equal((await request("no")).status, 400);
    assert.equal(calls, 0);
    const rejected = await request();
    assert.doesNotMatch(await rejected.clone().text(), /Private|complete|summary_ready/);
    await assert.rejects(parseSummarizeStreamResponse(rejected));
    assert.equal(calls, 1);
    allowed = true;
    assert.deepEqual(await parseSummarizeStreamResponse(await request()), { entry: "Saved quote", skipped: true });
    assert.equal(calls, 2);
});
