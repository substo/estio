import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { after, before, test } from "node:test";
import { build } from "esbuild";
import { chromium, type Browser } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import { fixture as actions } from "./customer-answer-fixture";
import tailwindConfig from "../../../../tailwind.config";

const directory = resolve("app/(main)/admin/conversations");
const entry = `
import { createRoot } from "react-dom/client";
import { CustomerAnswerSettings } from "../../settings/conversations/customer-answer-settings";
import { CustomerAnswerLookup } from "./_components/customer-answer-lookup";
import { CrmRealmProvider } from "../_components/crm-realm";
const root = createRoot(document.getElementById("root"));
window.render = (latestMessageId = "in") => root.render(<CrmRealmProvider value={location.search.slice(1)}>
    <main className="form-scope p-4">
        <CustomerAnswerSettings locationId="workspace" />
        <CustomerAnswerLookup target={{ locationId: "workspace", accountId: "account", conversationId: "chat", contactId: "contact", latestMessageId }} />
        <textarea aria-label="Existing draft" defaultValue="Do not replace" />
    </main>
</CrmRealmProvider>);
window.render();
`;

const fixture = `
export function useAuth() { return { userId: "account", sessionId: "session" }; }
export const getCustomerAnswers = window.getCustomerAnswers;
export const saveCustomerAnswers = window.saveCustomerAnswers;
window.copies = [];
Object.defineProperty(navigator, "clipboard", {value: {writeText: async text => window.copies.push(text)}});
export async function lookupCustomerAnswers(target, session, selection) {
    const response = await window.lookupCustomerAnswers(target, session, selection);
    if (window.delay) await new Promise(resolve => window.resume = resolve);
    return response;
}
`;

let browser: Browser;
let script: string;
let css: string;
before(async () => {
    const bundle = await build({
        stdin: { contents: entry, resolveDir: directory, loader: "tsx" }, write: false,
        platform: "browser", bundle: true, format: "esm", jsx: "automatic",
        define: { "process.env.NODE_ENV": JSON.stringify("production") },
        plugins: [{ name: "fixture", setup(builder) {
            builder.onResolve({ filter: /^(?:@clerk\/nextjs|\.\.?\/customer-answer-actions)$/ }, () => ({ path: "fixture", namespace: "fixture" }));
            builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({ contents: fixture }));
        } }],
    });
    script = bundle.outputFiles[0].text;
    const config = { ...tailwindConfig, content: [resolve(directory, "_components/customer-answer-lookup.tsx"),
        resolve("app/(main)/settings/conversations/customer-answer-settings.tsx"), resolve("components/ui/*dialog.tsx"),
        resolve("components/ui/button.tsx"), { raw: entry, extension: "tsx" }] };
    const globals = await postcss([tailwindcss(config)]).process(await readFile("app/globals.css", "utf8"), { from: "app/globals.css" });
    css = [globals.css, await readFile("components/form/tokens.css", "utf8"), await readFile("components/form/form.css", "utf8")].join("\n");
    browser = await chromium.launch({ channel: "chrome", args: ["--disable-background-networking"] });
});
after(async () => { await browser?.close(); });

for (const [app, width] of [["estio", 1280], ["substo", 320]] as const) {
    test(`${app} customer answers at ${width}px copy only current text and discard a delayed copy on a chat change`, async t => {
        const page = await browser.newPage({ viewport: { width, height: 720 }, isMobile: width < 500, serviceWorkers: "block" });
        t.after(() => page.close());
        const errors: string[] = [];
        page.on("pageerror", error => errors.push(error.message));
        page.setDefaultTimeout(8000);
        const api = actions(app);
        await page.exposeFunction("getCustomerAnswers", api.getCustomerAnswers);
        await page.exposeFunction("saveCustomerAnswers", api.saveCustomerAnswers);
        await page.exposeFunction("lookupCustomerAnswers", api.lookupCustomerAnswers);
        await page.route("**/*", route => {
            const url = new URL(route.request().url());
            if (url.hostname !== "fixture.invalid") return route.abort();
            if (url.pathname === "/fixture.js") return route.fulfill({ contentType: "text/javascript", body: script });
            if (url.pathname === "/fixture.css") return route.fulfill({ contentType: "text/css", body: css });
            return route.fulfill({ contentType: "text/html", body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script type="module" src="/fixture.js"></script>' });
        });
        await page.goto("https://fixture.invalid/?" + app);
        const button = (name: string) => page.getByRole("button", { name, exact: true });
        const trigger = button("Customer answers");
        await trigger.press("Enter");
        await page.getByText(/Ask your team/).waitFor();
        await page.keyboard.press("Escape");
        await page.waitForFunction(() => document.activeElement?.textContent === "Customer answers");
        await page.locator("summary").press("Enter");
        await page.getByText("Customer answers are off.").waitFor();
        await page.getByLabel("Topic 1").fill("T".repeat(100));
        const text = "PUBLIC · Open weekdays. " + "x".repeat(240);
        await page.getByLabel("Customer answer 1").fill(text);
        await page.getByLabel(/Expiry date/).fill("2099-01-01");
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await button("Approve for customers").click();
        await page.getByText(/Approved version 1/).waitFor();
        async function select() {
            await trigger.press("Enter");
            await page.waitForFunction(() => document.activeElement?.tagName === "SELECT");
            await page.keyboard.press("Shift+Tab");
            assert.ok(await page.getByRole("dialog").evaluate(node => node.contains(document.activeElement)));
            await page.keyboard.press("Tab");
            assert.ok(await page.getByLabel("Approved topic").evaluate(node => document.activeElement === node));
            await page.getByLabel("Approved topic").selectOption("0");
            await page.getByRole("dialog").getByText(text).waitFor();
        }
        await select();
        await page.getByRole("link", { name: "Staff reference" }).press("Enter");
        await page.getByRole("dialog").getByText(/Expires /).waitFor();
        assert.ok(await page.getByRole("dialog").evaluate(node => node.scrollWidth <= node.clientWidth));
        await button("Copy answer").click();
        await page.getByText("Answer copied. Nothing was sent.").waitFor();
        api.state.allowed = false;
        await button("Copy answer").click();
        await page.getByText(/Ask your team/).waitFor();
        assert.equal(await page.getByRole("dialog").getByText(text).count(), 0);
        await page.keyboard.press("Escape");
        api.state.allowed = true;
        await select();
        await page.evaluate("window.delay = true");
        await button("Copy answer").click();
        await page.waitForFunction("!!window.resume");
        await page.evaluate('window.render("new")');
        await page.getByRole("dialog").waitFor({ state: "hidden" });
        await page.evaluate("window.resume()");
        await button("Revoke approval").click();
        await button("Revoke all answers").click();
        await page.getByText("Customer answers are off.").waitFor();
        assert.deepEqual(await page.evaluate("window.copies"), [text]);
        assert.equal(await page.getByLabel("Existing draft").inputValue(), "Do not replace");
        assert.deepEqual(errors, []);
    });
}
