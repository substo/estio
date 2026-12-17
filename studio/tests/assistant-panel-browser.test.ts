import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";

const origin = "https://assistant.fixture.invalid";
const studio = "./app/(main)/studio/_components";

test("Ask AI keeps drafts, route boundaries and focus across a resized dock, phone sheet and profile", { timeout: 45_000 }, async () => {
  const bundle = await build({
    stdin: { loader: "tsx", resolveDir: process.cwd(), contents: `
      import { createRoot } from "react-dom/client";
      import { FormScope } from "@/components/form/scope";
      import { OnboardingScreen } from "@/components/onboarding/onboarding-screen";
      import { KnowledgeChatPanel } from "${studio}/knowledge-chat-panel";
      import { SourceAssistant } from "${studio}/source-assistant";
      import { SourceWorkspaceProvider } from "${studio}/source-workspace";
      import { StudioTenantProvider } from "${studio}/studio-tenant-context";
      import { BlockEditor } from "@/app/(main)/admin/content/pages/_components/block-editor";
      import { AgentDraftProvider, useAgentDraft } from "${studio}/agent-workspace";

      function EditSelection() {
        const { sendRef } = useAgentDraft();
        return <button type="button" onClick={() => sendRef.current("Tighten this line.",
          { stage: "Hook", action: "tighten", text: "Selected words", start: 0, end: 14 })}>Edit selection</button>;
      }
      const view = { app: "estio", status: "in_progress", openMode: "open", canEdit: true, input: { name: "Gallery" },
        completeness: { confirmed: 0, total: 1 }, ai: { available: true, sources: [{ ready: true, kind: "openai_key" }] },
        topics: [{ id: "business", status: "empty", title: "Business", question: "Which name?",
          fields: [{ key: "name", label: "Name", kind: "text", value: null, status: "empty", sources: [] }] }],
        messages: [{ id: "1", role: "owner", text: "My gallery" }] };
      const source = { id: "source", version: 1, title: "Gallery", hasText: true };
      const agent = { source, sessionKey: "draft", scope: "fixture", turns: [], resume: null, newDraftHref: "/" };
      const profile = location.pathname === "/profile";
      if (location.search === "?locked") {
        view.ai.available = false;
        view.openMode = "locked";
      }
      createRoot(document.querySelector("#root")).render(<FormScope theme="light">
        {location.pathname === "/blocks" ?
          <BlockEditor blocks={[{ type: "text" }, { type: "text" }]} siteConfig={{ locationId: "fixture" }} /> :
        profile ? <OnboardingScreen initialView={view} locationId="fixture" connect={[]} homeHref="/" updateMode /> :
        <StudioTenantProvider locationId="fixture"><SourceWorkspaceProvider>
          <AgentDraftProvider sessionKey="draft" recordId={null} initialRecord={null} initialPlan={[]}>
            <KnowledgeChatPanel contextKey="fixture" description="Gallery" chat={
              <SourceAssistant sourceTitle="Gallery" sourceId={source.id} locationId="fixture" version={1} hasEvidence
                canCreate canRelated={false} canTemplate={false} archived={false} initialRuns={[]} agent={agent}
                knowledgeActions={<button type="button">Record actions</button>} />}>
              <EditSelection />
            </KnowledgeChatPanel>
          </AgentDraftProvider>
        </SourceWorkspaceProvider></StudioTenantProvider>}
      </FormScope>);
    ` },
    bundle: true, write: false, platform: "browser", jsx: "automatic",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    plugins: [{ name: "offline", setup(plugin) {
      const mocks: Record<string, string> = {
        "next/navigation": "export const useRouter = () => ({ refresh() {} });",
        "next/link": 'import { createElement } from "react"; export default props => createElement("a", props);',
        "next/image": "export default () => null;",
        "@/app/(main)/admin/content/ai-actions": "export const generateBrandVoiceFromSite = forbidden, refineBlockContent = forbidden, regeneratePageDesign = forbidden, generateSectionFromPrompt = forbidden;",
        "@/app/(main)/admin/conversations/actions": "export const getAiModelPickerDefaultsAction = async () => ({})",
        "@/components/ai/use-persistent-ai-model-selection": "export const usePersistentAiModelSelection = () => ({})",
        "@/components/media/CloudflareImageUploader": "export const CloudflareImageUploader = () => null",
        "@/components/media/MediaGalleryDialog": "export const MediaGalleryDialog = () => null",
        "@/components/editor/rich-text-editor": "export const RichTextEditor = () => null",
        "@/lib/cloudflareImages": "export const getImageDeliveryUrl = () => ''",
        "@/lib/ai/models": "export const GEMINI_FLASH_LATEST_ALIAS = 'test', GOOGLE_AI_MODELS = []",
        "./html-input": "export const HtmlInput = () => null",
        "../(tenant)/library/note-actions": "export const saveSourceNoteAction = forbidden;",
        "../(tenant)/knowledge/subjects/[subjectId]/settings/source-controls": "export const AnalysisRouteNote = () => null;",
        "./related-youtube-videos": "export const RelatedYoutubeVideos = () => null;",
      };
      plugin.onResolve({ filter: /.*/ }, ({ path }) => path in mocks ? { path, namespace: "fixture" } : undefined);
      plugin.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({
        contents: 'function forbidden(){throw Error("Unexpected action")} ' + mocks[path], resolveDir: process.cwd(),
      }));
    } }],
  });
  const globals = await postcss([tailwindcss]).process(await readFile("app/globals.css", "utf8"), { from: "app/globals.css" });
  const css = await readFile("components/form/tokens.css", "utf8") + globals.css + await readFile("components/form/form.css", "utf8");
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const desktop = { width: 1180, height: 800 };
    const phone = { width: 320, height: 540 };
    const page = await browser.newPage({ viewport: desktop, reducedMotion: "reduce" });
    page.setDefaultTimeout(4000);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin || route.request().method() !== "GET") {
        errors.push(url.pathname);
        return route.abort();
      }
      if (url.pathname === "/style.css") return route.fulfill({ contentType: "text/css", body: css });
      if (url.pathname === "/fixture.js") return route.fulfill({ contentType: "text/javascript", body: bundle.outputFiles[0].text });
      if (url.pathname === "/studio/ai-capabilities/api") return route.fulfill({ json: { openai: { ready: true }, subscription: { ready: true } } });
      if (url.pathname.endsWith("/research-readiness")) return route.fulfill({ json: { ready: true } });
      if (route.request().resourceType() !== "document") return route.abort();
      return route.fulfill({ contentType: "text/html", body: '<!doctype html><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/fixture.js"></script>' });
    });
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const open = button("Ask AI");
    const dock = page.getByRole("complementary", { name: "Ask AI" });
    const sheet = page.getByRole("dialog", { name: "Ask AI" });
    const resize = page.getByRole("separator", { name: "Resize Ask AI" });
    const settings = page.locator("[data-assistant-options]:visible > summary");
    const field = page.getByRole("textbox", { name: "Message about this source" });
    const hasFocus = async (target: typeof field) => assert.equal(await target.evaluate(node => node === document.activeElement), true);
    await page.goto(origin);
    await open.press("Enter");
    await dock.waitFor();
    await hasFocus(field);
    await field.fill("Research draft");
    await button("Record actions").waitFor();
    await resize.press("Home");
    assert.equal((await dock.boundingBox())!.width, 306);
    await resize.press("ArrowLeft");
    assert.equal((await dock.boundingBox())!.width, 338);
    await resize.press("End");
    assert.equal((await dock.boundingBox())!.width, Number(await resize.getAttribute("aria-valuemax")));
    const grip = (await resize.boundingBox())!;
    await page.mouse.move(grip.x + 8, grip.y + 20);
    await page.mouse.down();
    await page.mouse.move(grip.x + 62, grip.y + 20);
    await page.mouse.up();
    const width = (await dock.boundingBox())!.width;
    assert.ok(width < 565 && width > 400);
    assert.equal(await page.evaluate(() => Number(localStorage.getItem("studio:assistant-width"))), width);
    await settings.press("Enter");
    await page.getByLabel("Process with").selectOption("openai");
    await page.keyboard.press("Escape");
    await hasFocus(settings);
    await page.getByText("Sending authorizes a paid OpenAI API request.").waitFor();
    await page.keyboard.press("Escape");
    await open.waitFor();
    await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Ask AI");
    await open.click();
    assert.equal(await field.inputValue(), "Research draft");
    await button("Create with Studio").click();
    const creation = page.getByRole("textbox", { name: "Message", exact: true });
    await creation.fill("Writing draft");
    await page.getByText(/Location AI order and may incur/).waitFor();
    assert.equal(await page.getByText("Use internet research", { exact: true }).isVisible(), false);
    await settings.click();
    const internet = page.getByLabel("Use internet research");
    await internet.check();
    await button("Done").click();
    await button("Close Ask AI").click();
    await button("Edit selection").click();
    await dock.getByText("Selected words").waitFor();
    await button("Send edit request").waitFor();
    await button("Cancel").click();
    assert.equal(await creation.inputValue(), "Writing draft");
    await creation.focus();
    await page.setViewportSize(phone);
    await sheet.waitFor();
    await hasFocus(creation);
    await settings.press("Enter");
    assert.equal(await internet.isChecked(), true);
    await page.keyboard.press("Escape");
    await hasFocus(settings);
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "hidden" });
    await open.click();
    assert.equal(await creation.inputValue(), "Writing draft");
    await button("Back to source research").click();
    await page.getByText("Sending authorizes a paid OpenAI API request.").waitFor();
    assert.equal(await field.inputValue(), "Research draft");
    await field.focus();
    await page.setViewportSize(desktop);
    await dock.waitFor();
    await hasFocus(field);
    assert.equal((await dock.boundingBox())!.width, width);
    await page.setViewportSize(phone);
    await page.goto(origin + "/profile");
    await open.click();
    const answer = page.getByLabel("Your answer");
    await answer.fill("Another draft");
    await sheet.getByText("My gallery").waitFor();
    await sheet.getByText(/paid API/).waitFor();
    await button("Fill in directly").click();
    await sheet.waitFor({ state: "hidden" });
    await page.waitForFunction(() => document.activeElement?.id === "field-business-name");
    await open.click();
    assert.equal(await answer.inputValue(), "Another draft");
    assert.equal(await sheet.evaluate(node => node.scrollWidth <= node.clientWidth), true);
    await page.goto(origin + "/profile?locked");
    // The session remembers that the panel was open, even when access changes.
    await sheet.getByText("Connect an AI to start").waitFor();
    assert.equal(await answer.isDisabled(), true);
    await page.goto(origin + "/blocks");
    const first = button("Ask AI about section 1");
    await first.press("Enter");
    const instruction = sheet.getByLabel("Change instructions");
    await instruction.fill("A new heading");
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "hidden" });
    await hasFocus(first);
    await button("Ask AI about section 2").click();
    assert.equal(await instruction.inputValue(), "");
    await page.keyboard.press("Escape");
    await first.click();
    assert.equal(await instruction.inputValue(), "A new heading");
    await sheet.getByText(/paid API/).waitFor();
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
