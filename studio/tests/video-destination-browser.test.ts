import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { build } from "esbuild";
import { chromium, type Browser } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";

const origin = "https://video-destination.fixture.invalid";
const path = "Seed library / Warehouse / Cabinets";
const otherPath = "Seed library / Shop / Cabinets";
const longPath = "Seed library / " + "LongPath".repeat(20);

test("Library destinations, retries and video takeaways work at desktop and phone widths", async () => {
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(), loader: "tsx", contents: `
      import { createRoot } from "react-dom/client";
      import { LibraryAddDialog } from "./app/(main)/studio/_components/library-add-dialog";
      import { AddVideoToKnowledge, VideoDestinationLinks } from "./app/(main)/studio/_components/source-video-destinations";
      import { VideoKnowledgeDraft } from "./app/(main)/studio/_components/video-knowledge-guide";
      import { SourceKnowledgeActions } from "./app/(main)/studio/_components/source-knowledge-actions";
      import { StudioTenantProvider } from "./app/(main)/studio/_components/studio-tenant-context";
      import { SourcesView } from "./app/(main)/studio/(tenant)/knowledge/subjects/[subjectId]/settings/sources-view";
      import { KnowledgeSettingsView } from "./app/(main)/settings/knowledge/view";
      const source = { id: "subject-link", kind: "library_item", name: "Subject video",
        enabled: true, watchId: null, libraryRecordId: "fixture-video", excerptCount: 0, lastExcerptAt: null, lastReadAt: null };
      const earlier = { bindingId: "unlinked-binding", destinationId: "unlinked-topic", subjectId: "earlier-subject",
        subject: "Unlinked video subject", active: false, failed: true, completed: false, jobIds: ["earlier-job"],
        progress: [{ part: "body", done: 16, total: 40 }], taught: { added: 2, updated: 0, confirmed: 0, review: 0 } };
      const destination = { id: "fixture-binding", confirmationId: "opened-confirmation", subjectId: "subject", topicId: "topic",
        path: "Seed library / Warehouse / " + "LongPath".repeat(20), current: true, canUnlink: false,
        status: "failed", wait: null,
        allowance: { jobId: "fixture-job", version: "a".repeat(64), maxTokens: 500000, maxMs: 600000 } };
      const retryable = { ...destination, id: "retry-binding", path: "Retry subject", allowance: null,
        retryJobId: "retry-job", canUnlink: true };
      const readOnly = new URLSearchParams(location.search).has("member");
      const preferences = { rules: [{ id: "rule-id", text: "Prefer dated evidence." }], version: 1 };
      const save = async (_, rules) => ({ ok: true, rules });
      const root = createRoot(document.querySelector("#root"));
      globalThis.renderPage = () => root.render(<StudioTenantProvider locationId="fixture">
        {location.pathname === "/settings/knowledge" ? <KnowledgeSettingsView app={readOnly ? "substo" : "estio"}
          locationId="fixture" locationName="Fixture team" preferences={preferences} save={readOnly ? undefined : save} />
        : <><LibraryAddDialog locationId="fixture" />
        <AddVideoToKnowledge locationId="fixture" recordId="fixture-video" />
        <aside aria-label="Ask AI">
          <VideoKnowledgeDraft.Provider value={{locationId: "fixture", recordId: "fixture-video", text: "Save the whole video",
            answer: { sourceId: "fixture-video", status: "done", stale: false, result: { citations: [{unitId:"turn", quote:"after it rains"}] },
              citationUnits: { turn: {unitIndex:3,evidenceType:"speech",startSeconds:12,endSeconds:14} } } }}>
            <AddVideoToKnowledge locationId={globalThis.activeLocation ?? "fixture"} recordId="fixture-video" selection={{
              outlineId: "read", synthesisId: globalThis.currentRead ?? "synthesis",
              citations: { condition: {quote:"Wait after it rains", type:"speech",index:3,start:12,end:14,startChar:null} },
              concepts: [{title: "Background", steps: 0}, {title: "Check moisture", kind: "method", text: "Plant care",
                refs: [], steps: [{title: "Measure soil",refs:[]}, {title: "Adjust watering",refs:[]}], details: [{title: "Rain exception",refs:["condition"]}]}],
            }} />
          </VideoKnowledgeDraft.Provider>
        </aside>
        <VideoDestinationLinks locationId="fixture" recordId="fixture-video" links={[destination,
          confirmations.length > 1 ? {...retryable, confirmationId: "new-confirmation"} : retryable]} results={[]} canMutate={true} />
        <VideoDestinationLinks locationId="fixture" recordId="other-video" links={[destination]} results={[]} canMutate={false} />
        <VideoDestinationLinks locationId="fixture" recordId="sole-video" links={[{ ...retryable, id: "sole", path: "Sole subject",
          retryJobId: null, status: "succeeded" }]} results={[earlier]} canMutate={true} />
        <SourceKnowledgeActions evidence={{ source: { id: "fixture-video", version: 1, title: "Video" }, inputs: [
          { mode: "record_text", inputId: "transcript", label: "Saved transcript", totalUnits: 10 },
          { mode: "record_text", inputId: "description", label: "Saved description", totalUnits: 1 },
        ] }} view={null} canStart canShare />
        <SourcesView locationId="fixture" subjectId="subject" subjectName="Seed library" watches={[]} labels={{}} canEdit subjectSources={[source]} /></>}
      </StudioTenantProvider>);
      renderPage();
    `,
    },
    bundle: true, write: false, jsx: "automatic", platform: "browser",
    define: { "process.env": "{}", "process.env.NODE_ENV": JSON.stringify("production") },
    plugins: [{
      name: "video-destination-actions",
      setup(plugin) {
        const mocks: Record<string, string> = {
          "./video-remember-actions": `
            globalThis.previews = [];
            globalThis.remembers = [];
            export async function previewVideoConcept(location, input) {
              previews.push({ location, input });
              const step = title => ({ title, text: "Description", refs: ["one"] });
              return { ok: true, data: { path: ${JSON.stringify(path)}, token: "verified",
                concept: { ...step("Check moisture"), steps: [step("Measure"), step("Adjust")], details: [step("Exception")] },
                evidence: [{ref: "one", title: "Test", citation: {type: "speech", quote: "Test before watering."}}] } };
            }
            export async function rememberVideoConcept(location, input, confirmation) {
              remembers.push({ location, input, confirmation });
              return {ok: true, data: { path: ${JSON.stringify(path)}, state: "pending", receiptId: "receipt", subjectId: "subject" }};
            }
          `,
          "next/navigation": "export const useRouter = () => ({ refresh() { renderPage() }, push() {} });",
          "next/link": 'import { createElement } from "react"; export default props => createElement("a", props);',
          "./source-controls": "export const SourceButtons = () => null, SourceDialog = () => null, SourceTypeIcon = () => null;",
          "./source-lifecycle": "export const SourceLifecycleButton = () => null;",
          "./suggested-sources": "export const SuggestedSources = () => null;",
          "./triage-actions": "export const autoTriageAction = () => {}, describePreferencesAction = () => {}, savePreferencesAction = () => {}, triageStatusAction = () => {};",
          "../../../../../_components/knowledge-erasure-control": "export const KnowledgeErasureControl = () => null;",
          "../(tenant)/jobs/actions": `
            globalThis.retries = [];
            export async function jobAction(...args) {
              retries.push(args);
              return retries.length === 1 ? { error: "This job already changed." } : { saved: "Queued again." };
            }
          `,
          "./removal-controls-actions": `
            const impact = { name: "Subject video", linked: true, stamp: "preview" };
            export const checkEmptyTopic = async () => ({});
            export const removeEmptyTopic = async () => ({});
            export const checkLibraryLink = async () => ({ impact });
            globalThis.subjectUnlinks = [];
            export async function changeLibraryLink(...args) {
              subjectUnlinks.push(args);
              return subjectUnlinks.length === 1 ? { impact, error: "The impact changed. Review it again before you confirm." } : { ok: true };
            }
          `,
          "./video-destination-actions": `
            const id = "aaffe3ca-f0b3-4f90-b2d0-999a9a9a9aaa";
            const nested = { id, subjectId: id, path: ${JSON.stringify(path)}, name: "Cabinets", mode: "ask" };
            const other = { ...nested, id: "baffe3ca-f0b3-4f90-b2d0-999a9a9a9aab", path: ${JSON.stringify(otherPath)} };
            const long = { ...nested, id: "caffe3ca-f0b3-4f90-b2d0-999a9a9a9aac", path: ${JSON.stringify(longPath)} };
            globalThis.confirmations = [];
            export async function findVideoDestinations(location, query, record, duplicate) {
              if (query === "unavailable") return { ok:false, error: "Unavailable" };
              if (duplicate) return { ok: true, data: duplicate.name.toLowerCase() === "cabinets" ? [nested] : [] };
              return { ok:true, data: !query && record ? [{ ...other, suggested: true }] :
                [nested, other, long].filter(item => item.path.toLowerCase().includes(query.toLowerCase())) };
            }
            export async function saveVideoDestination(location, record, confirmation) {
              confirmations.push({ location, record, confirmation });
              return { ok: true, data: { state: "started", path: nested.path, bindingId: "retry-binding" } };
            }
            globalThis.videoUnlinks = [];
            export async function removeVideoDestination(...args) {
              videoUnlinks.push(args);
              return videoUnlinks.length === 1 ? { ok:false, error: "Comparison is settling. Try again." } : { ok:true };
            }
            globalThis.renewals = [];
            export async function renewVideoAllowance(...args) {
              renewals.push(args);
              if (renewals.length === 1) return { ok:false, error: "The result could not be confirmed." };
              return { ok:true };
            }
          `,
        };
        plugin.onResolve({ filter: /.*/ }, ({ path }) => path in mocks ? { path, namespace: "fixture" } : undefined);
        plugin.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({ contents: mocks[path], resolveDir: process.cwd() }));
      },
    }],
  });
  const css = await postcss([tailwindcss]).process(await readFile("app/globals.css", "utf8"), { from: "app/globals.css" });
  const formCss = await readFile("components/form/form.css", "utf8");
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const viewport of [{ width: 1280, height: 800 }, { width: 360, height: 667 }]) {
      const page = await browser.newPage({ viewport });
      page.setDefaultTimeout(7500);
      const errors: string[] = [];
      const imports: unknown[] = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.route("**/*", async route => {
        if (route.request().url().endsWith("/fixture.js")) return route.fulfill({ contentType: "text/javascript", body: bundle.outputFiles[0].text });
        if (route.request().url().endsWith("/style.css")) return route.fulfill({ contentType: "text/css", body: css.css + formCss });
        if (route.request().url().endsWith("/api/studio/library/import")) {
          imports.push(route.request().postDataJSON());
          return route.fulfill({ json: { recordId: "aaffe3ca-f0b3-4f90-b2d0-999a9a9a9aaa" } });
        }
        if (new URL(route.request().url()).origin !== origin ||
          !["/", "/settings/knowledge"].includes(new URL(route.request().url()).pathname)) return route.abort();
        return route.fulfill({ contentType: "text/html", body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root" class="p-5 space-y-3"></div><script src="/fixture.js"></script>' });
      });
      await page.goto(origin);
      const add = page.getByRole("button", { name: "Save to Knowledge", exact: true }).first();
      await add.focus({ timeout: 5000 }).catch(error => assert.fail([error.message, ...errors].join("\n")));
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog");
      const search = dialog.getByRole("searchbox", { name: "Search subjects and topics" });
      const whole = dialog.getByRole("button", { name: /^Whole video/ });
      await dialog.getByText("No current concepts yet.", { exact: false }).waitFor();
      await whole.click();
      await search.waitFor();
      assert.equal(await search.evaluate(el => el === document.activeElement), true);
      await dialog.getByRole("button", { name: "Dismiss suggestion" }).click();
      await search.fill("unknown");
      await dialog.getByText("No matching paths.").waitFor();
      await search.fill("unavailable");
      await dialog.getByText("Destinations are unavailable.", { exact: false }).waitFor();
      await search.fill("cabinets");
      const result = dialog.getByRole("button", { name: path, exact: true });
      await result.waitFor();
      await dialog.getByRole("button", { name: otherPath, exact: true }).waitFor();
      await search.focus();
      await page.keyboard.press("Tab");
      assert.equal(await result.evaluate(el => el === document.activeElement), true);
      await page.keyboard.press("Enter");
      const confirm = dialog.getByRole("button", { name: `Compare and save in ${path}` });
      await confirm.waitFor();
      assert.equal(await page.evaluate(() => (globalThis as any).confirmations.length), 0);
      const box = await dialog.boundingBox();
      assert.ok(box && box.x >= 0 && box.x + box.width <= viewport.width + 1 && box.height <= viewport.height);
      assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      assert.equal(await add.evaluate(el => el === document.activeElement), true);
      assert.equal(await page.evaluate(() => (globalThis as any).confirmations.length), 0);
      await add.click();
      await whole.click();
      await search.fill("warehouse");
      await result.click();
      await dialog.getByText("Ask first. Changes wait for Review.").waitFor();
      await confirm.focus();
      await page.keyboard.press("Enter");
      await dialog.waitFor({ state: "hidden" });
      assert.equal(await page.evaluate(() => (globalThis as any).confirmations[0].confirmation.choice.expectedPath), path);

      const askSave = page.getByRole("complementary", { name: "Ask AI" }).getByRole("button", { name: "Save to Knowledge" });
      await page.evaluate(() => {
        (window as any).SpeechRecognition = class {
          onresult!: (event: unknown) => void;
          onend!: () => void;
          start() { this.onresult({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: "rain exception" } }] }); }
          stop() { this.onend(); }
        };
      });
      const intent = dialog.getByRole("textbox", { name: "What do you want to reuse?" });
      const reuse = dialog.getByRole("button", { name: "Use my Ask AI draft" });
      await askSave.click();
      await intent.and(page.locator(":focus")).waitFor();
      await dialog.getByRole("button", { name: /Check moisture.*Cited in the last answer/ }).waitFor();
      await reuse.click();
      assert.equal(await intent.inputValue(), "Save the whole video");
      await dialog.getByText("Do you want to compare the whole video with one destination?").waitFor();
      await whole.click();
      await dialog.getByRole("button", { name: "Change selection" }).click();
      await intent.and(page.locator(":focus")).waitFor();
      assert.equal(await intent.inputValue(), "Save the whole video");
      await intent.fill("Unrelated question");
      await dialog.getByText("I couldn’t match those words.", { exact: false }).waitFor();
      await intent.fill("Keep the");
      await dialog.getByRole("button", { name: /Dictate What/ }).click();
      assert.equal(await intent.inputValue(), "Keep the rain exception");
      await dialog.getByText("Matches “Rain exception”").waitFor();
      assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
      const method = dialog.getByRole("button", { name: /Check moisture/ });
      await method.click();
      await dialog.getByRole("button", { name: "Change selection" }).click();
      await intent.fill("How do I adjust watering?");
      await dialog.getByText("Matches “Adjust watering”").waitFor();
      assert.equal(await page.evaluate(() => (globalThis as any).previews.length), 0);
      await method.focus();
      await page.keyboard.press("Enter");
      await search.fill("warehouse");
      await result.click();
      await dialog.getByText("Exception").waitFor();
      await dialog.getByText("One complete workflow", { exact: false }).waitFor();
      await dialog.getByText("Details and conditions").waitFor();
      await dialog.getByText("Saved evidence (1)").click();
      await dialog.getByText("Test before watering.").waitFor();
      assert.equal(await dialog.getByRole("list", { name: "Method steps" }).locator("li").count(), 2);
      assert.equal(await page.evaluate(() => (globalThis as any).remembers.length), 0);
      assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
      await dialog.getByRole("button", { name: "Send to Review" }).click();
      await dialog.getByRole("link", { name: "Open Review" }).waitFor();
      assert.deepEqual(await page.evaluate(() => (globalThis as any).remembers[0].input), {
        sourceId: "fixture-video", outlineId: "read", synthesisId: "synthesis", index: 1, destinationId: "aaffe3ca-f0b3-4f90-b2d0-999a9a9a9aaa",
      });
      assert.equal(await page.evaluate(() => (globalThis as any).confirmations.length), 1);
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      assert.equal(await askSave.evaluate(el => el === document.activeElement), true);
      await askSave.click();
      assert.equal(await intent.inputValue(), "");
      await intent.fill("Keep my private wording");
      await page.evaluate(() => { (globalThis as any).activeLocation = "other"; (globalThis as any).renderPage(); });
      await dialog.waitFor({ state: "hidden" });
      await askSave.click();
      assert.equal(await intent.inputValue(), "");
      assert.equal(await reuse.count(), 0);
      await intent.fill("Another Location");
      await page.evaluate(() => { (globalThis as any).currentRead = "changed"; (globalThis as any).renderPage(); });
      await dialog.waitFor({ state: "hidden" });
      await page.evaluate(() => { (globalThis as any).activeLocation = "fixture"; (globalThis as any).renderPage(); });
      assert.equal(await page.evaluate(() => (globalThis as any).remembers.length), 1);
      const addSource = page.getByRole("button", { name: "Add source", exact: true });
      await addSource.click();
      await dialog.getByLabel("Source URL or @handle").fill("https://youtu.be/fixture0001");
      await dialog.getByRole("button", { name: "Save and add another" }).click();
      await dialog.getByText("Source saved.", { exact: false }).waitFor();
      assert.equal("videoDestination" in (imports[0] as object), false);
      await dialog.getByLabel("Source URL or @handle").fill("https://youtu.be/fixture0001");
      await dialog.getByRole("button", { name: "Choose Knowledge destination" }).click();
      await dialog.getByRole("searchbox").fill("longpath");
      await dialog.getByRole("button", { name: longPath, exact: true }).click();
      await dialog.getByRole("button", { name: `Choose ${longPath}`, exact: true }).click();
      const longSubmit = dialog.getByRole("button", { name: `Save and compare in ${longPath}` });
      assert.equal(await longSubmit.evaluate(el => el.classList.contains("fm-btn") && el.scrollWidth <= el.clientWidth + 1), true);
      assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
      await dialog.getByLabel("Source URL or @handle").fill("https://youtu.be/fixture0002");
      assert.equal(await longSubmit.count(), 0);
      await dialog.getByRole("button", { name: "Save and add another" }).waitFor();
      await dialog.getByRole("button", { name: "Choose Knowledge destination" }).click();
      await dialog.getByRole("button", { name: "New subject" }).click();
      await dialog.getByRole("textbox", { name: "Subject name" }).fill("Cabinets");
      await dialog.getByRole("button", { name: `Use ${path}` }).waitFor();
      await dialog.getByRole("textbox", { name: "Subject name" }).fill("Seed inventory");
      await dialog.getByRole("button", { name: "Choose Seed inventory" }).click();
      assert.equal(imports.length, 1);
      await Promise.all([
        page.waitForResponse(response => response.url().endsWith("/api/studio/library/import")),
        dialog.getByRole("button", { name: "Save and compare in Seed inventory" }).evaluate(button => {
          const submitter = button as HTMLButtonElement;
          for (let attempt = 0; attempt < 2; attempt++) {
            submitter.form?.dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true, submitter }));
          }
        }),
      ]);
      assert.equal(imports.length, 2);
      assert.deepEqual((imports[1] as { videoDestination: { choice: object } }).videoDestination.choice,
        { kind: "subject", name: "Seed inventory", template: "platform" });
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      // Radix restores the trigger after unmount. Finish that keyboard interaction before moving on.
      await addSource.and(page.locator(":focus")).waitFor();
      assert.equal(await page.getByText("Run allowance exhausted. Completed sections are saved.").count(), 2);
      const renew = page.getByRole("button", { name: "Renew allowance", exact: true });
      assert.equal(await renew.count(), 1);
      await renew.focus();
      await page.keyboard.press("Enter");
      const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
      await cancel.waitFor();
      assert.equal(await cancel.evaluate(el => el === document.activeElement), true);
      const renewBox = await dialog.boundingBox();
      assert.ok(renewBox && renewBox.x >= 0 && renewBox.x + renewBox.width <= viewport.width + 1 && renewBox.height <= viewport.height);
      assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
      await dialog.getByText("Paid API allowance is zero.", { exact: false }).waitFor();
      for (const key of ["Tab", "Tab", "Tab", "Shift+Tab", "Shift+Tab"]) {
        await page.keyboard.press(key);
        assert.equal(await dialog.evaluate(el => el.contains(document.activeElement)), true);
      }
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      assert.equal(await renew.evaluate(el => el === document.activeElement), true);
      assert.equal(await page.evaluate(() => (globalThis as any).renewals.length), 0);
      await page.keyboard.press("Enter");
      const authorize = dialog.getByRole("button", { name: "Authorize new allowance" });
      await authorize.focus();
      await page.keyboard.press("Enter");
      await dialog.getByRole("alert").getByText("The result could not be confirmed.").waitFor();
      await authorize.click();
      await dialog.waitFor({ state: "hidden" });
      await page.getByText("New allowance authorized.", { exact: false }).waitFor();
      const [first, retry] = await page.evaluate(() => (globalThis as any).renewals);
      assert.deepEqual(first, retry);
      assert.deepEqual(first.slice(0, 4), ["fixture", "fixture-video", "fixture-binding", "a".repeat(64)]);
      const retryComparison = page.getByRole("button", { name: "Retry comparison", exact: true });
      await retryComparison.focus();
      await page.keyboard.press("Enter");
      await page.getByRole("alert").getByText("This job already changed.").waitFor();
      await retryComparison.click();
      await page.getByText("Comparison queued again.").waitFor();
      assert.equal(await retryComparison.count(), 0);

      const unlink = page.getByRole("button", { name: "Unlink Retry subject" });
      const unlinkPrompt = page.getByRole("alertdialog", { name: "Unlink from Knowledge?" });
      await unlink.focus();
      await page.keyboard.press("Enter");
      await unlinkPrompt.waitFor();
      assert.equal(await unlinkPrompt.getByRole("button", { name: "Cancel" }).evaluate(el => el === document.activeElement), true);
      await page.keyboard.press("Escape");
      await unlinkPrompt.waitFor({ state: "hidden" });
      assert.equal(await unlink.evaluate(el => el === document.activeElement), true);
      assert.equal(await page.evaluate(() => (globalThis as any).videoUnlinks.length), 0);
      await unlink.click();
      await unlinkPrompt.getByRole("button", { name: "Unlink", exact: true }).click();
      await unlinkPrompt.getByRole("alert").getByText("Comparison is settling. Try again.").waitFor();
      await unlinkPrompt.getByRole("button", { name: "Unlink", exact: true }).click();
      await page.getByText("Knowledge destination unlinked.").waitFor();
      assert.deepEqual(await page.evaluate(() => (globalThis as any).videoUnlinks[1]),
        ["fixture", "fixture-video", "retry-binding", "opened-confirmation"]);
      assert.equal(await unlink.count(), 0);
      assert.equal(await page.getByText("Run allowance exhausted. Completed sections are saved.").count(), 2);
      await add.click();
      await whole.click();
      await search.fill("warehouse");
      await result.click();
      await confirm.click();
      await dialog.waitFor({ state: "hidden" });
      await unlink.waitFor();

      await page.getByRole("button", { name: "Unlink Sole subject" }).click();
      await unlinkPrompt.getByRole("button", { name: "Unlink", exact: true }).click();
      await page.getByText("No Knowledge destinations linked.").waitFor();
      assert.equal(await page.getByRole("button", { name: "Unlink Sole subject" }).count(), 0);
      await page.getByText("Earlier Knowledge results").click();
      await page.getByText("Transcript 16 of 40 sections saved", { exact: false }).waitFor();
      assert.equal(await page.getByText("Learning stopped", { exact: false }).count(), 0);
      assert.equal(await page.getByRole("button", { name: "Find key points" }).isEnabled(), true);
      assert.deepEqual(await page.getByLabel("Read from").locator("option").allTextContents(),
        ["Transcript", "Video description"]);

      const subjectUnlink = page.getByRole("button", { name: "Unlink Subject video" });
      await page.getByRole("heading", { name: "Subject settings" }).waitFor();
      const subjectPrompt = page.getByRole("alertdialog", { name: "Unlink Library item?" });
      await subjectUnlink.focus();
      await page.keyboard.press("Enter");
      const confirmSubject = subjectPrompt.getByRole("button", { name: "Unlink Library item", exact: true });
      await confirmSubject.click();
      await subjectPrompt.getByRole("alert").getByText("The impact changed.", { exact: false }).waitFor();
      await confirmSubject.focus();
      await page.keyboard.press("Enter");
      await page.getByText("This subject has no accepted sources yet.").waitFor();
      await subjectPrompt.waitFor({ state: "hidden" });
      assert.equal(await subjectUnlink.count(), 0);
      assert.equal(await page.getByRole("heading", { name: "Accepted sources" }).evaluate(el => el === document.activeElement), true);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true);
      assert.equal(imports.length, 2);
      await page.getByRole("link", { name: "Knowledge settings", exact: true }).click();
      await page.getByRole("heading", { name: "Knowledge settings" }).waitFor();
      await page.getByText("Review preferences (1)").focus();
      await page.keyboard.press("Enter");
      const preference = page.getByLabel("New preference");
      await preference.fill("Use dated examples.");
      await preference.press("Enter");
      await page.getByText("Preference saved.").waitFor();
      assert.equal(await preference.evaluate(el => el === document.activeElement), true);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true);
      await page.goto(origin + "/settings/knowledge?member");
      await page.getByText("Only a signed-in brand admin can change these preferences.").waitFor();
      assert.equal(await page.getByLabel("New preference").count(), 0);
      assert.deepEqual(errors, []);
      await page.close();
    }
    await checkTakeawayProgress(browser, css.css + formCss);
  } finally { await browser.close(); }
});

async function checkTakeawayProgress(browser: Browser, css: string) {
  const firstOutline = "3a602ae4-f9e2-449e-878b-0c1a72212c30";
  const secondOutline = "3a602ae4-f9e2-449e-878b-0c1a72212c31";
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(), loader: "tsx", contents: `
      import { createRoot } from "react-dom/client";
      import { SourceKnowledgeActions } from "./app/(main)/studio/_components/source-knowledge-actions";
      import { StudioTenantProvider } from "./app/(main)/studio/_components/studio-tenant-context";
      import { SourceTabs } from "./app/(main)/studio/_components/source-tabs";
      import { SummarySection } from "./app/(main)/studio/_components/source-sections";
      import { summaryView } from "./lib/studio/source-highlights";
      import { FormScope } from "./components/form/scope";
      import { exhibitSummary, skewedVideoOutline, orderedVideoOutline, discussionVideoOutline } from "./studio/tests/video-knowledge-fixtures";
      import { videoTakeawaysView } from "./app/(main)/studio/_components/video-takeaways-view";
      const source = { id: "fixture-video", version: 1, title: "Video" };
      const inputs = [
        { mode: "record_text", inputId: "transcript", label: "Saved transcript", totalUnits: 32 },
        { mode: "record_text", inputId: "description", label: "Saved description", totalUnits: 1 },
      ];
      const root = createRoot(document.querySelector("#root"));
      function show(state) {
        const { id, statuses = [], waitReason, stale = false, retried = false, input = "transcript", readError = false, empty = false } = state;
        const outline = id ? { id, provider: "location_order", usesMac: true, stale, waitReason,
          batches: statuses.map((status, i) => {
            const quote = "Original words from part " + (i + 1);
            const slide = i === 9;
            const unit = { id: "unit" + i, unitIndex: i, text: quote, evidenceType: slide ? "ocr" : "speech",
              startChar: null, startSeconds: i * 5, endSeconds: i * 5 + 2 };
            const point = "Point found in part " + (i + 1);
            return { status, stale: false, applied: [], reviewId: id + ":" + i + (i === 0 && retried ? ":retry" : ""),
              snapshot: { units: [unit], evidenceMode: "record_text", evidenceInputId: input },
              result: status === "succeeded" ? { findings: empty ? [] : [
                { statement: point, kind: slide ? "example" : "method", unitId: unit.id, quote, topicPath: ["Topic"] },
                ...(slide ? [{ statement: "Uncited draft", kind: "claim", unitId: unit.id, quote: "Not in the snapshot", topicPath: ["Topic"] }] : []),
              ] } : null,
            };
          }) } : null;
        const sample = state.sample === "skew" ? skewedVideoOutline(id) : state.sample === "discussion" ? discussionVideoOutline(id)
          : state.sample === "ordered" || state.sample === "mixed" ? orderedVideoOutline(id, state.sample === "mixed") : outline;
        if (state.sample === "skew") sample.batches[0].result.findings[1].statement += " <fixture-card> & [label].";
        const knowledge = <><SourceKnowledgeActions evidence={state.noInput ? null : { source, inputs }}
          view={sample ? videoTakeawaysView(sample) : null} readError={readError} canStart={!state.readOnly}
          videoId="fixture0001" canShare={!state.readOnly}
          summary={state.sample ? exhibitSummary : undefined} />
          <h3 id="video-knowledge-destinations" tabIndex={-1}>Sharing</h3></>;
        root.render(<FormScope theme={state.dark ? "dark" : "light"}><StudioTenantProvider locationId="fixture">
          {state.shell ? <SourceTabs tabs={[
            { id: "transcript", label: "Source", panel: <SummarySection locationId="fixture" recordId={source.id}
                view={summaryView({}, true, false)} failure={null} evidence="t" deferWhenHidden /> },
            { id: "knowledge", label: "Knowledge", panel: knowledge },
          ]} /> : knowledge}
        </StudioTenantProvider></FormScope>);
      }
      globalThis.show = (state) => { sessionStorage.setItem("snapshot", JSON.stringify(state)); show(state); };
      show(JSON.parse(sessionStorage.getItem("snapshot") || "{}"));
      `,
    },
    bundle: true, write: false, jsx: "automatic", platform: "browser",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    plugins: [{
      name: "takeaways-router",
      setup(plugin) {
        plugin.onResolve({ filter: /^\.\/video-remember-dialog$/ }, () => ({ path: "remember", namespace: "fixture" }));
        plugin.onLoad({ filter: /^remember$/, namespace: "fixture" }, () => ({ contents: "export const VideoRememberDialog = () => null;" }));
        plugin.onResolve({ filter: /^next\/(image|link)$/ }, () => ({ path: "unused-form-media", namespace: "fixture" }));
        plugin.onLoad({ filter: /^unused-form-media$/, namespace: "fixture" }, () => ({
          contents: "export default () => null;",
        }));
        plugin.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: "navigation", namespace: "fixture" }));
        plugin.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
          contents: `globalThis.refreshes = 0;
            const router = { refresh() { globalThis.refreshes++; } };
            export const useRouter = () => router;`,
        }));
      },
    }],
  });

  const tokens = await readFile("components/form/tokens.css", "utf8");
  const queued = Array<string>(16).fill("queued");
  for (const viewport of [{ width: 1280, height: 800 }, { width: 360, height: 667 }, { width: 320, height: 640 }]) {
    const phone = viewport.width < 400;
    const page = await browser.newPage({ viewport, hasTouch: phone, isMobile: phone, reducedMotion: "reduce" });
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin });
    const errors: string[] = [];
    const requests: Record<string, unknown>[] = [];
    const posts: string[] = [];
    let summaryRequests = 0;
    let response: { status?: number; json: object } = { status: 409, json: { error: "Open Studio Companion on your Mac." } };
    let releaseResponse: (() => void) | undefined;
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", request => { if (request.method() === "POST") posts.push(request.url()); });
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === "/fixture.js") return route.fulfill({ contentType: "text/javascript", body: bundle.outputFiles[0].text });
      if (url.pathname === "/style.css") return route.fulfill({ contentType: "text/css", body: tokens + css });
      if (url.pathname === "/api/studio/library/source") {
        summaryRequests++;
        return route.fulfill({ json: { ok: true } });
      }
      if (url.pathname === "/studio/knowledge/extractions/api") {
        requests.push(route.request().postDataJSON());
        if (requests.length === 1) await new Promise<void>(resolve => { releaseResponse = resolve; });
        return route.fulfill(response);
      }
      return route.fulfill({ contentType: "text/html", body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root" class="max-w-2xl p-5"></div><script src="/fixture.js"></script>' });
    });
    const show = (state: object) => page.evaluate(snapshot => (globalThis as any).show(snapshot), state);
    const allPoints = (panelName: RegExp) => page.locator("summary").filter({ hasText: panelName });
    async function openPoints(label = /^All saved points/) {
      const control = allPoints(label);
      await control.waitFor();
      if (!await control.evaluate(el => (el.parentElement as HTMLDetailsElement).open)) {
        await control.focus();
        await page.keyboard.press("Enter");
      }
    }
    await page.goto(origin);
    const panel = page.getByRole("region", { name: "Video takeaways" });
    const status = panel.getByRole("status");
    const action = panel.getByRole("button", { name: "Find key points", exact: true });
    const input = panel.getByLabel("Read from");
    await panel.getByText("Reads the transcript and any saved slide text.", { exact: false }).waitFor();
    await panel.getByText("organize them and suggest content ideas", { exact: false }).waitFor();
    await input.selectOption("record_text:description");
    await panel.getByText("Reads the video description.", { exact: false }).waitFor();
    await input.selectOption("record_text:transcript");
    await action.focus();
    await page.keyboard.press("Enter");
    await status.getByText("Sending request…").waitFor();
    assert.equal(await status.count(), 1);
    assert.equal(await action.evaluate(el => el === document.activeElement), true);
    await page.keyboard.press("Enter");
    assert.equal(requests.length, 1);
    assert.ok(releaseResponse);
    releaseResponse();
    await panel.getByRole("alert").getByText("Open Studio Companion on your Mac.").waitFor();
    response = { status: 503, json: { error: "Unconfirmed" } };
    await action.click();
    await panel.getByRole("alert").getByText("Retry to check the same request.", { exact: false }).waitFor();
    response = { json: { outlineId: firstOutline } };
    await panel.getByRole("button", { name: "Retry request" }).click();
    await status.getByText("Request received. Checking progress…").waitFor();
    assert.deepEqual(requests[1], requests[2]);
    assert.deepEqual(Object.keys(requests[2]).sort(),
      ["action", "confirmPaid", "confirmRoute", "confirmSubscription", "expectedVersion", "inputId", "mode", "provider", "requestId", "sourceId", "synthesizeVideo"]);
    assert.equal(requests[2].synthesizeVideo, true);
    assert.equal(requests[2].confirmSubscription, true);
    assert.equal(requests[2].inputId, "transcript");
    assert.equal(requests[2].provider, "subscription");
    assert.equal(requests[2].confirmPaid, false);
    assert.equal(await panel.getByRole("alert").count(), 0);

    await show({ id: firstOutline, statuses: queued, waitReason: "memory_pressure" });
    await status.getByText("Waiting for your Mac").waitFor();
    await status.getByText("Transcript and slide text · 0 of 16 parts read · 16 waiting").waitFor();
    await status.getByText("Your Mac will continue automatically when more memory is free.").waitFor();
    const progress = panel.getByRole("progressbar", { name: "Video parts read" });
    assert.equal(await progress.getAttribute("aria-valuemax"), "16");
    assert.equal(await progress.getAttribute("aria-valuenow"), "0");
    assert.equal(await status.getByText("Reading on your Mac").count(), 0);
    await page.reload();
    await status.getByText("Transcript and slide text · 0 of 16 parts read · 16 waiting").waitFor();
    await show({ id: firstOutline, statuses: queued, waitReason: "unknown" });
    await status.getByText("Studio will check for updates.", { exact: false }).waitFor();
    assert.equal(await status.getByText("memory", { exact: false }).count(), 0);

    await page.clock.install();
    const active = queued.slice();
    active[0] = "running";
    await show({ id: firstOutline, statuses: active });
    await status.getByText("Reading on your Mac").waitFor();
    await status.getByText("Reading 0:00–0:02").waitFor();
    await status.getByText("0 of 16 parts read · 1 reading · 15 waiting", { exact: false }).waitFor();
    const before = await page.evaluate(() => (globalThis as any).refreshes);
    await page.clock.runFor(3500);
    assert.ok(await page.evaluate(() => (globalThis as any).refreshes) > before);
    active[9] = "succeeded";
    await show({ id: firstOutline, statuses: active });
    await status.getByText("1 of 16 parts read", { exact: false }).waitFor();
    assert.equal(await progress.getAttribute("aria-valuenow"), "1");
    await status.getByText("1 key point found so far").waitFor();
    await openPoints();
    await panel.getByRole("list", { name: "Source points" }).getByText("Point found in part 10", { exact: true }).waitFor();
    assert.equal(await panel.getByText("Uncited draft").count(), 0);
    await panel.getByText("Example from the source").waitFor();
    const map = panel.getByRole("region", { name: "Video map" });
    const disclosure = map.getByRole("button", { name: "Quote 1", exact: true });
    const quote = page.getByText("Original words from part 10", { exact: false });
    assert.equal(await quote.isVisible(), false);
    await disclosure.focus();
    await quote.waitFor();
    assert.match(await page.getByRole("link", { name: /0:45/ }).getAttribute("href") ?? "", /&t=45$/);
    assert.equal(await disclosure.evaluate(el => el === document.activeElement), true);
    active[3] = "succeeded";
    await show({ id: firstOutline, statuses: active });
    const points = map.getByRole("list", { name: "Source points" });
    await points.getByText("Point found in part 4", { exact: true }).waitFor();
    assert.deepEqual(await points.getByText(/^Point found in part /).allTextContents(), ["Point found in part 4", "Point found in part 10"]);
    await quote.waitFor();
    assert.equal(await map.getByRole("button", { name: "Quote 2", exact: true }).evaluate(el => el === document.activeElement), true);
    await page.keyboard.press("Escape");
    await quote.waitFor({ state: "hidden" });
    const failed = active.map((state, index) => index === 0 ? "failed" : state === "queued" ? "succeeded" : state);
    await show({ id: firstOutline, statuses: failed });
    await status.getByText("Some parts could not be read").waitFor();
    await status.getByText("15 of 16 parts read · 1 stopped", { exact: false }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true);
    const retryPart = panel.getByRole("button", { name: "Retry part 1" });
    response = { json: { outlineId: firstOutline, reviewId: firstOutline + ":0:retry" } };
    await retryPart.focus();
    await page.keyboard.press("Enter");
    await status.getByText("Request received. Checking progress…").waitFor();
    assert.equal(requests[3].action, "retryBatch");
    assert.equal(requests[3].reviewId, firstOutline + ":0");
    await show({ id: firstOutline, statuses: failed.map((state, i) => i ? state : "queued"), retried: true });
    await status.getByText("15 of 16 parts read · 1 waiting", { exact: false }).waitFor();
    await map.getByRole("button", { name: "Draft a brief" }).waitFor();

    await show({ id: firstOutline, statuses: failed.map(() => "succeeded"), retried: true });
    await status.getByText("Finished reading").waitFor();
    assert.equal(await progress.count(), 0);
    await status.getByText("16 of 16 parts read", { exact: false }).waitFor();
    const finishedRefreshes = await page.evaluate(() => (globalThis as any).refreshes);
    await page.clock.runFor(5500);
    assert.equal(await page.evaluate(() => (globalThis as any).refreshes), finishedRefreshes);
    await show({ id: firstOutline, statuses: failed.map(() => "succeeded"), stale: true, retried: true });
    await status.getByText("These results use an earlier version of the saved text.").waitFor();
    await map.getByRole("button", { name: "Draft a brief" }).waitFor();
    await show({ readError: true });
    await status.getByText("Studio could not check the latest progress").waitFor();
    await map.getByRole("button", { name: "Draft a brief" }).waitFor();
    await show({ id: secondOutline, statuses: ["queued"], input: "description" });
    await status.getByText("Video description · 0 of 1 part read · 1 waiting").waitFor();
    await panel.getByText("Key points from the previous read", { exact: false }).waitFor();
    await openPoints(/^Key points from the previous read/);
    await map.getByRole("button", { name: "Draft a brief" }).waitFor();
    await show({ id: secondOutline, statuses: ["failed"], input: "description" });
    await status.getByText("Reading stopped").waitFor();
    await show({ id: secondOutline, statuses: ["succeeded"], input: "description", empty: true });
    await status.getByText("Finished. No key points found.").waitFor();
    assert.equal(await panel.getByText("Key points from the previous read").count(), 0);
    await page.reload();
    await status.getByText("Finished. No key points found.").waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true);
    await show({ noInput: true });
    await panel.getByText("Save a transcript or video description to find key points.").waitFor();
    await show({ id: firstOutline, statuses: failed, readOnly: true });
    await openPoints();
    await map.getByRole("button", { name: "Draft a brief" }).waitFor();
    assert.equal(await panel.getByRole("button", { name: /Retry|Find key points|sharing/ }).count(), 0);
    await page.clock.resume();

    const beforeReading = requests.length;
    const postsBeforeReading = posts.length;
    await show({ id: secondOutline, sample: "skew", dark: phone });
    const summary = panel.getByRole("region", { name: "Video summary" });
    const outcome = summary.getByText("The video explains how to set up a community exhibit with limited space. It covers selection, layout and labels.", { exact: true });
    await outcome.waitFor();
    await page.evaluate(() => window.scrollTo(0, 0));
    const summaryBottom = (await summary.boundingBox())!;
    const mapTop = (await allPoints(/^All saved points/).boundingBox())!.y;
    assert.ok(summaryBottom.y < mapTop && mapTop < viewport.height);
    assert.equal(await summary.getByText(/later questions/).isVisible(), false);
    await summary.getByText("Full summary", { exact: true }).focus();
    await page.keyboard.press("Enter");
    await summary.getByText(/later questions/).waitFor();
    await openPoints();
    const topics = map.getByRole("navigation", { name: "Video topics" });
    assert.deepEqual(await topics.getByRole("button").allTextContents(), ["Plan an exhibit", "Visitor questions", "Storage"]);
    assert.equal(await map.locator("details").count() > 5, true);
    assert.equal(await map.locator("details[open]").count(), 0);
    assert.equal(await map.getByRole("button", { name: /^Quote/ }).count(), 0);
    assert.equal(await map.getByText("Workflow from the video", { exact: false }).count(), 0);

    const mainTopic = topics.getByRole("button", { name: "Plan an exhibit" });
    const questions = topics.getByRole("button", { name: "Visitor questions" });
    await questions.focus();
    await page.keyboard.press("Enter");
    await map.getByRole("heading", { name: "Visitor questions" }).waitFor();
    assert.equal(await questions.getAttribute("aria-pressed"), "true");
    await topics.getByRole("button", { name: "Storage" }).click();
    await map.getByRole("list", { name: "Source points" }).getByText("Saved exhibit point 62.", { exact: true }).waitFor();
    await mainTopic.click();
    await map.getByRole("heading", { name: "Plan an exhibit" }).waitFor();
    const stage = map.locator("details").first();
    await stage.locator("summary").focus();
    await page.keyboard.press("Enter");
    await stage.getByRole("list", { name: "Related examples" }).first().waitFor();
    const chip = stage.getByRole("button", { name: "Quote 1", exact: true });
    const popup = page.getByRole("dialog", { name: "Quote 1" });
    if (phone) {
      await chip.tap();
      await popup.waitFor();
      assert.equal(await stage.evaluate(el => (el as HTMLDetailsElement).open), true);
      const bounds = (await popup.boundingBox())!;
      assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= viewport.width + 1);
      const outside = page.locator("#video-knowledge-destinations");
      await outside.tap();
      await popup.waitFor({ state: "hidden" });
      assert.equal(await page.locator("#video-knowledge-destinations").evaluate(el => el === document.activeElement), true);
    } else {
      await chip.hover();
      await popup.waitFor();
      await popup.getByRole("link", { name: /0:00/ }).hover();
      assert.equal(await popup.isVisible(), true);
      await stage.locator("summary").hover();
      await popup.waitFor({ state: "hidden" });
      await chip.click();
      await popup.waitFor();
      await stage.locator("summary").click();
      await popup.waitFor({ state: "hidden" });
      await stage.locator("summary").click();
    }
    await stage.locator("summary").focus();
    await page.keyboard.press("Tab");
    assert.equal(await chip.evaluate(el => el === document.activeElement), true);
    await popup.waitFor();
    assert.match(await popup.innerText(), /Exact sample passage 1\./);
    await page.keyboard.press("Enter");
    assert.equal(await popup.getByRole("link", { name: /0:00/ }).evaluate(el => el === document.activeElement), true);
    await page.keyboard.press("Escape");
    await popup.waitFor({ state: "hidden" });
    assert.equal(await chip.evaluate(el => el === document.activeElement), true);

    const draftButton = map.getByRole("button", { name: "Draft a brief", exact: true });
    await draftButton.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Draft a brief from this video" });
    const goal = dialog.getByRole("textbox", { name: "Goal and constraints", exact: true });
    const scope = dialog.getByRole("combobox", { name: "Source scope" });
    const draft = dialog.getByRole("textbox", { name: /^Editable source prompt/ });
    await draft.waitFor();
    assert.equal(await goal.evaluate(el => el === document.activeElement), true);
    assert.equal(await scope.inputValue(), "outline");
    const prefill = await draft.inputValue();
    assert.match(prefill, /Saved source material — Plan an exhibit\nPartial topic outline/);
    assert.match(prefill, /0:00–0:06.*https:\/\/www\.youtube\.com\/watch\?v=fixture0001&t=0/);
    assert.doesNotMatch(prefill, /Source example: Saved exhibit point 2\./);
    const goalEdit = 'My goal: Teach visitors about the exhibit.\nMy tool and constraints: Use <slides> & fixed templates.';
    const outlineEdit = prefill + '\nUse the label "<topic> & context".';
    await goal.fill(goalEdit);
    await draft.fill(outlineEdit);
    await scope.focus();
    await page.keyboard.press("Tab");
    assert.equal(await draft.evaluate(el => el === document.activeElement), true);
    await scope.selectOption("0");
    assert.equal(await scope.inputValue(), "0");
    const firstSection = await draft.inputValue();
    assert.match(firstSection, /Selected section[\s\S]*Source example: Saved exhibit point 2\. <fixture-card> & \[label\]\./);
    assert.doesNotMatch(firstSection, /The organiser reports result 56\./);
    const sectionEdit = firstSection + '\nKeep the diagram in <figure>.';
    await draft.fill(sectionEdit);
    await scope.selectOption("all");
    const all = await draft.inputValue();
    assert.match(all, /Source example: Saved exhibit point 2\.[\s\S]*The organiser reports result 56\./);
    assert.ok(prefill.length < all.length * 0.6);
    await draft.fill("");
    await scope.selectOption("outline");
    assert.equal(await draft.inputValue(), outlineEdit);
    await scope.selectOption("all");
    assert.equal(await draft.inputValue(), "");
    await scope.selectOption("0");
    assert.equal(await draft.inputValue(), sectionEdit);
    assert.equal(await goal.inputValue(), goalEdit);
    assert.equal(await page.locator("fixture-card, slides, topic, figure").count(), 0);
    assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
    assert.equal(await dialog.getByRole("button", { name: "Copy prompt" }).isEnabled(), true);
    const edited = goalEdit + "\n\n" + sectionEdit;
    await dialog.getByRole("button", { name: "Copy prompt" }).click();
    await dialog.getByText("Copied.", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), edited);
    await page.keyboard.press("Shift+Tab");
    assert.equal(await dialog.evaluate(el => el.contains(document.activeElement)), true);
    await page.evaluate(`Object.defineProperty(navigator.clipboard, "writeText", {
        configurable: true, value: () => Promise.reject(new Error("Fixture clipboard denial")),
      })`);
    await dialog.getByRole("button", { name: "Copy prompt" }).click();
    await dialog.getByText("Copy is unavailable.", { exact: false }).waitFor();
    const manualCopy = dialog.getByLabel("Prompt for manual copy");
    assert.equal(await manualCopy.inputValue(), edited);
    assert.equal(await manualCopy.evaluate(el => el instanceof HTMLTextAreaElement && el === document.activeElement
      && el.selectionStart === 0 && el.selectionEnd === el.value.length), true);
    await page.evaluate(() => Reflect.deleteProperty(navigator.clipboard, "writeText"));
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await draftButton.evaluate(el => el === document.activeElement), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true);

    await show({ id: firstOutline, sample: "discussion", readOnly: true });
    await openPoints();
    await map.getByRole("heading", { name: "Use of the square" }).waitFor();
    await map.locator("summary").click();
    await map.getByRole("list", { name: "Source points" }).getByText(/Ren says later hours/).waitFor();
    await map.getByRole("list", { name: "Source points" }).getByText(/Alba says the square/).waitFor();
    await map.getByRole("list", { name: "Source points" }).getByText(/estimate excludes weekday events/).waitFor();
    assert.equal(await map.getByText("Claim from the source. It needs checking.").count(), 2);
    assert.equal(await map.getByRole("list", { name: "Workflow steps" }).count(), 0);
    assert.equal(await panel.getByRole("button", { name: /Find key points|sharing/ }).count(), 0);
    await map.getByRole("button", { name: "Draft a brief" }).click();
    await dialog.getByLabel("Editable prompt").waitFor();
    assert.equal(await dialog.getByLabel("Source scope").count(), 0);
    assert.match(await dialog.getByLabel("Editable prompt").inputValue(), /Alba says[\s\S]*Ren says later hours[\s\S]*estimate excludes weekday events/);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });

    await show({ id: secondOutline, sample: "ordered" });
    await openPoints();
    const useWorkflow = map.getByRole("button", { name: "Use this workflow" });
    await useWorkflow.waitFor();
    const steps = map.getByRole("list", { name: "Workflow steps" });
    await steps.getByText("Cuenta las piezas disponibles.", { exact: true }).waitFor();
    assert.equal(await steps.getByText("La autora utiliza tres piezas.", { exact: true }).isVisible(), true);
    await useWorkflow.click();
    const workflow = page.getByRole("dialog", { name: "Adapt this workflow" });
    await workflow.getByLabel("Editable prompt").waitFor();
    assert.equal(await workflow.getByLabel("Source scope").count(), 0);
    assert.match(await workflow.getByLabel("Editable prompt").inputValue(), /1\. Cuenta[\s\S]*2\. Asigna/);
    await page.keyboard.press("Escape");
    await workflow.waitFor({ state: "hidden" });
    await show({ id: secondOutline, sample: "mixed" });
    await map.getByText("13 points", { exact: false }).first().waitFor();
    await useWorkflow.click();
    const mixedScope = workflow.getByLabel("Source scope");
    const mixedDraft = workflow.getByLabel("Editable source prompt");
    assert.equal(await mixedScope.inputValue(), "all");
    assert.match(await mixedDraft.inputValue(), /1\. Cuenta[\s\S]*Luz propone[\s\S]*Sol prefiere[\s\S]*2\. Asigna/);
    await mixedScope.selectOption("outline");
    assert.match(await mixedDraft.inputValue(), /Partial topic outline/);
    await page.keyboard.press("Escape");
    await workflow.waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true);
    assert.equal(requests.length, beforeReading);
    assert.equal(posts.length, postsBeforeReading);

    await page.evaluate(() => history.replaceState(null, "", "#knowledge"));
    await show({ id: secondOutline, sample: "skew", shell: true });
    const knowledgeTab = page.getByRole("tab", { name: "Knowledge", exact: true });
    await knowledgeTab.waitFor();
    await page.reload();
    await openPoints();
    await map.getByRole("heading", { name: "Plan an exhibit" }).waitFor();
    assert.equal(new URL(page.url()).hash, "#knowledge");
    assert.equal(await knowledgeTab.getAttribute("aria-selected"), "true");
    assert.equal(summaryRequests, 0);
    await Promise.all([
      page.waitForResponse(response => response.url().endsWith("/api/studio/library/source")),
      page.getByRole("tab", { name: "Source", exact: true }).click(),
    ]);
    assert.equal(summaryRequests, 1);
    assert.deepEqual(errors, []);
    await page.close();
  }
}
