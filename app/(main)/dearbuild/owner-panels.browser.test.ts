import assert from "node:assert/strict";
import test from "node:test";
import type { Route } from "playwright";
import type { OwnerPanel } from "@/lib/build/owner-panels-api";
import { researchPanelHeader } from "@/lib/build/owner-panels-api";
import { origin, prepareWorkspace } from "./offline-browser";

const date = "2026-12-20T08:30:00.000Z";
const empty = { more: false, items: [] };
const question="What checks duplicate imports?";
const observation={
  app:"estio" as const,feature:"feature-add",question,source:"https://github.com/example/library",commit:"abcdef012345",
  revision:"a".repeat(40),buildId:"fixture",checkedAt:date,releasedAt:date,
  answer:{finding:"<b>Only the form was observed.</b>",uncertainty:"Live behavior is unknown.",
    files:["app/(main)/studio/(tenant)/library/"+ "a".repeat(80) + "/page.tsx"]},
};
const result = {
  status: "done" as const, title: "Keep source notes", outcome: "Retain the notes after each import.",
  acceptance: ["Notes stay linked."], updatedAt: date,
  story: { concept: "A shorter import flow.", achieved: ["Kept the original notes."], howItWorks: [], next: [] },
};

test("owner panels fit phone and desktop, disclose details by keyboard, and close on a late denial", async t => {
  const { browser, js, css } = await prepareWorkspace({
    launch: { channel: "chrome", args: ["--disable-background-networking"] },
    contents: `
      import { useState } from "react";
      import { createRoot } from "react-dom/client";
      import { DearBuildAccess } from "./app/(main)/dearbuild/access-boundary";
      import { OwnerDashboardShell } from "./app/(main)/dearbuild/owner-dashboard-shell";
      import { OwnerPanels } from "./app/(main)/dearbuild/owner-panels";
      function Fixture() {
        const [view, setView] = useState("home");
        const [app, setApp] = useState();
        return <DearBuildAccess current="Workspace" showNavigation={false}>
          <OwnerDashboardShell view={view} setView={setView} app={app} setApp={setApp}>
            <OwnerPanels view={view} app={app} />
          </OwnerDashboardShell>
        </DearBuildAccess>;
      }
      createRoot(document.querySelector("#root")).render(<Fixture />);
    `,
  });
  t.after(() => browser.close());

  for (const width of [390, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: width === 390 });
    t.after(() => context.close());
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const errors: string[] = [];
    let malformed = true;
    let delayed: Route | undefined;
    page.on("pageerror", error => errors.push(error.message));
    await context.route("**/*", async route => {
      const url = new URL(route.request().url());
      assert.equal(url.origin, origin);
      if (url.pathname === "/fixture.js") return route.fulfill({ contentType: "text/javascript", body: js });
      if (url.pathname === "/fixture.css") return route.fulfill({ contentType: "text/css", body: css });
      if (url.pathname === "/dearbuild") return route.fulfill({ contentType: "text/html", body: `
        <!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
        <link rel="stylesheet" href="/fixture.css"><div id="root"></div><script type="module" src="/fixture.js"></script>
      ` });
      assert.equal(url.pathname, "/api/build/owner-panels");
      assert.equal(route.request().method(), "GET");
      const app = url.searchParams.get("app");
      assert.ok(app === null || app === "estio" || app === "substo");
      const base = { mode: "lookup-only", app } as const;
      const view = url.searchParams.get("view");
      switch (view) {
        case "home":
          return route.fulfill({ json: { ...base, view, attention: empty, blockers: empty } satisfies OwnerPanel });
        case "work":
          assert.equal(route.request().headers()[researchPanelHeader],"v1");
          if (app === "substo") {
            delayed = route;
            return;
          }
          if (malformed) {
            malformed = false;
            return route.fulfill({ json: { ...base, view, projectId: "private response field" } });
          }
          return route.fulfill({ json: {
            ...base, view, attention: empty, blockers: empty, progress: empty,
            results: { more: false, items: [{ ...result, acceptance: [...result.acceptance] },
              {status:"done",title:"Library",updatedAt:date,outcome:question,acceptance:["Review"],research:observation},
              {status:"done",title:"Library",updatedAt:date,outcome:"Check source notes",acceptance:["Review"],
                research:{...observation,question:"Check source notes",answer:null}}] },
          } satisfies OwnerPanel });
        case "playbook":
          return route.fulfill({ json: {
            ...base, view, repositoryGuidance: ["AGENTS.md"],
            approved: { status: "complete", items: [{
              name: "Library", app: "both", kind: "decision", text: "Keep approved notes.", acceptedAt: date,
            }] },
            instructions: (["talk", "task", "review"] as const)
              .map(name => ({ name, source: "default", text: "Read approved guidance." })),
          } satisfies OwnerPanel });
        case "settings":
          return route.fulfill({ json: {
            ...base, view, project: { name: "Estio and Substo", editions: ["estio", "substo"], repositories: ["github.com/substo/estio"] },
            queue: "enabled", worker: { lastSeenAt: date }, inventory: null, dailyReview: "off", autopilot: "off",
            permissions: { role: "owner", execution: "off", externalReports: "off", reviewCapture: "off", workflowActions: "off", pilotSetup: "off" },
          } satisfies OwnerPanel });
        default:
          assert.fail("Unexpected panel " + view);
      }
    });

    await page.goto(origin + "/dearbuild");
    await page.getByText("No other results or blockers to review.").waitFor();
    assert.equal(await page.getByRole("heading", { name: "Home", exact: true }).count(), 0);
    assert.equal(await page.getByRole("button", { name: "Refresh", exact: true }).count(), 0);

    await page.getByRole("button", { name: "Work", exact: true }).press("Enter");
    await page.getByRole("alert").getByText("Couldn’t load Work.").waitFor();
    assert.doesNotMatch(await page.locator("body").innerText(), /private response field/);
    await page.getByRole("button", { name: "Retry" }).press("Enter");
    const detail = page.locator("summary").filter({ hasText: "Keep source notes" });
    await detail.press("Enter");
    await page.getByText("Kept the original notes.", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    await detail.press("Enter");
    assert.equal(await page.getByText("Kept the original notes.", { exact: true }).isVisible(), false);
    const finding=page.locator("summary").filter({hasText:question});
    await finding.press("Enter");
    await page.getByText(observation.answer.finding,{exact:true}).waitFor();
    await page.getByText(observation.answer.uncertainty,{exact:true}).waitFor();
    await page.getByText(observation.answer.files[0],{exact:true}).waitFor();
    await page.getByText(observation.source,{exact:false}).first().waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
    await finding.press("Enter");
    assert.ok(await finding.evaluate(node=>document.activeElement===node));
    await page.locator("summary").filter({hasText:"Check source notes"}).press("Enter");
    await page.getByText(/no usable finding/).waitFor();

    await page.getByRole("button", { name: "Playbook", exact: true }).press("Enter");
    await page.getByText("Keep approved notes.", { exact: true }).waitFor();
    await page.locator("summary").filter({ hasText: "Doing a task" }).press("Enter");
    await page.getByText("Read approved guidance.", { exact: true }).filter({ visible: true }).waitFor();

    await page.getByRole("button", { name: "Settings", exact: true }).press("Enter");
    const worker = page.locator("summary").filter({hasText:"Build worker and queue"});
    await worker.waitFor();
    assert.equal(await page.getByText("Saved inventory",{exact:true}).isVisible(),false);
    await worker.press("Enter");
    await page.getByText(/This worker does not run Ask AI/).waitFor();
    await page.getByRole("heading", { name: "Execution queue", exact: true }).waitFor();
    const execution = page.getByRole("region", { name: "Execution queue" });
    assert.match(await execution.innerText(), /Saved queue switch\s+Enabled/);
    assert.match(await execution.innerText(), /Worker claims in lookup mode\s+Off/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    await worker.press("Enter");
    assert.equal(await execution.isVisible(),false);
    assert.ok(await worker.evaluate(node=>document.activeElement===node));

    await page.getByRole("combobox", { name: "Edition", exact: true }).selectOption("substo");
    await page.getByText("Current selection", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Work", exact: true }).press("Enter");
    await page.getByText("Loading Work…").waitFor();
    await page.getByRole("button", { name: "Playbook", exact: true }).press("Enter");
    await page.getByText("Keep approved notes.", { exact: true }).waitFor();
    await page.getByRole("heading", { name: "Studio preferences" }).waitFor();
    assert.match(await page.getByRole("region", { name: "Studio preferences" }).innerText(), /one consistent breadcrumb/);
    const releases=page.getByRole("region", {name:"Release preferences"});
    assert.equal(await releases.getByRole("listitem").count(),3);
    assert.match(await releases.innerText(),/Mac disk targets trigger alerts and cleanup only/);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true);
    assert.ok(delayed);
    await delayed.fulfill({ status: width === 390 ? 401 : 403, json: { error: "Private denial detail" } });
    await page.getByRole("alert").getByText("DearBuild access denied").waitFor();
    assert.equal(await page.getByText("Keep approved notes.", { exact: true }).count(), 0);
    assert.deepEqual(errors, []);
    await context.close();
  }
});
