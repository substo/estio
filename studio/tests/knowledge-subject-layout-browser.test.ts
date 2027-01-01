import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test, type TestContext } from "node:test";
import { build } from "esbuild";
import { chromium, type Locator, type Page } from "playwright";
import postcss from "postcss";
import tailwindcss from "tailwindcss";

const origin = "https://subject-layout.fixture.invalid";
const knowledge = "./app/(main)/studio/(tenant)/knowledge";
const subject = knowledge + "/subjects/[subjectId]";
const subjectPath = "/studio/knowledge/subjects/orchard";
const loansPath = subjectPath + "?topic=loans";
const evidencePath = "/studio/knowledge/evidence/10000000-0000-4000-8000-000000000001/1/10000000-0000-4000-8000-000000000002";

async function assets() {
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
      import { useSyncExternalStore } from "react";
      import { createRoot } from "react-dom/client";
      import { AppShell } from "@/components/app-shell/app-shell";
      import { KnowledgeChatPanel } from "./app/(main)/studio/_components/knowledge-chat-panel";
      import { SubjectCrumbs, SubjectTabs } from "${subject}/subject-header";
      import { SubjectMaintenance } from "${subject}/subject-maintenance";
      import { SubjectKnowledgeChat } from "${subject}/subject-knowledge-chat";
      import { TopicTree } from "${subject}/topic-tree";
      import { UpdateToolbar } from "${subject}/update-review";
      import { SubjectOutline } from "${subject}/subject-outline";
      import { ReadingLevelProvider } from "${subject}/reading-level";
      import { SavedEvidenceViewer } from "${knowledge}/evidence/saved-evidence-viewer";

      const id = "orchard";
      const nestedFixture = location.pathname === "${subjectPath}";
      const node = (id, name, parent_id, children = [], depth = parent_id ? 1 : 0) => ({ id, name, parent_id, depth,
        kind: "page", group: "Library", children });
      const tree = node(id, "Orchard Library", null, [
        node("membership", "Membership", id), node("events", "Community events", id),
        node("archives", "Archives and collections", id),
        nestedFixture ? node("services", "Services", id, [node("loans", "Loans", "services", [], 2)]) : node("loans", "Loans", id),
      ]);
      const quote = "Library loans last sixteen days.";
      const evidence = { revision: 1, headRevision: 2, historical: true, quote, statementText: quote,
        subjectId: id, relation: "supports", position: {}, positionStatus: "quote_only", source: {
          name: "Synthetic loans handbook", kind: "paste", originalSaved: true,
        } };
      const change = { id: "proposal", topicId: "loans", topicName: "Loans", headline: quote, kind: "revise",
        state: "pending", reason: "ask_first", before: "Library loans last twelve days.", after: quote,
        quotes: [{ id: "loan-proof", title: evidence.source.name, quote, href: "${evidencePath}", position: "Saved paste" }], retiring: [], createdAt: "2026-12-15T00:00:00Z" };
      const section = {
        id: "10000000-0000-4000-8000-000000000001", text: quote,
        bullets: [{ text: quote, citations: ["10000000-0000-4000-8000-000000000002"] }],
        bulletCitations: { "10000000-0000-4000-8000-000000000002": { kind: "evidence", href: "${evidencePath}" } },
      };
      const filler = (label, topicId) => Array.from({ length: 10 }, (_, index) => ({
        id: label + index, text: label + " " + (index + 1), topicId,
      }));
      const subscribe = listener => {
        window.addEventListener("popstate", listener);
        return () => window.removeEventListener("popstate", listener);
      };
      function Fixture() {
        const params = new URLSearchParams(useSyncExternalStore(subscribe, () => location.search));
        const nested = nestedFixture && params.get("topic") === "loans";
        const review = nestedFixture ? params.get("view") === "review" : params.get("view") !== "subject";
        const pending = review && params.get("view") !== "empty";
        const tabs = [
          ...(review || nested ? [{ key: "review", label: "Review", href: nested ? "${loansPath}&view=review" : "?view=review",
            count: pending ? 1 : 0, current: review }] : []),
          { key: "sources", label: "Sources", href: "?view=subject" },
          { key: "history", label: "History", href: "?view=empty" },
        ];
        document.documentElement.classList.toggle("dark", params.has("dark"));
        return <AppShell product="studio" app="substo" activeLocationId="fixture" studioLocationId="fixture"
          locations={[]} platformLoginLocations={null} impersonation={null} canViewAiUsage={false} locationAdmin tenantHost={false}>
          {location.pathname === "${evidencePath}"
            ? <main className="mx-auto w-full min-w-0 max-w-3xl space-y-4 p-4 sm:p-6 md:p-8">
              <SavedEvidenceViewer evidence={evidence} />
            </main>
            : <main className="studio-visual knowledge-subject knowledge-form">
              <KnowledgeChatPanel contextKey={id} description={tree.name}
                initialFocus={{ topicId: "loans", label: "Loans" }}
                toolbar={<SubjectCrumbs subjectName={tree.name} subjectHref="/" />}
                subjectActions={<SubjectTabs tabs={tabs}
                  maintenance={<SubjectMaintenance locationId="fixture" subjectId={id} status={{ due: [], canDecide: true }} />}
                  more={<a className="studio-action" href="?view=subject">Subject settings</a>} />}
                chat={<SubjectKnowledgeChat locationId="fixture" subjectId={id} draftScope="fixture" setup={null} canLearn />}>
                <div className="knowledge-subject-grid">
                  <ReadingLevelProvider><div className="knowledge-subject-body">
                    <TopicTree locationId="fixture" tree={tree} editable selected={pending || nested ? "loans" : id} marked={pending ? "loans" : undefined} />
                    <SubjectOutline locationId="fixture" subjectId={id} subjectName={tree.name} canDecide
                      overviewId={nested ? undefined : id} overviewBullets={[]} all={false} initialCascades={[]}
                      targetId={nested && !pending ? "loans" : undefined} topicPaths={{ loans: ["Loans"] }}
                      topics={nested ? [{
                        id: "services", name: "Services", href: "${loansPath}",
                        bullets: [{ text: "Services summary", citations: [section.id] }],
                        sections: [...filler("Service", "services"), {
                          ...section, topicId: "loans", topicLabel: "Loans",
                          bullets: [section.bullets[0], { ...section.bullets[0], text: "Loan terms" }, { ...section.bullets[0], text: "Loan period" }],
                        }, ...filler("Loan detail", "loans")],
                      }] : [{ id, name: tree.name, href: "/", bullets: [], sections: [section] }]}
                      reviewing={review} reviewDetail={pending ? { v2: change, update: { id: change.id, topicId: "loans" },
                        subjectId: id, subjectName: tree.name } : null}
                      updatesToolbar={review && <UpdateToolbar locationId="fixture" exit={nested ? "${loansPath}" : "?view=subject"} position={pending ? 1 : 0}
                        total={pending ? 1 : 0} history={false} />} />
                  </div></ReadingLevelProvider>
                </div>
              </KnowledgeChatPanel>
            </main>}
        </AppShell>;
      }
      createRoot(document.querySelector("#root")).render(<Fixture />);
    ` },
    bundle: true, write: false, jsx: "automatic", platform: "browser", logLevel: "silent",
    define: { "process.env": "{}", "process.env.NODE_ENV": JSON.stringify("production") },
    plugins: [{
      name: "fixture-boundaries",
      setup(plugin) {
        const modules: Record<string, string> = {
          "@/app/(main)/admin/_actions/ai-usage": "export const getHeaderAiUsage = forbidden;",
          "@clerk/nextjs": "export const useAuth = () => ({isLoaded: true, sessionId: null});",
          "@/lib/access/opened": "export async function openedBusiness() {}",
          "next/navigation": `export const useRouter = () => ({ push: href => location.assign(href), back: () => history.back(), refresh() {} });
            export const usePathname = () => location.pathname, useSearchParams = () => new URLSearchParams(location.search);`,
          "next/link": `import { createElement } from "react";
            export default function Link({ href, scroll, prefetch, onClick, ...props }) {
              return createElement("a", { href, ...props, onClick(event) {
                onClick?.(event);
                if (event.defaultPrevented || location.pathname !== "${subjectPath}" ||
                  new URL(href, location.href).pathname !== "${subjectPath}") return;
                event.preventDefault();
                history.pushState(null, "", href);
                window.dispatchEvent(new PopStateEvent("popstate"));
              } });
            }`,
          "@/components/wrapper/brand-experience": "export const useBrandExperience = () => 'substo';",
          "@/app/(main)/admin/_components/impersonation-banner": "export const ImpersonationBanner = () => null;",
          "@/app/(main)/studio/actions": "export const openEstioStudioLocation = forbidden;",
          "@/config": "export default { auth: { enabled: true } };",
          "@/components/ai-cost-badge": "export const AICostBadge = () => null;",
          "@/components/notifications/admin-notification-bell": "export const AdminNotificationBell = () => null;",
          "@/components/tenant-header-selector": "export const TenantHeaderSelector = () => null;",
          "@/components/user-profile": "export const UserProfile = () => null;",
          "@/app/(main)/admin/viewings/sessions/_components/quick-assist-start-button": "export const QuickAssistStartButton = () => null;",
          "@/app/(main)/studio/_components/tenant-session-guard": "export const TenantSessionGuard = () => null;",
          "../../../../_components/knowledge-erasure-browser": "export const useKnowledgeDraftsReady = () => true;",
          "../maintenance-actions": "export const maintainSubject = forbidden;",
          "../topic-structure-actions": "export const loadSplitStatements = forbidden, previewSubjectTopicChange = forbidden, submitSubjectTopicChange = forbidden;",
          "./removal-controls-actions": "export const checkEmptyTopic = forbidden, removeEmptyTopic = forbidden, checkLibraryLink = forbidden, changeLibraryLink = forbidden;",
          "../actions": "export const submitChangeCommand = forbidden, submitSubjectCommand = forbidden;",
          "../../_review/actions": "export const openBulkBatch = forbidden, sealBulkBatch = forbidden, submitUpdateCommand = forbidden;",
          "../../_review/discussion-actions": `export const readKnowledgeConversation = async () => ({ ok: true, data: [] });
            export const askKnowledge = forbidden, decideKnowledgeSetupProposal = forbidden, readKnowledgeAnswer = forbidden, readKnowledgeLearning = forbidden;`,
          "../../_review/source-approval": "export const SourceApproval = () => null;",
          "../../_review/update-card": "export const UpdateCard = () => null;",
          "./inline-updates": "export const InlineUpdateCard = () => null, CascadeSteps = () => null;",
        };
        plugin.onResolve({ filter: /.*/ }, ({ path }) => path in modules ? { path, namespace: "fixture" } : undefined);
        plugin.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({
          contents: `function forbidden() { throw new Error("Command unavailable in layout fixture"); } ${modules[path]}`,
          resolveDir: process.cwd(),
        }));
      },
    }],
  });
  const global = await readFile("app/globals.css", "utf8");
  const { css } = await postcss([tailwindcss()]).process(global, { from: "app/globals.css" });
  return { script: bundle.outputFiles[0].text, css: css + await readFile(knowledge + "/knowledge-form.css", "utf8") };
}

async function assertPageWidth(page: Page, width: number) {
  assert.deepEqual(await page.evaluate(() => [innerWidth, document.documentElement.scrollWidth, window.scrollX]), [width, width, 0]);
}

async function assertReachable(locator: Locator, width: number) {
  const box = await locator.boundingBox();
  assert.ok(box && box.x >= 0 && box.x + box.width <= width + 0.5, `${await locator.evaluate(node => node.outerHTML)} at ${JSON.stringify(box)}`);
  await locator.click({ trial: true, timeout: 2_000 });
}

async function serveFixture(page: Page, fixture: Awaited<ReturnType<typeof assets>>) {
  await page.route("**/*", route => {
    const { origin: source, pathname } = new URL(route.request().url());
    if (source !== origin) return route.abort();
    if (pathname === "/bundle.js") return route.fulfill({ contentType: "application/javascript", body: fixture.script });
    if (pathname === "/styles.css") return route.fulfill({ contentType: "text/css", body: fixture.css });
    if (route.request().resourceType() !== "document") return route.abort();
    return route.fulfill({ contentType: "text/html", body: `
      <!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/styles.css">
      <div id="root"></div><script src="/bundle.js"></script>
    ` });
  });
}

test("subject actions and a pending topic fit without widening the document", { timeout: 90_000 }, async () => {
  const fixture = await assets();
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const width of [320, 360, 390, 430, 768, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 800 }, isMobile: width <= 430, hasTouch: width <= 430,
        reducedMotion: "reduce" });
      page.setDefaultTimeout(7_500);
      await serveFixture(page, fixture);
      const errors: Error[] = [];
      page.on("pageerror", error => errors.push(error));
      for (const theme of ["light", "dark"]) {
        const suffix = theme === "dark" ? "&dark" : "";
        for (const state of ["subject", "review", "empty"]) {
          await page.goto(`${origin}/?view=${state}${suffix}`);
          const more = page.getByRole("button", { name: "More", exact: true });
          const ask = page.getByRole("button", { name: "Ask AI", exact: true });
          await more.waitFor().catch(error => assert.fail([error.message, ...errors.map(item => item.message)].join("\n")));
          await assertPageWidth(page, width);
          await assertReachable(ask, width);
          const maintenance = page.getByRole("button", { name: "Maintenance", exact: true });
          await assertReachable(maintenance, width);
          await assertReachable(more, width);
          await more.focus();
          await page.keyboard.press("Enter");
          const settings = page.getByRole("link", { name: "Subject settings", exact: true });
          await assertReachable(settings, width);
          await assertPageWidth(page, width);
          await page.keyboard.press("Tab");
          assert.equal(await settings.evaluate(node => node === document.activeElement), true);
          await page.keyboard.press("Escape");
          assert.equal(await more.evaluate(node => node === document.activeElement), true);
          if (state === "subject") {
            const citation = page.getByRole("link", { name: "Open saved evidence 1" });
            assert.equal(await citation.getAttribute("href"), evidencePath);
            await assertReachable(citation, width);
            await citation.focus();
            await page.keyboard.press("Enter");
            await page.waitForURL(`${origin}${evidencePath}`);
            await page.getByTestId("evidence-quote").getByText("Library loans last sixteen days.").waitFor();
            await assertPageWidth(page, width);
            await page.getByRole("button", { name: "Back", exact: true }).click();
            await page.waitForURL(`${origin}/?view=subject${suffix}`);
            await citation.waitFor();
            await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Open saved evidence 1");
          }
          if (state === "empty") await page.getByText("Nothing waits for review.").waitFor();
          if (state !== "review") continue;
          const rail = page.getByRole("navigation", { name: width < 900 ? "Topic shortcuts" : "Topics", exact: true });
          const loans = rail.getByRole("link", { name: "Loans (a change waits here)", exact: true });
          assert.equal(await loans.getAttribute("aria-current"), "page");
          const before = page.getByTestId("v2-before");
          assert.ok(await before.evaluate(node => Math.abs(node.getBoundingClientRect().width - node.closest(".kf-change")!.getBoundingClientRect().width) <= 1));
          const grid = await page.locator(".knowledge-subject-grid").boundingBox();
          const block = await before.boundingBox();
          assert.ok(grid && block && Math.abs(grid.x + grid.width - block.x - block.width) <= 1);
          await maintenance.focus();
          await page.keyboard.press("Enter");
          const maintenanceDialog = page.getByRole("dialog", { name: "Subject maintenance" });
          await assertReachable(maintenanceDialog.getByRole("button", { name: "Run maintenance" }), width);
          await page.keyboard.press("Escape");
          await maintenanceDialog.waitFor({ state: "hidden" });
          await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Maintenance");
          if (width < 900) {
            assert.ok(await loans.evaluate(node => node.getBoundingClientRect().right <= node.parentElement!.getBoundingClientRect().right + 1));
            if (width <= 430) assert.ok(await rail.evaluate(node => node.scrollLeft > 0 && node.scrollWidth > node.clientWidth));
            const topics = page.getByRole("button", { name: "Topics", exact: true });
            await topics.focus();
            await page.keyboard.press("Enter");
            const dialog = page.getByRole("dialog", { name: "Topics" });
            await dialog.getByRole("link", { name: "Loans (a change waits here)", exact: true }).waitFor();
            await assertPageWidth(page, width);
            await page.keyboard.press("Escape");
            await dialog.waitFor({ state: "hidden" });
            await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Topics");
            const preceding = rail.getByRole("link", { name: "Archives and collections", exact: true });
            await preceding.evaluate(node => node.focus({ preventScroll: true }));
            await rail.evaluate(node => { node.scrollLeft = 0; });
            if (width <= 430) assert.ok(await loans.evaluate(node => node.getBoundingClientRect().left >= node.parentElement!.getBoundingClientRect().right));
            await page.keyboard.press("Tab");
            assert.ok(await loans.evaluate(node => node === document.activeElement && node.matches(":focus-visible")
              && node.getBoundingClientRect().right <= node.parentElement!.getBoundingClientRect().right + 1));
            await assertPageWidth(page, width);
          }
          if (width < 1024) {
            await ask.focus();
            await page.keyboard.press("Enter");
            const dialog = page.getByRole("dialog", { name: "Ask AI" });
            await dialog.getByText("Answers use only the selected Knowledge.").waitFor();
            await assertPageWidth(page, width);
            const field = dialog.getByRole("textbox", { name: "Question for Ask AI" });
            await assertReachable(field, width);
            await page.waitForFunction(() => document.activeElement?.hasAttribute("data-assistant-field"));
            await page.keyboard.press("Tab");
            await page.keyboard.press("Shift+Tab");
            assert.equal(await dialog.evaluate(node => node.contains(document.activeElement)), true);
            await page.keyboard.press("Escape");
            await dialog.waitFor({ state: "hidden" });
            await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Ask AI");
          }
          if (theme === "light" && (width === 320 || width === 1280)) {
            await ask.click();
            const field = page.getByRole("textbox", { name: "Question for Ask AI" });
            await field.fill("Subject draft");
            const menu = page.locator("[data-assistant-options]:visible > summary");
            await menu.press("Enter");
            const scope = page.getByRole("combobox", { name: "Search scope" });
            assert.equal(await scope.inputValue(), "topic");
            await scope.selectOption("all");
            await page.keyboard.press("Escape");
            await page.keyboard.press("Escape");
            await ask.waitFor();
            const discuss = page.getByRole("button", { name: "Discuss with AI" });
            await discuss.click();
            await page.getByText("Discuss this proposal").waitFor();
            assert.equal(await field.inputValue(), "");
            assert.equal(await menu.count(), 0);
            await field.fill("Proposal draft");
            await page.getByRole("button", { name: "Back to review" }).click();
            await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Discuss with AI");
            if (width < 1024) await ask.click();
            assert.equal(await field.inputValue(), "Subject draft");
            assert.match(await menu.innerText(), /All subjects/);
            await field.press("Escape");
            await ask.waitFor();
          }
          await page.getByRole("link", { name: "Open saved position" }).click();
          await page.getByTestId("evidence-quote").getByText("Library loans last sixteen days.").waitFor();
          await assertPageWidth(page, width);
          assert.deepEqual(errors, []);
        }
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
});

test("evidence Back restores the exact repeated citation on a nested topic", { timeout: 45_000 }, async t => {
  const fixture = await assets();
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const width of [1280, 360]) {
      await t.test(`${width}px`, view => checkNestedTopic(width, view));
    }

    async function checkNestedTopic(width: number, view: TestContext) {
      const mobile = width === 360;
      const page = await browser.newPage({ viewport: { width, height: 800 }, isMobile: mobile, hasTouch: mobile,
        reducedMotion: "reduce" });
      view.after(() => page.close());
      page.setDefaultTimeout(4_000);
      await serveFixture(page, fixture);
      const errors: Error[] = [];
      page.on("pageerror", error => errors.push(error));
      const target = page.locator("#knowledge-section-loans");
      const heading = page.getByRole("heading", { name: "Services", level: 1 });
      const citations = page.getByRole("link", { name: "Open saved evidence 2" });
      const reviewCard = page.locator("#knowledge-update-proposal");

      await page.goto(origin + subjectPath);
      const rail = page.getByRole("navigation", { name: mobile ? "Topic shortcuts" : "Topics", exact: true });
      const loans = rail.getByRole("link", { name: "Loans", exact: true });
      if (mobile) await loans.tap();
      else {
        await loans.focus();
        await page.keyboard.press("Enter");
      }
      await page.waitForURL(origin + loansPath);
      await heading.waitFor();
      assert.equal(await loans.getAttribute("aria-current"), "page");
      await assertTopicLanding();

      await page.goto(origin + loansPath);
      await assertTopicLanding();
      assert.deepEqual(await citations.evaluateAll(nodes => nodes.map(node => node.getAttribute("href"))),
        [evidencePath, evidencePath, evidencePath]);
      const ids = await citations.evaluateAll(nodes => nodes.map(node => node.id));
      assert.equal(new Set(ids).size, 3);
      for (const index of [1, 2, 0]) {
        if (mobile) await citations.nth(index).tap();
        else {
          await citations.nth(index).focus();
          await page.keyboard.press("Enter");
        }
        await backFromEvidence(loansPath, ids[index]);
      }

      await page.evaluate(() => sessionStorage.setItem("kf-evidence-opener", "missing-citation"));
      await page.reload();
      await assertTopicLanding();

      await page.getByRole("link", { name: "Review", exact: true }).click();
      await page.waitForURL(origin + loansPath + "&view=review");
      await page.waitForFunction(id => document.activeElement?.id === id, await reviewCard.getAttribute("id"));
      const reviewCitation = page.getByRole("link", { name: "Open saved position" });
      const reviewOpenerId = await reviewCitation.getAttribute("id");
      assert.ok(reviewOpenerId);
      await reviewCitation.click();
      await backFromEvidence(loansPath + "&view=review", reviewOpenerId);
      await page.getByRole("link", { name: "Close review" }).click();
      await page.waitForURL(origin + loansPath);
      await page.waitForFunction(() => document.activeElement?.matches("h1") && document.activeElement.textContent === "Services");
      assert.deepEqual(errors, []);

      async function assertTopicLanding() {
        await page.waitForFunction(() => document.activeElement?.id === "knowledge-section-loans");
        assert.ok(await target.evaluate(node => Math.abs(node.getBoundingClientRect().top) <= 1),
          `The nested topic should scroll into view at ${width}px`);
      }

      async function backFromEvidence(path: string, openerId: string) {
        await page.waitForURL(origin + evidencePath);
        await page.getByTestId("evidence-quote").getByText("Library loans last sixteen days.").waitFor();
        assert.equal(await page.evaluate(() => sessionStorage.getItem("kf-evidence-opener")), openerId);
        await page.getByRole("button", { name: "Back", exact: true }).click();
        await page.waitForURL(origin + path);
        await page.waitForFunction(() => sessionStorage.getItem("kf-evidence-opener") === null);
        assert.equal(await page.evaluate(() => document.activeElement?.id), openerId, `Focus after Back at ${width}px`);
      }
    }
  } finally {
    await browser.close();
  }
});
