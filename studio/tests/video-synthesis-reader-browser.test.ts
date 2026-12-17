import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";

const origin = "https://synthesis.fixture.invalid";
const firstId = "3a602ae4-f9e2-449e-878b-0c1a72212c30";

test("saved synthesis, connected evidence and the existing Studio script flow work offline", async () => {
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
      import { createRoot } from "react-dom/client";
      import { FormScope } from "./components/form/scope";
      import { StudioTenantProvider } from "./app/(main)/studio/_components/studio-tenant-context";
      import { SourceTabs } from "./app/(main)/studio/_components/source-tabs";
      import { SourceKnowledgeActions } from "./app/(main)/studio/_components/source-knowledge-actions";
      import { KnowledgeChatPanel } from "./app/(main)/studio/_components/knowledge-chat-panel";
      import { AgentDraftProvider, DraftPanel } from "./app/(main)/studio/_components/agent-workspace";
      import { SourceWorkspaceProvider, SourceWorkArea, SourceDraftRefresh } from "./app/(main)/studio/_components/source-workspace";
      import { SourceAssistant } from "./app/(main)/studio/_components/source-assistant";
      import { videoTakeawaysView, videoReuseScope } from "./app/(main)/studio/_components/video-takeaways-view";
      import { skewedVideoOutline } from "./studio/tests/video-knowledge-fixtures";

      const root = createRoot(document.querySelector("#root"));
      const source = { id: "fixture-video", version: 1, title: "Exhibit design", hasText: true };
      const evidence = { source, inputs: [{ mode: "record_text", inputId: "transcript", label: "Transcript" }] };
      const draftId = "aaffe3ca-f0b3-4f90-b2d0-999a9a9a9aaa";
      const draft = { id: draftId, version: 5, templateId: null, state: { schema: 1, source, brief: "",
        direction: { choice: "conversation", publisher: "", viewer: "", goal: "", angle: "", rationale: "" },
        stages: { Title: { text: "Earlier draft title", shortlist: [] } }, history: [] } };
      globalThis.fixtureDraft = draft;
      function display(state) {
        const id = state.replacement ? "3a602ae4-f9e2-449e-878b-0c1a72212c31" : ${JSON.stringify(firstId)};
        const outline = skewedVideoOutline(id);
        const key = (part, index) => "finding:" + outline.batches[part].reviewId + ":" + index;
        outline.batches.forEach((batch, index) => { batch.reviewId = id.slice(0, -4) + String(index).padStart(4, "0"); });
        const first = key(0, 0), later = key(7, 1), third = key(11, 1);
        const missing = key(1, 9);
        const block = (title, text, refs) => ({ title, text, refs });
        const overview = block("Test competing exhibit layouts first", "Use a quick comparison to choose a layout. Make the winner your reusable rule.", [first, first, later]);
        const concepts = [
          { ...block("From test to rule", "Compare layouts before deciding what to repeat.", [first, later]),
            kind: "method", steps: [block("Compare layouts", "Try two layouts in the same space.", [first]), block("Save the winner", "Use the comparison to set a rule.", [later])],
            details: [block("Condition", "Keep the available floor space fixed.", [third])] },
          { ...block("A disagreement about space", "Mira favors more room. Jo favors more exhibits.", [first, later]), kind: "viewpoint",
            steps: [block("Viewpoint fixture must not become a step", "Do not show this as a step.", [first])],
            details: [
              block("Mira’s view", "Mira wants room to pause.", [first]),
              block("Jo’s view", "Jo prefers to show more work when space permits.", [later]),
              block("A missing observation", "There is no saved comparison for a large room.", [missing]),
            ] },
        ];
        const ideas = [
          { title: "Test a blank gallery", angle: "Compare two layouts for an empty room.", hook: "What if the smallest change creates the most room?", payoff: "Show the better route through the room.", refs: [first, later, later] },
          { title: "Test evening access", angle: "Compare how visitors use the space after dark.", hook: "The view changes when the lights go down.", payoff: "Show where people pause.", refs: [third] },
          { title: "Needs another quote", angle: "Try a larger space.", hook: "Would it scale?", payoff: "Find the limit.", refs: [missing] },
        ];
        if (state.status) outline.synthesis = { status: state.status, completed: 1, total: 3, result: { overview, concepts, ideas } };
        if (state.stale) outline.stale = true;
        const view = state.none ? null : videoTakeawaysView(outline);
        const readOnly = Boolean(state.readOnly);
        const knowledge = <SourceKnowledgeActions evidence={state.none ? null : evidence} view={view} readError={Boolean(state.error)}
          canStart={!readOnly} canCreate={!readOnly} canShare={!readOnly} brandScope={state.other ? "fixture:other" : "fixture:user"} brandName="Exhibit Works" personalScope={state.other ? "fixture:other:video" : "fixture:user:video"} videoId="fixture0001" />;
        root.render(<FormScope theme={state.dark ? "dark" : "light"}><StudioTenantProvider locationId="fixture">
          <SourceWorkspaceProvider videoBriefScope={!readOnly && !state.error ? videoReuseScope(view) : null}>
            <SourceDraftRefresh sourceId={source.id} />
            <AgentDraftProvider sourceId={source.id} recordId={draftId} initialRecord={draft} initialPlan={[]} sessionKey="fixture-draft">
              <KnowledgeChatPanel contextKey="fixture-user-video" description={source.title} openOnDesktop
                chat={<SourceAssistant locationId="fixture" sourceId={source.id} version={1} sourceTitle={source.title}
                  initialRuns={[]} canCreate canTemplate={false} canRelated={false} archived={false} hasEvidence
                  agent={{ source, turns: [], newDraftHref: "/?new=1", scope: "fixture", sessionKey: "fixture-draft", resume: null }} />}>
                <SourceWorkArea research={<SourceTabs initial="knowledge" tabs={[
                  { id: "knowledge", label: "Knowledge", panel: knowledge },
                  { id: "script", label: "Script", panel: <p>Source script tab</p> },
                  { id: "notes", label: "My notes", panel: <label>My notes<textarea defaultValue="Keep my notes" /></label> },
                ]} />} creation={<DraftPanel />} />
              </KnowledgeChatPanel>
            </AgentDraftProvider>
          </SourceWorkspaceProvider>
        </StudioTenantProvider></FormScope>);
      }
      globalThis.display = state => { sessionStorage.setItem("fixture-view", JSON.stringify(state)); display(state); };
      display(JSON.parse(sessionStorage.getItem("fixture-view") ?? '{"status":"ready"}'));
    ` },
    bundle: true, write: false, jsx: "automatic", platform: "browser",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    plugins: [{
      name: "fixture-server-boundaries",
      setup(plugin) {
        const mocks: Record<string, string> = {
          "./video-remember-dialog": "export const VideoRememberDialog = () => null;",
          "next/navigation": "const router = { refresh() { globalThis.refreshes = (globalThis.refreshes || 0) + 1; }, push() {} }; export const useRouter = () => router;",
          "next/link": 'import { createElement } from "react"; export default props => createElement("a", props);',
          "next/image": "export default () => null;",
          "../(tenant)/library/note-actions": "export const saveSourceNoteAction = () => { throw Error('Unexpected note save'); };",
          "../(tenant)/knowledge/subjects/[subjectId]/settings/source-controls": "export const AnalysisRouteNote = () => null;",
          "./related-youtube-videos": "export const RelatedYoutubeVideos = () => null;",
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
    for (const viewport of [{ width: 1280, height: 850 }, { width: 1024, height: 768 }, { width: 360, height: 700 }, { width: 320, height: 640 }]) {
      const phone = viewport.width < 400;
      const touch = phone || viewport.width === 1024;
      const page = await browser.newPage({ viewport, hasTouch: touch, isMobile: phone, reducedMotion: "reduce" });
      page.setDefaultTimeout(7500);
      await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin });
      const errors: string[] = [];
      const writes: Array<Record<string, unknown>> = [];
      let extraction = { status: 503, json: { error: "Result unconfirmed" } as object };
      let firstSend = true;
      const rounds = new Map<string, string>();
      const completed = new Map<string, object>();
      const scopes = new Map<string, object>();
      let failedMessage = "";
      let failAdvance = false;
      let failSend = false;
      let loseConfirmation = false;
      let stale = false;
      let releaseExtraction: (() => void) | undefined;
      page.on("pageerror", error => errors.push(error.message));
      await page.route("**/*", async route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort();
        if (url.pathname === "/fixture.js") return route.fulfill({ contentType: "text/javascript", body: bundle.outputFiles[0].text });
        if (url.pathname === "/style.css") return route.fulfill({ contentType: "text/css", body: css });
        if (url.pathname === "/api/studio/knowledge/research-readiness") return route.fulfill({ json: { ready: true } });
        if (url.pathname === "/studio/assistant/memory/api") {
          assert.equal(route.request().headers()["x-studio-tenant"], "fixture");
          if (route.request().method() === "POST") writes.push(route.request().postDataJSON());
          return route.fulfill({ json: { version: 0, notes: [] } });
        }
        if (url.pathname === "/studio/assistant/agent/api" && route.request().method() === "GET") {
          const id = url.searchParams.get("turnId")!;
          if (stale) return route.fulfill({ json: { turn: { id, status: "running", videoScope: { ...scopes.get(id), revision: "wrong" } } } });
          if (completed.has(id)) return route.fulfill({ json: completed.get(id) });
          if (rounds.has(id)) return route.fulfill({ json: { turn: { id, status: "running", videoScope: scopes.get(id), activity: [] } } });
          return route.fulfill({ status: 404, json: { error: "Missing turn" } });
        }
        if (route.request().method() === "POST") {
          const body = route.request().postDataJSON();
          writes.push(body);
          if (url.pathname === "/studio/knowledge/extractions/api") {
            if (extraction.status === 503 && !releaseExtraction) {
              await new Promise<void>(resolve => { releaseExtraction = resolve; });
            }
            return route.fulfill(extraction);
          }
          if (url.pathname === "/studio/assistant/agent/api") {
            if (body.action === "send") {
              if (body.videoBrief?.creative?.direction?.includes("Concept proposal")) {
                if (failSend) { failSend = false; return route.fulfill({status: 503, json: {error: "Uncertain"}}); }
                rounds.set(body.turnId, body.recordId);
                const { creative, ...scope } = body.videoBrief;
                scopes.set(body.turnId, { ...scope, recordId: body.recordId, sourceId: "fixture-video" });
                if (loseConfirmation) {
                  loseConfirmation = false;
                  return route.fulfill({status: 503, json: {error: "Lost response after admission"}});
                }
                return route.fulfill({ json: { turnId: body.turnId, recordId: body.recordId } });
              }
              if (firstSend) { firstSend = false; return route.fulfill({ status: 503, json: { error: "Send could not be confirmed." } }); }
              return route.fulfill({ json: { turnId: body.turnId } });
            }
            if (body.action === "advance" && rounds.has(body.turnId)) {
              if (failAdvance) { failAdvance = false; return route.fulfill({status: 503, json: {error: "Offline"}}); }
              if (failedMessage) {
                const turn = { id: body.turnId, seq: rounds.size, status: "failed", message: failedMessage, activity: [],
                  error: "Studio could not queue this request. Your draft is saved. Try again.", videoScope: scopes.get(body.turnId) };
                failedMessage = "";
                completed.set(body.turnId, { turn });
                return route.fulfill({ json: { turn } });
              }
              completed.set(body.turnId, { turn: {
                id: body.turnId, seq: rounds.size, status: "done", message: "Machine words", activity: [],
                videoScope: scopes.get(body.turnId), memoryLocation: rounds.size > 6 ? undefined : "Exhibit Works", inputs: { context: [] },
                result: { reply: "Which space can you show?", memorySuggestions: [{ kind: "preference", text: "Machine words" }],
                  decisions: [{key:"avoid",basis:"Machine words"}], choices: ["A portable exhibit", "A large hall"], proposals: [
                  {stage:"Concept", text:"Title: Exhibit " + rounds.size + "\nPremise: Compare layouts.\nAudience: Families\nSpoken opening: Which route?\nPayoff: Show a shorter path.", rationale:"Compare", verify:[]},
                ] },
              } });
              return route.fulfill({ json: completed.get(body.turnId) });
            }
            const record = await page.evaluate(() => (globalThis as any).fixtureDraft);
            if (body.action === "advance") return route.fulfill({ json: { record, turn: {
              id: body.turnId, seq: 1, status: "done", message: "Develop the selected brief.", activity: [],
              result: { reply: "Review this script.", plan: [], decisions: [], choices: [], proposals: [{ stage: "Script", text: "Compare two routes through the exhibit.", rationale: "It demonstrates the difference.", evidence: [], verify: [] }] },
              inputs: { reads: [], context: [], checks: [] },
            } } });
            if (body.action === "apply") return route.fulfill({ json: { record: { ...record, version: 6, state: {
              ...record.state, stages: { ...record.state.stages, Script: { text: "Compare two routes through the exhibit.", shortlist: [] } },
            } } } });
          }
          if (url.pathname === "/studio/assistant/brief/api") return route.fulfill({json: {recordId: body.recordId}});
          return route.fulfill({ status: 400, json: { error: "Unexpected fixture command" } });
        }
        if (url.pathname.startsWith("/studio/content/")) return route.fulfill({ contentType:"text/html", body:"Editor" });
        if (url.pathname !== "/") return route.fulfill({ status: 503, json: { error: "Offline fixture" } });
        return route.fulfill({ contentType: "text/html", body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root" class="p-3"></div><script src="/fixture.js"></script>' });
      });
      const show = (state: object) => page.evaluate(value => (globalThis as any).display(value), state);
      const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
      await page.addInitScript(() => {
        (window as any).SpeechRecognition = class {
          onresult!: (event: unknown) => void;
          onend!: () => void;
          stop() { this.onend(); }
          start() {
            this.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: "Avoid evening visits." }], { isFinal: true })] });
            this.onend();
          }
        };
      });
      await page.goto(origin);
      const overview = page.getByRole("region", { name: "Video overview" });
      const concepts = page.getByRole("region", { name: "Connected concepts" });
      const dock = page.locator("[data-ask-ai]:visible");
      const brainstorm = dock.getByRole("region", { name: "Brainstorm" });
      const ensurePanel = async () => {
        if (phone) await page.getByRole("button", { name: "Ask AI", exact: true }).click();
        await dock.waitFor();
      };
      await overview.getByRole("heading", { name: "Test competing exhibit layouts first" }).waitFor()
        .catch(error => assert.fail([error.message, ...errors].join("\n")));
      assert.ok((await overview.boundingBox())!.y < viewport.height);
      assert.equal(await noOverflow(), true);
      assert.equal(await page.getByRole("region", { name: "Video map" }).count(), 0);
      assert.equal(await overview.getByRole("button", { name: /^Quote/ }).count(), 2);

      const laterQuote = overview.getByRole("button", { name: "Quote 30", exact: true });
      if (touch) await laterQuote.tap(); else await laterQuote.hover();
      const quoteDialog = page.getByRole("dialog", { name: "Quote 30" });
      await quoteDialog.getByText("“Exact sample passage 30.”").waitFor();
      const bounds = (await quoteDialog.boundingBox())!;
      assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= viewport.width + 1);
      await page.keyboard.press("Escape");
      await quoteDialog.waitFor({ state: "hidden" });
      await laterQuote.focus();
      await page.keyboard.press("Enter");
      await quoteDialog.getByText("“Exact sample passage 30.”").waitFor();
      await page.keyboard.press("Escape");

      const method = concepts.locator("summary").filter({ hasText: "From test to rule" });
      await method.focus();
      await page.keyboard.press("Enter");
      const steps = concepts.getByRole("list", { name: "Method steps" });
      assert.equal(await steps.getByRole("listitem").count(), 2);
      await concepts.locator("summary").filter({ hasText: "A disagreement about space" }).click();
      await concepts.getByText("Jo prefers to show more work when space permits.", { exact: false }).waitFor();
      await concepts.getByText("Quotes unavailable", { exact: true }).waitFor();
      assert.equal(await concepts.getByText("Viewpoint fixture must not become a step").count(), 0);

      await concepts.getByRole("button", { name: "Apply this concept" }).first().click();
      const apply = page.getByRole("dialog", { name: "From test to rule" });
      const goal = apply.getByRole("textbox", { name: "Goal", exact: true });
      await goal.waitFor();
      assert.equal(await goal.evaluate(el => el === document.activeElement), true);
      await goal.fill("Lay out my small library.");
      await apply.getByLabel("Tool and constraints").fill("Use floor tape.");
      await apply.getByRole("button", { name: "Copy brief" }).click();
      await apply.getByText("Brief copied.").waitFor();
      assert.match(await page.evaluate(() => navigator.clipboard.readText()), /Lay out my small library[\s\S]*Use floor tape[\s\S]*1\. Compare layouts[\s\S]*2\. Save the winner[\s\S]*Keep the available floor space fixed[\s\S]*Exact sample passage 30\./);
      await page.keyboard.press("Escape");
      await apply.waitFor({ state: "hidden" });
      assert.equal(await concepts.getByRole("button", { name: "Apply this concept" }).first().evaluate(el => el === document.activeElement), true);

      const rawPoints = page.getByRole("button", {name: "All saved points (62)"});
      const archive = page.locator('details[aria-label="Video analysis suggestions"]');
      const openArchive = async () => {
        if (await rawPoints.getAttribute("aria-expanded") !== "true") await rawPoints.click();
        if (!await archive.evaluate(el => (el as HTMLDetailsElement).open)) await archive.locator("summary").first().click();
      };
      const knowledge = page.getByRole("tabpanel", { name: "Knowledge" });
      assert.equal(await knowledge.getByRole("region", { name: "Brainstorm" }).count(), 0);
      assert.equal(await brainstorm.getByText("Test evening access").count(), 0);
      assert.equal(await archive.isVisible(), false);
      const reread = page.getByRole("button", {name:"Read again",exact:true});
      await reread.click();
      await page.getByRole("button", {name:"Find key points again"}).waitFor();
      await page.getByRole("button", {name:"Hide options",exact:true}).click();
      await rawPoints.focus();
      await page.keyboard.press("Enter");
      await page.getByRole("region", { name: "Video map" }).waitFor();
      await rawPoints.click();
      assert.equal(await page.getByRole("region", { name: "Video map" }).count(), 0);
      await concepts.getByRole("button", { name: "Apply this concept" }).first().click();
      await apply.getByRole("button", { name: "Open in Studio" }).click();
      await page.getByRole("button", { name: "Review brief" }).waitFor();
      assert.equal(writes.length, 0);
      await page.getByRole("button", { name: "Review brief" }).click();
      await page.getByText("Brief from Knowledge", { exact: true }).waitFor();
      await page.getByRole("button", { name: "Remove brief" }).click();
      await page.getByRole("button", { name: "Back to source research" }).click();
      if (phone) {
        await page.keyboard.press("Escape");
        await page.locator('[role="dialog"][data-ask-ai]').waitFor({ state: "hidden" });
      }

      await openArchive();
      const short = archive.getByRole("button", { name: "Shortlist Test a blank gallery" });
      await short.click();
      assert.equal(await short.getAttribute("aria-pressed"), "true");
      await page.reload();
      await openArchive();
      await short.waitFor();
      await page.waitForFunction(() => document.querySelector('[aria-label="Shortlist Test a blank gallery"]')?.getAttribute("aria-pressed") === "true");
      assert.equal(writes.length, 0);
      await archive.getByText("Needs another quote", { exact: true }).click();
      await archive.getByRole("article").filter({ hasText: "Needs another quote" }).getByRole("button", { name: "Develop this idea" }).click();
      const incompleteBrief = page.getByRole("dialog", { name: "Needs another quote" });
      assert.equal(await incompleteBrief.getByRole("button", { name: "Open in Studio" }).isDisabled(), true);
      assert.equal(await incompleteBrief.getByRole("button", { name: "Copy brief" }).isDisabled(), true);
      await page.keyboard.press("Escape");
      await incompleteBrief.waitFor({ state: "hidden" });

      await page.getByRole("tab", { name: "My notes" }).click();
      const notes = page.getByRole("textbox", { name: "My notes" });
      await notes.fill("My unsaved note");
      await page.getByRole("tab", { name: "Knowledge" }).click();
      const selected = archive.getByRole("article").filter({ hasText: "Test a blank gallery" });
      const develop = selected.getByRole("button", { name: "Develop this idea" });
      await openArchive();
      await selected.locator("summary").click();
      await develop.click();
      const brief = page.getByRole("dialog", { name: "Test a blank gallery" });
      const briefGoal = brief.getByRole("textbox", { name: "Goal", exact: true });
      await briefGoal.fill("Show why an open path works.");
      await brief.getByLabel("Audience").fill("Volunteer exhibit hosts");
      await brief.getByLabel("Tool and constraints").fill("Use painter’s tape.");
      assert.equal(await brief.getByText("Use a quick comparison to choose a layout.", { exact: false }).count(), 0);
      await show({ status: "ready", error: true });
      await brief.waitFor({ state: "hidden" });
      await page.getByText("Studio could not check the latest progress").waitFor();
      await show({ status: "ready" });
      await develop.focus();
      await page.keyboard.press("Enter");
      await brief.waitFor().catch(async error => assert.fail([error.message, ...errors, await develop.getAttribute("data-state"), await page.locator("body").innerText()].join("\n")));
      assert.equal(await briefGoal.inputValue(), "Show why an open path works.");
      await brief.getByRole("button", { name: "Open in Studio" }).click();
      await page.getByRole("button", { name: "Review brief" }).waitFor();
      assert.match(page.url(), /mode=create/);
      const composer = page.getByRole("textbox", { name: "Message", exact: true });
      assert.equal(await composer.inputValue(), "");
      assert.equal(writes.length, 0);
      await composer.fill("Draft the first scene.");
      await show({ status: "ready", stale: true });
      await page.getByText("Reopen the brief in Knowledge or remove it in Assistant settings.", { exact: true }).waitFor();
      assert.equal(await page.getByText("Brief from Knowledge", { exact: true }).count(), 0);
      assert.equal(await composer.inputValue(), "Draft the first scene.");
      await show({ status: "ready" });
      await page.getByRole("button", { name: "Review brief" }).waitFor();
      await page.getByRole("button", { name: "Back to source research" }).click();
      if (phone) {
        await page.keyboard.press("Escape");
        await page.locator('[role="dialog"][data-ask-ai]').waitFor({ state: "hidden" });
      }
      await page.getByRole("tab", { name: "My notes" }).click();
      assert.equal(await notes.inputValue(), "My unsaved note");
      await page.getByRole("tab", { name: "Knowledge" }).click();
      await openArchive();
      await selected.locator("summary").click();
      await develop.click();
      await brief.getByRole("button", { name: "Open in Studio" }).click();
      await composer.waitFor();
      assert.equal(await composer.inputValue(), "Draft the first scene.");
      assert.equal(writes.length, 0);
      const send = page.getByRole("button", { name: "Send", exact: true });
      await send.click();
      await page.getByText("Send could not be confirmed.").waitFor();
      assert.equal(await composer.inputValue(), "Draft the first scene.");
      await send.click();
      await page.getByRole("button", { name: "Use as Script" }).waitFor()
        .catch(error => assert.fail([error.message, ...errors, JSON.stringify(writes)].join("\n")));
      const sends = writes.filter(write => write.action === "send");
      assert.equal(sends.length, 2);
      assert.deepEqual(sends[0], sends[1]);
      assert.equal(sends[0].version, 1);
      const sentBrief = sends[0].videoBrief as { outlineId: string; sourceVersion: number; kind: string; index: number;
        revision: string; creative: Record<string, string> };
      assert.equal(sentBrief.outlineId, firstId);
      assert.equal(sentBrief.sourceVersion, 1);
      assert.equal(sentBrief.kind, "idea");
      assert.equal(sentBrief.index, 0);
      assert.match(sentBrief.revision, /^[a-f0-9]{64}$/);
      assert.equal(sentBrief.creative.goal, "Show why an open path works.");
      assert.equal(sentBrief.creative.audience, "Volunteer exhibit hosts");
      assert.equal(sentBrief.creative.constraints, "Use painter’s tape.");
      assert.equal(sends[0].message, "Draft the first scene.");
      assert.equal("selections" in sentBrief, false);
      assert.equal(writes.filter(write => write.action === "apply").length, 0);
      await page.getByRole("button", { name: "Use as Script" }).click();
      await page.getByRole("button", { name: "In your draft" }).waitFor();
      assert.equal(writes.filter(write => write.action === "apply").length, 1);
      assert.equal(await noOverflow(), true);

      await page.getByRole("button", { name: "Back to source research" }).click();
      if (phone) {
        await page.keyboard.press("Escape");
        await page.locator('[role="dialog"][data-ask-ai]').waitFor({ state: "hidden" });
      }
      const evening = archive.getByText("Test evening access", { exact: true });
      const dismiss = archive.getByRole("button", { name: "Dismiss Test evening access" });
      await dismiss.click();
      await evening.waitFor({ state: "hidden" });
      await archive.getByRole("button", { name: "Undo" }).click();
      await evening.waitFor();
      if (touch) {
        const session = await page.context().newCDPSession(page);
        await evening.scrollIntoViewIfNeeded();
        const rect = (await evening.boundingBox())!;
        const point = { x: rect.x + rect.width - 6, y: rect.y + rect.height / 2 };
        await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
        await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ ...point, x: point.x - 78 }] });
        await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await session.detach();
      } else {
        await dismiss.focus();
        await page.keyboard.press("Enter");
      }
      await dismiss.waitFor({ state: "hidden" });
      await archive.getByRole("button", { name: "Dismiss Needs another quote" }).click();
      await archive.getByRole("button", { name: "Dismiss Test a blank gallery" }).click();
      await archive.getByText("All ideas dismissed.").waitFor();
      await archive.getByRole("button", { name: "Undo" }).click();
      assert.equal(await short.getAttribute("aria-pressed"), "true");
      await archive.getByRole("button", { name: "Undo" }).click();
      const beforeBrainstorm = writes.length;
      await page.reload();
      await openArchive();
      await archive.getByText("Dismissed (1)").waitFor();
      await rawPoints.click();
      await page.evaluate(() => {
        (globalThis as any).draftEvents = [];
        window.addEventListener("studio:source-draft-created", e => (globalThis as any).draftEvents.push((e as CustomEvent).detail.sourceId));
      });
      const draftRefreshes = () => page.evaluate(() => (globalThis as any).refreshes ?? 0);
      const beforeFirstSend = await draftRefreshes();
      await ensurePanel();
      const question = dock.locator("textarea[data-assistant-field]:visible");
      await question.fill("Keep my unsent question.");
      const start = brainstorm.getByRole("button", { name: "Brainstorm", exact: true });
      await start.press("Enter");
      await brainstorm.getByText("Exhibit 1", {exact:true}).waitFor();
      assert.equal(await question.count(), 0);
      if (!phone) {
        const left = (await knowledge.boundingBox())!;
        const right = (await dock.boundingBox())!;
        assert.ok(left.x + left.width <= right.x);
        assert.ok(Math.abs(left.width - right.width) <= 2);
        assert.ok(await rawPoints.isVisible());
      }
      await start.click();
      const request = writes.filter(write => write.action === "send").at(-1)!;
      assert.match(String(request.message), /Suggest three video ideas for my audience/);
      assert.equal(request.provider, "subscription");
      assert.equal(request.confirmPaid, false);
      assert.equal(request.researchScope, "internal");
      assert.equal(writes.length, beforeBrainstorm + 2);
      const handoff = request.videoBrief as typeof sentBrief;
      assert.equal(handoff.kind, "overview");
      assert.deepEqual((request.videoBrief as { conceptIndexes?: number[] }).conceptIndexes, [0]);
      assert.equal((request.videoBrief as {brainstormRound?: boolean}).brainstormRound, true);
      assert.match(handoff.creative.goal, /Exhibit Works/);
      assert.match(handoff.creative.direction, /What I liked.*Test a blank gallery/);
      assert.match(handoff.creative.direction, /Avoid these angles.*Test evening access/);
      await brainstorm.getByRole("button", {name: "Save for later: Exhibit 1"}).click();
      await brainstorm.getByRole("button", { name: "Chat", exact: true }).click();
      assert.equal(await question.inputValue(), "Keep my unsent question.");
      await brainstorm.getByRole("button", {name: "Resume brainstorm"}).click();
      assert.equal(writes.length, beforeBrainstorm + 2);
      await brainstorm.getByRole("button", {name:"Context", exact:true}).click();
      await brainstorm.getByLabel("Direction for this brand", {exact:true}).fill("Our portable exhibit kit");
      await brainstorm.getByRole("button", {name:"Remember on this device"}).click();
      await brainstorm.getByLabel("Feedback", {exact:true}).fill("Show families.");
      await brainstorm.getByRole("button", {name:"Dictate Feedback"}).click();
      await brainstorm.getByRole("button", {name:"New ideas", exact:true}).click();
      await brainstorm.getByText("Exhibit 2", {exact:true}).waitFor();
      const next = writes.filter(write => write.action === "send").at(-1)!;
      assert.equal(next.recordId, request.recordId);
      assert.equal(await draftRefreshes(), beforeFirstSend + 1, "only the first admitted turn refreshes the source list");
      assert.equal(next.message, "Show families. Avoid evening visits.");
      assert.equal((next.videoBrief as typeof sentBrief).creative.example, "Our portable exhibit kit");
      assert.equal(await noOverflow(), true);
      const review = brainstorm.getByRole("button", { name: "Review preferences for team" });
      await review.press("Enter");
      const memory = page.getByRole("dialog", { name: /Studio memory/ });
      await memory.getByRole("button", { name: /Show families. Avoid evening visits/ }).click();
      assert.equal(await memory.getByRole("textbox").inputValue(), "Show families. Avoid evening visits.");
      assert.equal(await memory.getByRole("combobox").inputValue(), "preference");
      assert.doesNotMatch(await memory.innerText(), /Machine words|Exhibit 2|A large hall/);
      assert.equal(writes.filter(w => w.action === "save").length, 0);
      await memory.getByRole("button", {name:"Save for team"}).press("Enter");
      await memory.getByText("Saved for future chats.").waitFor();
      assert.deepEqual(writes.at(-1), {action:"save", kind:"preference", text:"Show families. Avoid evening visits.", id:null, version:0});
      await page.keyboard.press("Escape");
      await memory.waitFor({state:"hidden"});
      await brainstorm.getByRole("button", {name:"A large hall"}).click();
      await brainstorm.getByText("Exhibit 3", {exact:true}).waitFor();
      failAdvance = true;
      if (touch) {
        const cdp = await page.context().newCDPSession(page);
        const title = brainstorm.getByText("Exhibit 3", {exact:true});
        await title.scrollIntoViewIfNeeded();
        const rect = (await title.boundingBox())!;
        const point = { x: rect.x + rect.width - 6, y: rect.y + rect.height / 2 };
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ ...point, x: point.x - 105 }] });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await cdp.detach();
      } else await brainstorm.getByRole("button", {name:"Reject Exhibit 3"}).press("Enter");
      const retry = brainstorm.getByRole("button", {name:"Retry same request"});
      await retry.waitFor();
      const lastAdvance = writes.at(-1);
      await retry.click();
      await brainstorm.getByText("Exhibit 4", {exact:true}).waitFor();
      assert.match(String(writes.filter(w => w.action === "send").at(-1)?.message), /Drop this direction.*\nTitle: Exhibit 3/);
      assert.deepEqual(writes.at(-1), lastAdvance);
      assert.equal(writes.slice(-2).every(w => w.action === "advance"), true);
      assert.deepEqual(await page.evaluate(() => (globalThis as any).draftEvents), ["fixture-video"]);
      await brainstorm.getByLabel("Feedback", {exact:true}).fill("Keep mornings.");
      const storage = await page.evaluate(() => Object.entries(localStorage).find(([key]) => key.endsWith(":rounds"))![1]);
      assert.doesNotMatch(storage, /Keep mornings|Exhibit|Show families|Machine words/);
      await brainstorm.getByLabel("Use internet research").check();
      const completedWrites = writes.length;
      await page.reload();
      await dock.waitFor();
      await brainstorm.getByRole("button", { name: "Resume brainstorm" }).click();
      await brainstorm.getByText("Exhibit 4", {exact:true}).waitFor();
      await brainstorm.getByRole("button", {name:"Context", exact:true}).click();
      await brainstorm.getByText("Avoid · Exhibit 3").waitFor();
      assert.equal(await brainstorm.getByLabel("Feedback", {exact:true}).inputValue(), "Keep mornings.");
      assert.equal(await brainstorm.getByLabel("Use internet research").isChecked(), false);
      assert.equal(await brainstorm.getByLabel("Direction for this brand", {exact:true}).inputValue(), "Our portable exhibit kit");
      await brainstorm.getByLabel("Previous rounds").selectOption({index: 2});
      await brainstorm.getByText("Exhibit 3", {exact:true}).waitFor();
      assert.equal(await brainstorm.getByRole("button", {name:"Reject Exhibit 3"}).getAttribute("aria-pressed"), "true");
      assert.equal(writes.length, completedWrites);
      failSend = true;
      await brainstorm.getByRole("button", {name:"More like Exhibit 3"}).click();
      await retry.waitFor();
      const sent = writes.at(-1);
      assert.match(String(sent?.message), /Keep mornings.*\nRecent preferences.*Keep.*Exhibit 3/);
      assert.doesNotMatch(String(sent?.message), /Avoid.*Exhibit 3/);
      assert.equal(sent?.researchScope, "internal");
      assert.equal(await brainstorm.getByLabel("Previous rounds").isDisabled(), true);
      await brainstorm.getByLabel("Feedback", {exact:true}).fill("A newer note");
      await retry.click();
      await brainstorm.getByText("Exhibit 5", {exact:true}).waitFor();
      assert.deepEqual(writes.at(-2), sent);
      assert.equal(await brainstorm.getByLabel("Feedback", {exact:true}).inputValue(), "A newer note");
      await brainstorm.getByRole("button", {name:"Forget feedback on Exhibit 3"}).click();
      await brainstorm.getByLabel("Use internet research").check();
      await brainstorm.getByRole("button", {name:"New ideas", exact:true}).click();
      await brainstorm.getByText("Exhibit 6", {exact:true}).waitFor();
      assert.equal(writes.at(-2)?.message, "A newer note");
      assert.equal(writes.at(-2)?.researchScope, "internal_and_web");
      const afterFeedback = writes.length;
      await show({status: "ready", other: true});
      await brainstorm.getByRole("button", {name:"Brainstorm", exact:true}).waitFor();
      if (viewport.width === 1280) {
        await brainstorm.getByText("Add a goal (optional)").click();
        await brainstorm.getByRole("button", {name:"Dictate What interests you?"}).click();
        await brainstorm.getByRole("button", {name:"From test to rule"}).click();
        assert.equal(writes.length, afterFeedback);
        loseConfirmation = true;
        await brainstorm.getByRole("button", {name:"Brainstorm", exact:true}).click();
        await retry.waitFor();
        const original = writes.at(-1)!;
        await retry.click();
        await brainstorm.getByText("Exhibit 7", {exact:true}).waitFor();
        assert.equal(writes.length, afterFeedback + 2);
        assert.deepEqual(writes.at(-1), {action:"advance", turnId:original.turnId});
        assert.equal(original.researchScope, "internal");
        assert.match(String(original.message), /Avoid evening visits/);
        assert.equal((original.videoBrief as {kind: string}).kind, "concept");
        assert.notEqual(original.recordId, request.recordId);
        await brainstorm.getByRole("button", {name:"Context", exact:true}).click();
        const direction = brainstorm.getByLabel("Direction for this brand", {exact:true});
        assert.equal(await direction.inputValue(), "");
        const scopePicker = brainstorm.getByLabel("Video material");
        await scopePicker.selectOption("overview");
        await brainstorm.getByRole("button", {name:"Context", exact:true}).click();
        await brainstorm.getByRole("button", {name:"Include all supported concepts"}).click();
        await brainstorm.getByRole("button", {name:"Context", exact:true}).click();
        assert.equal(await scopePicker.inputValue(), "automatic");
        assert.equal(writes.length, afterFeedback + 2);
        await direction.fill("Hands-on exhibits.");
        await brainstorm.getByRole("button", {name:"Dictate Direction for this brand"}).click();
        assert.equal(await direction.inputValue(), "Hands-on exhibits. Avoid evening visits.");
        await brainstorm.getByRole("button", {name:"Remember on this device"}).click();
        await direction.fill("Weekdays only.");
        await brainstorm.getByRole("button", {name:"Remember on this device"}).click();
        assert.equal(await review.count(), 0);
        assert.equal(await brainstorm.getByRole("button", {name:"Manage memory"}).count(), 0);
        await brainstorm.getByRole("button", {name:"Forget direction"}).click();
        assert.equal(await direction.inputValue(), "");
        assert.equal(writes.length, afterFeedback + 2);
        failedMessage = "Focus on access";
        await brainstorm.getByLabel("Feedback", {exact:true}).fill(failedMessage);
        await brainstorm.getByRole("button", {name:"New ideas", exact:true}).click();
        await brainstorm.getByRole("button", {name:"Try again", exact:true}).waitFor();
        const failedRound = writes.at(-2)!;
        await brainstorm.getByLabel("Feedback", {exact:true}).fill("");
        await brainstorm.getByRole("button", {name:"Try again", exact:true}).click();
        await brainstorm.getByText("Exhibit 9", {exact:true}).waitFor();
        assert.equal(writes.at(-2)?.recordId, failedRound.recordId);
        assert.equal(writes.at(-2)?.message, "Focus on access");
        await brainstorm.getByRole("button", {name:"Start fresh"}).click();
        await brainstorm.getByRole("button", {name:"Brainstorm", exact:true}).waitFor();
      }
      const beforeStale = writes.length;
      await show({status: "ready"});
      stale = true;
      await brainstorm.getByRole("button", {name:"Resume brainstorm"}).click();
      await brainstorm.getByText(/no longer matches/).waitFor();
      assert.equal(await brainstorm.getByRole("button", {name:"New ideas"}).isDisabled(), true);
      assert.equal(await brainstorm.getByRole("link", {name:"Open editor"}).count(), 0);
      stale = false;
      await brainstorm.getByLabel("Previous rounds").selectOption({label: "Round 1 · Saved"});
      await brainstorm.getByText("Exhibit 1", {exact:true}).waitFor();
      assert.equal(await brainstorm.getByRole("button", {name: "Save for later: Exhibit 1"}).getAttribute("aria-pressed"), "true");
      assert.equal(writes.length, beforeStale);
      await brainstorm.getByRole("button", {name:"Use idea", exact:true}).click();
      await page.waitForURL("**/studio/content/*?mode=script&brief=open");
      assert.equal(writes.at(-1)?.idea, 0);
      assert.equal(writes.at(-1)?.recordId, request.recordId);
      assert.equal(writes.at(-1)?.turnId, Array.from(rounds.keys())[0]);
      await page.goto(origin);
      if (phone) {
        await dock.waitFor();
        await page.keyboard.press("Escape");
        await dock.waitFor({ state: "hidden" });
      }
      const priorWrites = writes.length;
      await show({ dark: phone });
      const organize = page.getByRole("button", { name: "Organize saved points", exact: true });
      await organize.focus();
      await page.keyboard.press("Enter");
      await page.getByText("Sending request…").waitFor();
      await page.keyboard.press("Enter");
      assert.ok(releaseExtraction);
      releaseExtraction();
      await page.getByText(/Retry to check the same request/).waitFor();
      assert.equal(writes.length, priorWrites + 1);
      extraction = { status: 200, json: { outlineId: firstId } };
      await page.getByRole("button", { name: "Retry organize request" }).click();
      await page.getByText("Request received. Checking progress…").waitFor();
      assert.deepEqual(writes.at(-1), writes.at(-2));
      assert.equal(writes.at(-1)?.action, "synthesizeVideo");
      assert.equal(writes.at(-1)?.outlineId, firstId);
      assert.equal(writes.at(-1)?.confirmPaid, false);
      await show({ status: "queued" });
      await page.getByText("Waiting to organize key points").waitFor();
      await page.clock.install();
      await show({ status: "running" });
      await page.getByText("1 of 3 stages complete").waitFor();
      await page.getByText(/Studio will connect 62 saved points/).waitFor();
      assert.equal(await page.getByText("Finished reading").count(), 0);
      const refreshes = () => page.evaluate(() => (globalThis as any).refreshes ?? 0);
      const before = await refreshes();
      await page.clock.runFor(4500);
      assert.ok(await refreshes() > before);
      await show({ status: "failed" });
      await page.getByRole("button", { name: "Try organizing again" }).waitFor();
      const stopped = await refreshes();
      await page.clock.runFor(6000);
      assert.equal(await refreshes(), stopped);
      await page.clock.resume();
      extraction = { status: 403, json: { error: "Permission changed" } };
      await page.getByRole("button", { name: "Try organizing again" }).click();
      await page.getByText(/This read is no longer available to organize/).waitFor();
      await show({ status: "ready", stale: true });
      assert.equal(await overview.count(), 0);
      await page.getByText("These results use an earlier version of the saved text.").waitFor();
      await show({ status: "ready", replacement: true, readOnly: true });
      await overview.waitFor();
      assert.equal(await brainstorm.getByRole("button", { name: /Develop|Shortlist/ }).count(), 0);
      await show({ status: "unavailable", replacement: true, readOnly: true });
      await page.getByText("An organized overview is unavailable for this read.").waitFor();
      await show({ none: true, readOnly: true });
      await page.waitForFunction(() => !document.querySelector('[aria-label="Video overview"]'));
      assert.equal(await rawPoints.count(), 0);
      assert.equal(await noOverflow(), true);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); }
});
