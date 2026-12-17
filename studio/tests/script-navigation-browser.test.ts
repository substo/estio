import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";

test("source drafts, earlier answers and Back to source share the same record on desktop and phone", async () => {
  const bundle = await build({
    stdin: { loader: "tsx", resolveDir: process.cwd(), contents: `
      import { createRoot } from "react-dom/client";
      import { StudioTenantProvider } from "./app/(main)/studio/_components/studio-tenant-context";
      import { AgentDraftProvider, useAgentDraft } from "./app/(main)/studio/_components/agent-workspace";
      import { AgentChat } from "./app/(main)/studio/_components/agent-chat";
      import { KnowledgeChatPanel } from "./app/(main)/studio/_components/knowledge-chat-panel";
      import { SourceDraftRefresh, SourceScripts } from "./app/(main)/studio/_components/source-workspace";
      import { SourceTabs } from "./app/(main)/studio/_components/source-tabs";
      import { ScriptNavigation } from "./app/(main)/studio/_components/script-navigation";
      import { scriptSourceLinks } from "./lib/studio/script-navigation";
      const title = "A".repeat(130);
      const source = { id:"video", kind:"reference", title, archived:false };
      const link = { title, kind:"content", archived:false, updatedAt:"2026-12-17T10:00:00Z", hasScript:false };
      const answer = { id:"answer", seq:1, status:"done", message:"Suggest a brief", inputs:{reads:[],checks:[],context:[]},
        result:{reply:"Compare the openings.",choices:[],decisions:[],plan:[],proposals:[]}, activity:[] };
      const record = {id:"old",version:2,state:{schema:1,brief:"",stages:{},history:[]}};
      const returning = new URLSearchParams(location.search).get("returnDraft");
      const links = [{...link,id:"new",briefPreview:"First saved idea"},{...link,id:"old"},{...link,id:"archived",archived:true}];
      const root = createRoot(document.querySelector("#root"));
      function CurrentSession() {
        const session = useAgentDraft();
        globalThis.session = session;
        return <output>{session.record?.id ?? "empty"}</output>;
      }
      globalThis.refreshes = 0;
      globalThis.mount = empty => root.render(<StudioTenantProvider locationId="fixture">
        {location.pathname.startsWith("/studio/library/") ?
          <AgentDraftProvider sourceId="video" initialRecord={null} recordId={null} sessionKey={empty ? "fresh-2" : "fresh"} initialPlan={[]}>
            <CurrentSession />
            <SourceDraftRefresh sourceId="video" />
            <SourceTabs tabs={[{id:"transcript",label:"Source",panel:"Source text"},{id:"script",label:"Script",
              panel:<SourceScripts links={empty ? [] : links} resumeId="new" returning={returning} />}]} />
          </AgentDraftProvider> :
          <AgentDraftProvider recordId="old" initialRecord={record} sessionKey="old" initialPlan={[]}>
            <KnowledgeChatPanel contextKey="fixture" description="Test" chat={<AgentChat locationId="fixture" initialTurns={[answer]} scope="fixture" source={null} provider="location_order" onProvider={()=>{}} scriptEditor={{}} />}>
              <ScriptNavigation sources={scriptSourceLinks([source],"video","old")} canReuseAnswer />
            </KnowledgeChatPanel>
          </AgentDraftProvider>}
      </StudioTenantProvider>);
      mount(false);
    ` },
    bundle: true, write: false, jsx: "automatic", platform: "browser", define: { "process.env.NODE_ENV": JSON.stringify("production") },
    plugins: [{ name: "fixture", setup(plugin) {
      const mocks: Record<string, string> = {
        "next/navigation": "export const useRouter = () => ({refresh() { globalThis.refreshes++; }})",
        "next/link": 'import {createElement} from "react"; export default props => createElement("a",props)',
        "./related-youtube-videos": "export const RelatedYoutubeVideos = () => null",
      };
      plugin.onResolve({ filter: /.*/ }, ({ path }) => path in mocks ? { path, namespace: "fixture" } : undefined);
      plugin.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({ contents: mocks[path], resolveDir: process.cwd() }));
    }}],
  });
  const globals = await postcss([tailwindcss]).process(await readFile("app/globals.css", "utf8"), { from: "app/globals.css" });
  const css = await readFile("components/form/tokens.css", "utf8") + globals.css + await readFile("components/form/form.css", "utf8");
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const width of [1280, 320]) {
      const page = await browser.newPage({ viewport: { width, height: 800 }, hasTouch: width < 400, reducedMotion: "reduce" });
      const errors: string[] = [];
      page.setDefaultTimeout(5000);
      page.on("pageerror", e => errors.push(e.message));
      await page.route("**/*", route => {
        const request = route.request();
        if (request.method() !== "GET") errors.push(request.url());
        if (!request.url().startsWith("https://navigation.fixture.invalid/")) return route.abort();
        if (request.url().endsWith("/fixture.js")) return route.fulfill({ contentType: "text/javascript", body: bundle.outputFiles[0].text });
        if (request.resourceType() !== "document") return route.abort();
        return route.fulfill({ contentType: "text/html", body: '<style>' + css + '</style><main id="root"></main><script src="/fixture.js"></script>' });
      });
      const fits = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "overflow at " + width);
      await page.goto("https://navigation.fixture.invalid/studio/library/video");
      await page.getByRole("tab", { name: "Source" }).press("ArrowRight");
      const rows = page.getByRole("list", { name: "Linked briefs and scripts" }).getByRole("link");
      await rows.first().waitFor();
      assert.equal(await rows.count(), 3);
      assert.equal(await rows.first().getAttribute("href"), "/studio/content/new?mode=script&brief=open");
      assert.match(await rows.last().innerText(), /View archived draft/);
      await fits();
      assert.equal(await page.evaluate(() => {
        for (const sourceId of ["other", "video"]) window.dispatchEvent(new CustomEvent("studio:source-draft-created", { detail: { sourceId } }));
        return (globalThis as any).refreshes;
      }), 1);
      await rows.nth(1).press("Enter");
      await page.waitForURL("**/studio/content/old?mode=script&brief=open");
      const review = page.getByRole("button", { name: "Review answers in Ask AI" });
      await review.press("Enter");
      await page.getByRole("button", { name: "Use as brief" }).waitFor();
      await page.getByText("Compare the openings.").waitFor();
      await fits();
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => document.activeElement?.textContent === "Review answers in Ask AI");
      await page.getByRole("link", { name: /Back to source/ }).click();
      await page.waitForURL("**/studio/library/video?returnDraft=old#script");
      await rows.first().waitFor();
      assert.match(await rows.first().innerText(), /Just viewed/);
      assert.equal(await rows.first().getAttribute("href"), "/studio/content/old?mode=script&brief=open");
      await page.evaluate(() => {
        const w = globalThis as any;
        w.previous = w.session;
        w.mount(true);
      });
      await page.getByText("No ideas or scripts from this source yet.").waitFor();
      await page.evaluate(() => {
        const w = globalThis as any;
        w.previous.setRecord({ id: w.previous.recordId, version: 3, state: { source: { id: "video" } } });
        w.previous.setPlan(["Old plan"]);
        w.previous.setTarget(80);
        w.session.setRecord({ id: w.session.recordId, version: 4, state: { source: { id: "video" } } });
        w.session.setRecord({ id: w.session.recordId, version: 2, state: { source: { id: "video" } } });
      });
      const current = page.getByRole("link", { name: "Open current draft" });
      await current.waitFor();
      const session = await page.evaluate(() => {
        const { recordId, record, plan, target } = (globalThis as any).session;
        return { recordId, record, plan, target };
      });
      assert.equal(session.record.id, session.recordId);
      assert.equal(session.record.version, 4);
      assert.deepEqual(session.plan, []);
      assert.equal(session.target, null);
      assert.equal(await current.getAttribute("href"), "/studio/content/" + session.recordId + "?mode=script&brief=open");
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); }
});
