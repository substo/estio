// Renders the Phase 12 source-card states with fixture data into static HTML for screenshots. Run with --experimental-test-module-mocks.
import React from "react";
import { mock } from "node:test";
import { writeFileSync } from "node:fs";
import { renderToStaticMarkup as render } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";

Object.assign(globalThis, { React });
const root = new URL("../", import.meta.url).href;
mock.module("server-only", { namedExports: {} });
const noop = async () => ({});
mock.module(new URL("app/(main)/studio/(tenant)/knowledge/subjects/[subjectId]/sources/actions.ts", root).href,
  { namedExports: { changeCheckoutAction: noop, changeSourceAction: noop, quickTestSourceAction: noop, saveSourceAction: noop } });

const router = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} } as never;
const renderToStaticMarkup = (node: React.ReactElement) => render(<AppRouterContext.Provider value={router}>{node}</AppRouterContext.Provider>);

async function main() {
  const { SourcesView } = await import("../app/(main)/studio/(tenant)/knowledge/subjects/[subjectId]/sources/sources-view");
  const { CONVERSATION_AGENTS, CONVERSATION_AGENT_LABELS } = await import("../lib/studio/knowledge-conversations-policy");
  const subject = "72627b67-3bb2-4298-ba88-4ef41ca25c40";
  const started = new Date(Date.now() - 24 * 60_000).toISOString();
  const watch = {
    id: "72627b67-3bb2-4298-ba88-4ef41ca25c41", subject_id: subject, source_type: "agent_conversations" as const,
    target: { repoPath: "/Users/owner/Projects/Estio", agents: ["claude_code", "codex", "t3_code"], backfillDays: "all" },
    authority: "internal", cadence_hours: 24, trust_auto_apply: false, enabled: true, last_checked_at: new Date(Date.now() - 50_000).toISOString(),
    last_fingerprint: null, next_run_at: new Date(Date.now() + 45_000).toISOString(), last_error: null, quick_test_pending: false,
    progress: { read: 2480, total: 4120, startedAt: started },
  };
  const labels = { agent_conversations: "Coding conversations", youtube_channel: "YouTube channel", youtube_comments: "YouTube comments", web_page: "Web page",
    web_section: "Web section", rss: "RSS or changelog", repository_docs: "Repository docs" } as never;
  const view = renderToStaticMarkup(<SourcesView locationId="loc" subjectId={subject} subjectName="Substo" watches={[watch as never]} labels={labels} canEdit={false}
    checkouts={[{ path: "/Users/owner/Projects/Estio", t3: true }]} />);
  const agents = renderToStaticMarkup(<fieldset className="grid max-w-sm gap-1 rounded-lg border bg-card p-4">
    <legend className="mb-1 px-1 text-sm font-medium">Coding agents</legend>
    {CONVERSATION_AGENTS.map(agent => <label key={agent} className="flex min-h-9 items-center gap-2 text-sm">
      <input type="checkbox" className="size-4 accent-primary" defaultChecked readOnly />{CONVERSATION_AGENT_LABELS[agent]}</label>)}
    <p className="mt-2 text-xs text-muted-foreground">T3 Code is read in place and includes its sub-agent threads, labelled as sub-agent work. Quick test reads whichever conversation is newest.</p>
  </fieldset>);
  const page = (body: string) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="app.css"></head><body class="bg-background text-foreground">${body}</body></html>`;
  writeFileSync("/tmp/kbf/shots/source-card.html", page(view));
  writeFileSync("/tmp/kbf/shots/agents.html", page(`<main class="p-6">${agents}</main>`));
}
main().catch(error => { console.error(error); process.exit(1); });
