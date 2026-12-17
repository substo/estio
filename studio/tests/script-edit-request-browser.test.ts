import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import { readAgentSendCommand } from "../../lib/studio/agent-policy";

const origin = "https://editor.fixture.invalid";
const script = "🎤 Repeat this. Repeat this.";
const record = {
  id: "11111111-1111-4111-8111-111111111111", version: 3, templateId: null,
  state: { schema: 1, source: null, brief: "Help a new presenter rehearse.", direction: { choice: "conversation" },
    stages: { Script: { text: script, shortlist: [], approved: false } }, history: [] },
};

test("the real editor and Ask AI preview one exact edit and require an explicit send and apply", async () => {
  const bundle = await build({
    stdin: { loader: "tsx", resolveDir: process.cwd(), contents: `
      import { createRoot } from "react-dom/client";
      import { ContentWorkspace } from "./app/(main)/studio/_components/workspace/content-workspace";
      import { StudioTenantProvider } from "./app/(main)/studio/_components/studio-tenant-context";
      import { FormScope } from "./components/form/scope";
      const record = ${JSON.stringify(record)};
      const form = { recordId: record.id, locationId: "test", title: "Test", version: record.version,
        payload: { creation: record.state, script: record.state.stages.Script.text, approved: true } };
      createRoot(document.querySelector("#root")).render(<FormScope theme="light"><StudioTenantProvider locationId="test">
        <ContentWorkspace {...form} form={form} hasScript initialMode="script" voices={[]} pending={[]} uploads={[]}
          writingAgent={{ record, turns: [], plan: [], target: null, scope: "fixture" }} />
      </StudioTenantProvider></FormScope>);
    ` },
    bundle: true, write: false, jsx: "automatic", platform: "browser", define: { "process.env.NODE_ENV": JSON.stringify("production") },
    plugins: [{
      name: "fixture",
      setup(plugin) {
        const mocks: Record<string, string> = {
          "next/navigation": "const router = {refresh(){}}; export const useRouter = () => router;",
          "next/link": 'import {createElement} from "react"; export default props => createElement("a",props);',
          "next/image": "export default () => null",
          "../bin-delete-button": "export const BinDeleteButton = () => null",
          "./make-video-dialog": "export const MakeVideoDialog = () => null",
          "./storyboard-panel": "export const StoryboardPanel = () => null, BRAINSTORM_MESSAGE = ''",
          "./related-youtube-videos": "export const RelatedYoutubeVideos = () => null",
          "./assets-rail": "export const AssetsRail = () => null",
          "./player-stage": "export const PlayerStage = () => null",
          "./timeline-view": "export const TimelineView = () => null",
          "./transcript-panel": "export const TranscriptPanel = () => null",
          "./agent-dock": "export const AgentDock = () => null",
          "../(tenant)/content/actions": `
            export function saveContentAction() { throw Error("Unexpected manual save") }
            export function regenerateBlockAudioAction() { throw Error("Unexpected audio request") }
            export async function autosaveBriefAction(l, id, v) { return {ok:true, version:v+1} }
            export async function autosaveScriptAction(l, id, v, json) {
              globalThis.saved = [v, JSON.parse(json).blocks[0].text];
              return {ok:true, version:v+1}
            }`,
          "../../(tenant)/content/actions": "export function askVideoEditAction() {} export function openEditorAction() {} export function retryVideoJobAction() {} export function stopVideoAction() {}",
        };
        plugin.onResolve({ filter: /.*/ }, ({ path }) => path in mocks ? { path, namespace: "fixture" } : undefined);
        plugin.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({ contents: mocks[path], resolveDir: process.cwd() }));
      },
    }],
  });
  const globals = await postcss([tailwindcss]).process(await readFile("app/globals.css", "utf8"), { from: "app/globals.css" });
  const css = (await readFile("components/form/tokens.css", "utf8")) + globals.css + (await readFile("components/form/form.css", "utf8"));
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const width of [1280, 360]) {
      const phone = width < 400;
      const page = await browser.newPage({ viewport: { width, height: 800 }, hasTouch: phone, isMobile: phone, reducedMotion: "reduce" });
      page.setDefaultTimeout(5000);
      const errors: string[] = [];
      const actions: string[] = [];
      let command: ReturnType<typeof readAgentSendCommand> | undefined;
      let stale = false;
      const edited = "🎤 Repeat this. Rehearse this.";
      page.on("pageerror", e => errors.push(e.message));
      await page.route("**/*", async route => {
        const request = route.request();
        if (request.url() === origin + "/") return route.fulfill({ contentType: "text/html", body: '<meta name="viewport" content="width=device-width"><main id="root"></main>' });
        if (request.method() !== "POST" || request.url() !== origin + "/studio/assistant/agent/api") return route.abort();
        const body = request.postDataJSON();
        actions.push(body.action);
        if (body.action === "send") {
          command = readAgentSendCommand(body);
          return route.fulfill({ json: { turnId: command.turnId } });
        }
        if (body.action === "advance" && command) {
          return route.fulfill({ json: { record, turn: { id: command.turnId, status: "done", message: command.message, selection: command.selection,
            result: { reply: "Try a rehearsal cue or a pause.", choices: [], decisions: [], plan: [],
              proposals: [{ stage: "Script", replaces: "Repeat", text: "Rehearse", evidence: [], verify: [], rationale: "Give the presenter a specific action." }] },
            inputs: { checks: [], reads: [], context: [] } } } });
        }
        if (body.action === "apply") {
          if (stale) return route.fulfill({ status: 409, json: { error: "The brief changed. Request a fresh proposal." } });
          assert.equal(body.baseText, script);
          assert.equal(body.version, 3);
          return route.fulfill({ json: { record: { ...record, version: 4, state: { ...record.state, stages: { Script: { text: edited, approved: true, shortlist: [] } } } } } });
        }
        return route.abort();
      });
      await page.goto(origin);
      await page.addStyleTag({ content: css });
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
      const field = page.getByLabel("Narration 1", { exact: true });
      const select = async () => {
        await field.focus();
        await field.evaluate((el, offset) => (el as HTMLTextAreaElement).setSelectionRange(offset, offset), script.lastIndexOf("Repeat"));
        for (let n = 0; n < "Repeat".length; n++) await page.keyboard.press("Shift+ArrowRight");
        const suggest = page.getByRole("button", { name: "Suggest edits", exact: true });
        if (phone) await suggest.tap(); else await suggest.click();
        await page.getByText(/Focus: Narration 1/).waitFor();
        await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>("[data-assistant-field]")?.value.includes("saved brief"));
      };
      await select();
      const message = page.getByRole("textbox", { name: "Message", exact: true });
      assert.match(await message.inputValue(), /saved brief/);
      assert.deepEqual(actions, []);
      if (!phone) {
        await field.fill(script + " Changed");
        await page.getByText("Your script or brief changed.", { exact: false }).waitFor();
        assert.equal(await message.evaluate(el => !!el.closest("[inert]")), true);
        await page.getByRole("button", { name: "Clear outdated selection" }).click();
        await page.getByRole("button", { name: "Undo", exact: true }).click();
        await select();
      }
      assert.deepEqual(actions, []);
      await message.fill((await message.inputValue()) + " Keep the rhythm.");
      await page.getByRole("button", { name: "Send", exact: true }).click();
      const apply = page.getByRole("button", { name: "Replace selected text" });
      await apply.waitFor();
      assert.deepEqual(actions, ["send", "advance"]);
      assert.equal(command?.selection?.start, script.lastIndexOf("Repeat"));
      assert.equal(command?.selection?.text, "Repeat");
      assert.match(command?.message ?? "", /Keep the rhythm/);
      assert.equal(command?.researchScope, "internal");
      assert.equal(await page.locator("[data-patch-before]").textContent(), "Repeat");
      assert.equal(await field.inputValue(), script);
      await page.getByText("Rehearse", { exact: true }).waitFor();
      if (phone) {
        stale = true;
        await apply.click();
        await page.getByText(/The brief changed/).waitFor();
        assert.equal(await field.inputValue(), script);
      } else {
        await field.fill(script + " Unsaved");
        await apply.click();
        await page.getByText(/Wait for your script edits/).waitFor();
        assert.deepEqual(actions, ["send", "advance"]);
        await page.getByRole("button", { name: "Undo", exact: true }).click();
        await apply.click();
        await page.waitForFunction(value => document.querySelector("textarea[aria-label='Narration 1']")?.matches(":enabled") &&
          (document.querySelector("textarea[aria-label='Narration 1']") as HTMLTextAreaElement).value === value, edited);
        await page.getByText(/Script review · Draft/).waitFor();
        await page.getByRole("button", { name: "Undo", exact: true }).click();
        assert.equal(await field.inputValue(), script);
        await page.waitForFunction(() => !!(globalThis as any).saved);
        assert.deepEqual(await page.evaluate(() => (globalThis as any).saved), [4, script]);
      }
      assert.deepEqual(actions, ["send", "advance", "apply"]);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); }
});
