import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { after, before, test } from "node:test";
import { build } from "esbuild";
import { chromium, type Browser } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import config from "../../../../tailwind.config";

const directory = resolve("app/(main)/settings/conversations");
const fixture = `
import {createRoot} from "react-dom/client";
import {ReplyProposals} from "./reply-proposals";
import {defaultReplyRules} from "@/lib/conversations/reply-rules";
const root = createRoot(document.querySelector("main"));
window.practice = [];
window.decisions = [];
window.show = (realm, version = 5, enabled = true, style = "Be direct.") => root.render(
    <ReplyProposals realm={realm} locationId="workspace" saving={false} version={version}
        readiness={{state:"ready",label:"Test connection"}} blockedSkills={["property_search"]}
        rules={{...defaultReplyRules,style,enabled}}
        review={async (id,decision) => {
            window.decisions.push({id,decision,version});
            window.reviewed = true;
            return null;
        }}/>
);
`;

let browser: Browser;
let js: string;
let css: string;
before(async () => {
    const bundle = await build({
        stdin: { contents: fixture, loader: "tsx", resolveDir: directory }, bundle: true, write: false,
        platform: "browser", jsx: "automatic", define: { "process.env.NODE_ENV": JSON.stringify("production") },
        plugins: [{ name: "no-provider", setup(build) {
            build.onResolve({ filter: /^\.\/device-actions$/ }, () => ({ path: "device", namespace: "fixture" }));
            build.onLoad({ filter: /^device$/, namespace: "fixture" }, () => ({ contents: "export async function getReplyDeviceOffer(){return null} export async function startReplyDeviceRequest(){throw Error('unexpected')} export async function readReplyDeviceRequest(){throw Error('unexpected')}" }));
            build.onResolve({ filter: /^\.\/actions$/ }, () => ({ path: "actions", namespace: "fixture" }));
            build.onLoad({ filter: /^actions$/, namespace: "fixture" }, () => ({ contents: `
                export const listReplyProposals = async () => ({success:true,approved:0,dismissed:Number(!!window.reviewed),
                    pending:window.reviewed ? [] : [{id:"p",feedbackReason:"Use local times."}]});
                export async function testReplySample(locationId,rules,sample) {
                    window.practice.push({locationId,style:rules.style,sample});
                    return {success:true,model:"fixture",text:"Draft with " + rules.style};
                }
                export const suggestReplyStyle = () => {};
                export const listReplyPreviewConversations = () => {};
                export const getReplyPreviewMessage = () => {};
            ` }));
        }}],
    });
    js = bundle.outputFiles[0].text;
    const globals = await postcss([tailwindcss({ ...config, content: [resolve(directory, "*.tsx")] })])
        .process(await readFile("app/globals.css", "utf8"), { from: "app/globals.css" });
    css = [globals.css, await readFile("components/form/tokens.css", "utf8"), await readFile("components/form/form.css", "utf8")].join("\n");
    browser = await chromium.launch({ channel: "chrome", args: ["--disable-background-networking"] });
});
after(async () => { await browser?.close(); });

for (const realm of ["estio", "substo"] as const) test(realm + " compares saved and proposed guidance privately before a decision", async t => {
    const width = realm === "estio" ? 320 : 1024;
    const page = await browser.newPage({ viewport: { width, height: 800 } });
    const errors: string[] = [];
    t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => { errors.push(route.request().url()); return route.abort(); });
    page.setDefaultTimeout(7500);
    await page.setContent('<main class="form-scope p-4"></main>');
    await page.addStyleTag({ content: css });
    await page.addScriptTag({ content: js });
    await page.evaluate(app => (window as any).show(app), realm);
    await page.getByText("Team rule suggestions", { exact: true }).press("Enter");
    await page.getByText("Saved style · version 5", { exact: true }).waitFor();
    await page.getByText("Be direct. Use local times.", { exact: true }).waitFor();
    await page.getByText("Compare example replies", { exact: true }).press("Enter");
    const sample = page.getByRole("combobox", { name: "Fictional enquiry" });
    assert.match(await sample.inputValue(), realm === "estio" ? /viewing/ : /call/);
    assert.doesNotMatch(await sample.innerText(), /two-bedroom apartment/);
    const practice = page.getByRole("button", { name: "Test with AI" });
    assert.equal(await practice.count(), 2);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(await page.evaluate(() => (window as any).practice), []);
    await practice.first().press("Enter");
    await practice.last().press("Enter");
    await page.getByText("Draft with Be direct. Use local times.", { exact: true }).waitFor();
    const message = await sample.inputValue();
    assert.deepEqual(await page.evaluate(() => (window as any).practice), [
        {locationId:"workspace",style:"Be direct.",sample:message},
        {locationId:"workspace",style:"Be direct.\nUse local times.",sample:message},
    ]);
    await sample.selectOption({ index: 1 });
    assert.equal(await page.getByText(/^Draft with/).count(), 0);
    await practice.first().click();
    await page.getByText("Draft with Be direct.", { exact: true }).waitFor();
    await page.evaluate(app => (window as any).show(app, 6, false), realm);
    await page.getByText("Saved style · version 6", { exact: true }).waitFor();
    assert.equal(await page.getByText(/^Draft with/).count(), 0);
    assert.equal(await practice.count(), 0);
    await page.evaluate(app => (window as any).show(app, 7, true, "x".repeat(2000)), realm);
    await page.getByText("Saved style · version 7", { exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Approve and add to style" }).isDisabled(), true);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(await page.evaluate(() => (window as any).decisions), []);
    await page.getByRole("button", { name: "Dismiss" }).press("Enter");
    await page.getByText("No suggestions waiting for review.").waitFor();
    assert.deepEqual(await page.evaluate(() => (window as any).decisions), [{id:"p",decision:"dismiss",version:7}]);
});
