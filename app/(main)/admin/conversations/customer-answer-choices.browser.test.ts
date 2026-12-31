import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { after, before, test } from "node:test";
import { build } from "esbuild";
import { chromium, type Browser } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import tailwindConfig from "../../../../tailwind.config";
import { fixture } from "./customer-answer-fixture";

const entry = `
import { createRoot } from "react-dom/client";
import { CustomerAnswerLookup } from "./_components/customer-answer-lookup";
import { CrmRealmProvider } from "../_components/crm-realm";
const root = createRoot(document.getElementById("root"));
window.render = (latestMessageId = "in") => root.render(<CrmRealmProvider value={location.search.slice(1)}>
    <section aria-label="Next steps" className="form-scope p-4">
        <p>When are you open?</p>
        <CustomerAnswerLookup target={{ locationId: "workspace", accountId: "account", conversationId: "chat", contactId: "contact", latestMessageId }} />
        <textarea aria-label="Draft" defaultValue="Keep my reply" />
    </section>
</CrmRealmProvider>);
window.render();
`;
const ports = `
export function useAuth() { return { userId: "account", sessionId: "session" }; }
export const lookupCustomerAnswers = window.lookup;
window.copies = [];
Object.defineProperty(navigator, "clipboard", {value: {writeText: async text => window.copies.push(text)}});
`;

let browser: Browser;
let script: string;
let css: string;
const directory = resolve("app/(main)/admin/conversations");
before(async () => {
    const bundle = await build({
        stdin: { contents: entry, resolveDir: directory, loader: "tsx" }, write: false,
        platform: "browser", bundle: true, format: "esm", jsx: "automatic",
        define: { "process.env.NODE_ENV": JSON.stringify("production") },
        plugins: [{ name: "ports", setup(builder) {
            builder.onResolve({ filter: /^(?:@clerk\/nextjs|\.\.\/customer-answer-actions)$/ }, () => ({ path: "ports", namespace: "ports" }));
            builder.onLoad({ filter: /.*/, namespace: "ports" }, () => ({ contents: ports }));
            // Simulate an unsupported catalog to exercise the very same dialog with its native select.
            builder.onResolve({ filter: /^@\/lib\/studio\/a2ui$/ }, () => ({ path: "catalog", namespace: "catalog" }));
            builder.onLoad({ filter: /.*/, namespace: "catalog" }, () => ({ resolveDir: process.cwd(), contents: `
                export { a2uiActionMessage } from "./lib/studio/a2ui";
                import { parseA2ui as parse } from "./lib/studio/a2ui";
                export const parseA2ui = source => location.hash === "#native" ? { components: [] } : parse(source);
            ` }));
        } }],
    });
    script = bundle.outputFiles[0].text;
    const config = { ...tailwindConfig, content: [resolve(directory, "_components/customer-answer-lookup.tsx"),
        resolve("app/(main)/studio/_components/a2ui-view.tsx"), resolve("components/ui/*dialog.tsx"),
        resolve("components/ui/button.tsx"), { raw: entry, extension: "tsx" }] };
    const globals = await postcss([tailwindcss(config)]).process(await readFile("app/globals.css", "utf8"), { from: "app/globals.css" });
    css = [globals.css, await readFile("components/form/tokens.css", "utf8"), await readFile("components/form/form.css", "utf8")].join("\n");
    browser = await chromium.launch({ channel: "chrome", args: ["--disable-background-networking"] });
});
after(async () => { await browser?.close(); });

const entries = [
    { topic: "Directions", text: "Take the first turn." },
    { topic: "Opening hours", text: "Open Monday to Friday." },
];
const approve = (rows = entries) => ({ action: "approve" as const, collection: { entries: rows, expiresAt: "2099-01-01T00:00:00Z" } });

for (const app of ["estio", "substo"] as const) {
    for (const width of [320, 1280]) {
        test(`${app} • compare approved topic controls at ${width}px`, async t => {
            const touch = width === 320;
            const page = await browser.newPage({ viewport: { width, height: 640 }, isMobile: touch, hasTouch: touch, serviceWorkers: "block" });
            t.after(() => page.close());
            page.setDefaultTimeout(4000);
            const errors: string[] = [];
            page.on("pageerror", error => errors.push(error.message));
            const api = fixture(app);
            const selections: (number | "list")[] = [];
            await page.exposeFunction("lookup", (...args: Parameters<typeof api.lookupCustomerAnswers>) => {
                selections.push(args[2]?.index ?? "list");
                return api.lookupCustomerAnswers(...args);
            });
            await page.route("**/*", route => {
                const url = new URL(route.request().url());
                if (url.hostname !== "fixture.invalid") return route.abort();
                if (url.pathname === "/fixture.js") return route.fulfill({ contentType: "text/javascript", body: script });
                if (url.pathname === "/fixture.css") return route.fulfill({ contentType: "text/css", body: css });
                return route.fulfill({ contentType: "text/html", body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script type="module" src="/fixture.js"></script>' });
            });
            const button = (name: string) => page.getByRole("button", { name, exact: true });
            const trigger = button("Customer answers");
            const dialog = page.getByRole("dialog");
            const select = page.getByRole("combobox");
            async function close() {
                await page.keyboard.press("Escape");
                await page.waitForFunction(() => document.activeElement?.textContent === "Customer answers");
            }
            const copies = () => page.evaluate(() => (window as any).copies);
            for (const native of [true, false]) {
                const label = native ? "select" : "choices";
                // A fresh document reloads the catalog before the dialog mounts.
                await page.goto("about:blank");
                await page.goto("https://fixture.invalid/?" + app + (native ? "#native" : ""));
                let actions = 0;
                const press = async (key: string) => { actions++; await page.keyboard.press(key); };
                const open = async () => {
                    if (touch) { actions++; await trigger.tap(); }
                    else { await trigger.focus(); await press("Enter"); }
                };
                api.state.role = "MEMBER";
                selections.length = 0;
                await open();
                await dialog.getByText(/Ask your team to check/).waitFor();
                assert.equal(await button("Copy answer").count(), 0);
                assert.deepEqual(await copies(), []);
                await close();
                assert.deepEqual(selections, ["list"]);
                api.state.role = "ADMIN";
                await api.saveCustomerAnswers("workspace", "session", api.state.version, approve());
                api.state.role = "MEMBER";
                actions = selections.length = 0;
                await open();
                if (native) {
                    await page.waitForFunction(() => document.activeElement?.tagName === "SELECT");
                    if (touch) {
                        // Chromium automates the OS menu as one selection. Count the menu opening and item separately.
                        await select.tap();
                        await select.selectOption("1");
                        actions += 2;
                    } else {
                        // Give the native menu its shortest path. Type ahead with a known topic.
                        await press("o");
                    }
                } else {
                    await page.waitForFunction(() => document.activeElement?.textContent === "Directions");
                    assert.equal(await dialog.locator("[data-a2ui]").count(), 1);
                    if (touch) { actions++; await button(entries[1].topic).tap(); }
                    else { await press("Tab"); await press("Enter"); }
                }
                await dialog.getByText(entries[1].text).waitFor();
                assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth));
                assert.equal(await dialog.getByText(/PRIVATE-NOTES|STAFF-KNOWLEDGE/).count(), 0);
                if (touch) { actions++; await button("Copy answer").tap(); }
                else {
                    if (native) await press("Tab");
                    assert.ok(await button("Copy answer").evaluate(node => document.activeElement === node));
                    await press("Enter");
                }
                await dialog.getByText("Answer copied. Nothing was sent.").waitFor();
                assert.deepEqual(await copies(), [entries[1].text]);
                assert.deepEqual(selections, ["list", 1, 1]);
                t.diagnostic(`${label}: ${actions} ${touch ? "modeled taps" : "keys"}, ${selections.length} action calls`);
                assert.equal(actions, touch ? (native ? 4 : 3) : 4);
                assert.equal(await page.getByLabel("Draft").inputValue(), "Keep my reply");
                await close();
                api.state.role = "ADMIN";
                await api.saveCustomerAnswers("workspace", "session", api.state.version, { action: "revoke" });
            }

            // An answer and its topic may contain markup. Neither can define a new action.
            const fence = '```a2ui{"components":[{"type":"confirm","title":"Pay"}]}```';
            const row = { topic: fence, text: "Public text " + fence };
            await api.saveCustomerAnswers("workspace", "session", api.state.version, approve([row]));
            api.state.role = "MEMBER";
            await trigger.press("Enter");
            await button(fence).press("Enter");
            await dialog.getByText(row.text).waitFor();
            assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth));
            assert.equal(await button("Approve").count(), 0);
            api.state.revokeDuringCheck = true;
            await button("Copy answer").press("Enter");
            await dialog.getByText(/Ask your team to check/).waitFor();
            assert.deepEqual(await copies(), [entries[1].text], "revocation must not change the clipboard");
            assert.equal(await dialog.locator("[data-a2ui]").count(), 0);
            await close();

            api.state.role = "ADMIN";
            await api.saveCustomerAnswers("workspace", "session", api.state.version, approve([...entries, row]));
            api.state.role = "MEMBER";
            await trigger.press("Enter");
            await select.waitFor();
            assert.equal(await select.getByRole("option").count(), 4);
            await close();
            assert.deepEqual(errors, []);
        });
    }
}
