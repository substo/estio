// Component fixtures, as in reply-settings.browser.test.ts and conversation-list-editions.browser.test.ts.
// The only server action available to each browser belongs to its current process and Clerk identity.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium } from "playwright";
import type { StarterRequest, getConversationStarter } from "@/app/(main)/admin/conversations/starter-actions";
import type { saveReplyRules } from "@/app/(main)/settings/conversations/actions";
import type { ReplyRealm, ReplyRules } from "./reply-rules";

type Stage = { admin: true; initial: ReplyRules; version: number; save: typeof saveReplyRules }
    | { admin: false; starter: typeof getConversationStarter };

export async function checkSoftwareInbox(realm: ReplyRealm, target: StarterRequest, stage: Stage) {
    const offline = { state: "unavailable", label: "Unavailable", reason: "No connection." };
    const props = stage.admin ? {
        realm, accountId: target.accountId, locationId: target.locationId, initial: stage.initial, version: stage.version,
        readiness: offline, inboxReadiness: offline,
    } : { target };
    const component = stage.admin
        ? 'import { ReplySettings as Screen } from "./app/(main)/settings/conversations/reply-settings";'
        : 'import { ReplyReview as Screen } from "./app/(main)/admin/conversations/_components/reply-review";';
    const bundle = await build({
        stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
            import { createRoot } from "react-dom/client";
            ${component}
            createRoot(document.getElementById("root")).render(<Screen {...${JSON.stringify(props)}} />);
        ` },
        bundle: true, write: false, platform: "browser", jsx: "automatic",
        define: { "process.env.NODE_ENV": JSON.stringify("production") },
        plugins: [{ name: "workflow-actions", setup(builder) {
            builder.onResolve({ filter: /^(?:next\/navigation|\.\/actions|\.\/device-actions|\.\.\/starter-actions)$/ },
                ({ path }) => ({ path, namespace: "fixture" }));
            builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({ contents: `
                module.exports = {
                    useRouter: () => ({ refresh() {} }),
                    getReplyDeviceOffer: async () => null,
                    saveReplyRules: window.saveReplyRules,
                    getConversationStarter: window.getConversationStarter,
                };
            ` }));
        } }],
    });
    const browser = await chromium.launch({ channel: "chrome", args: ["--disable-background-networking"] });
    try {
        const page = await browser.newPage({ serviceWorkers: "block" });
        page.setDefaultTimeout(5000);
        const errors: string[] = [];
        page.on("pageerror", error => errors.push(error.message));
        const origin = "https://workflow.fixture.invalid/";
        await page.route("**/*", route => route.request().url() === origin
            ? route.fulfill({ contentType: "text/html", body: '<!doctype html><div id="root"></div>' })
            : route.abort());
        if (stage.admin) await page.exposeFunction("saveReplyRules", stage.save);
        else await page.exposeFunction("getConversationStarter", stage.starter);
        await page.goto(origin);
        await page.addScriptTag({ content: bundle.outputFiles[0].text });
        const press = (name: string) => page.getByRole("button", { name, exact: true }).press("Enter");
        if (stage.admin) {
            await press(realm === "estio" ? "Agencies using our software" : "Software users");
            await press("Use these");
            await page.getByText("Try an enquiry", { exact: true }).press("Enter");
            await page.getByText("Selected skill · Software questions").waitFor();
            await page.getByText("Example only", { exact: true }).waitFor();
            await press("Save for team");
            await page.getByText("Reply settings saved.", { exact: true }).waitFor();
        } else {
            await press("Reply starter");
            const dialog = page.getByRole("dialog");
            const reply = await dialog.getByRole("textbox", { name: "Reply" }).inputValue();
            assert.match(reply, realm === "estio" ? /viewing reminders.*SMS/ : /export daily bookings.*without an integration/);
            assert.doesNotMatch(reply, /PRIVATE-NOTE|Which day|arrange a viewing/);
            await dialog.getByText(/Staff next step.*product support/i).waitFor();
        }
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
    }
}
