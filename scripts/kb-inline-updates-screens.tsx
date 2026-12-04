// Renders the in-place update review with sample data into static HTML for screenshots.
// Run: npx tsx --experimental-test-module-mocks scripts/kb-inline-updates-screens.tsx <outDir>
import React from "react";
import { mock } from "node:test";
import { writeFileSync } from "node:fs";
import { renderToStaticMarkup as render } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";

Object.assign(globalThis, { React });
const root = new URL("../", import.meta.url).href;
mock.module("server-only", { namedExports: {} });
const noop = async () => ({ ok: true, data: [] });
mock.module(new URL("app/(main)/studio/(tenant)/knowledge/subjects/actions.ts", root).href, { namedExports: { submitReadingLevelCommand: noop, retryCascadeStep: noop, submitSubjectCommand: noop } });
mock.module(new URL("app/(main)/studio/(tenant)/knowledge/updates/actions.ts", root).href, { namedExports: { submitUpdateCommand: noop, alwaysApplyFromSource: noop } });

const router = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} } as never;
const outDir = process.argv[2] ?? "/tmp/kbi/shots";
const markup = (node: React.ReactElement) => render(<AppRouterContext.Provider value={router}>{node}</AppRouterContext.Provider>);
const page = (body: string, title: string) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="app.css"></head><body class="studio-visual" style="background:var(--studio-canvas)"><main class="knowledge-subject">${body}</main></body></html>`;
/** The Result view only changes data-view and the pressed segment, so the static page can show it without a client. */
const resultView = (html: string) => html.replaceAll('data-view="changes"', 'data-view="result"')
  .replaceAll('aria-pressed="true">Changes', 'aria-pressed="false">Changes').replace(/aria-pressed="false">Result/g, 'aria-pressed="true">Result');

async function main() {
  const { SubjectOutline } = await import("../app/(main)/studio/(tenant)/knowledge/subjects/[subjectId]/subject-outline");
  const subject = "72627b67-3bb2-4298-ba88-4ef41ca25c40", topic = "72627b67-3bb2-4298-ba88-4ef41ca25c41";
  const ids = Array.from({ length: 12 }, (_, index) => `72627b67-3bb2-4298-ba88-4ef41ca25c${(50 + index).toString(16)}`);
  const evidence = (title: string, quote: string, authority: "official" | "expert" | "internal") => ({
    id: null, sourceId: ids[11], title, savedSource: false, authority, citation: { quote }, sourceUrl: "https://example.com/orchard-guide", watch: null });
  const update = (n: number, action: "revise" | "add" | "retire" | "corroborate", target: string | null, before: string | null, after: string | null, extra = {}) => ({
    id: ids[n], action, topicId: topic, topicName: "Irrigation", targetInsightId: target, before, after, reasoning: "A newer source describes this differently.",
    evidence: [evidence("Orchard irrigation guide", after ?? before ?? "", "official")], unconfirmed: false, authority: "official" as const, lens: "how_to" as const,
    canEdit: action !== "retire" && action !== "corroborate", href: `/studio/knowledge/subjects/${subject}?topic=${topic}&update=${ids[n]}`, ...extra });
  const revise = update(0, "revise", ids[5], "Use drip irrigation at the roots. Water less after rain.",
    "Use drip irrigation at the roots, checking soil moisture first. Water less after rain and never at midday.");
  const add = update(1, "add", null, null, "Mulch around each tree keeps the soil moist between waterings.");
  const retire = update(2, "retire", ids[6], "Sprinkle the leaves every evening.", null);
  const all = [revise, add, retire];
  const levels = (headline: string, bullets: string[]) => ({ headline, bullets });
  const step = (n: number, kind: "levels" | "parent" | "subject", status: string, extra = {}) => ({
    id: `${ids[8]}${n}`, step: n as 2 | 3 | 4, kind, targetKind: kind === "levels" ? "takeaway" as const : "topic" as const, targetId: ids[7], name: kind === "levels" ? null : kind === "parent" ? "Irrigation" : "Orchard",
    status: status as never, decision: null, reason: null, jobId: ids[9], jobStatus: "succeeded", insightId: ids[5], updatedAt: new Date().toISOString(), revision: null, before: null, proposal: null, ...extra });
  const running = { id: ids[10], insightId: ids[3], source: null, steps: [step(2, "levels", "queued"), step(3, "parent", "waiting"), step(4, "subject", "waiting")] };
  const review = { id: ids[10], insightId: ids[4], source: null, steps: [
    step(2, "levels", "applied", { decision: "update", reason: "The text now names soil checks." }),
    step(3, "parent", "review", { decision: "update", reason: "The overview should mention checking soil first.",
      before: levels("Care of the orchard", ["Water trees at the roots.", "Keep a weekly record.", "Adjust for rain."]),
      proposal: levels("Care of the orchard, starting with soil checks", ["Check soil moisture, then water trees at the roots.", "Keep a weekly record.", "Adjust for rain."]) }),
    step(4, "subject", "waiting")] };
  const done = { id: ids[10], insightId: ids[2], source: null, steps: [
    step(2, "levels", "applied", { decision: "update", reason: "The bullets now include the midday rule." }),
    step(3, "parent", "unchanged", { decision: "unchanged", reason: "The overview already covers watering times." }),
    step(4, "subject", "unchanged", { decision: "unchanged", reason: "The parent overview did not change, so the subject overview still holds." })] };
  const section = (n: number, text: string, extra = {}) => ({ id: ids[n], text, headline: text.split(".")[0], bullets: [text.split(". ")[0] + "."], status: "Verified" as const, ...extra });
  const topicOutline = (sections: unknown[]) => ({ id: topic, name: "Irrigation", kind: "page" as const, route: null, href: `/studio/knowledge/subjects/${subject}?topic=${topic}`,
    headline: "How to water an orchard", bullets: [], sections } as never);
  const view = (sections: unknown[], props: Record<string, unknown>) => markup(<SubjectOutline locationId="loc" canDecide subjectName="Orchard" overviewBullets={[]} topics={[topicOutline(sections)]}
    all={false} questionCount={0} {...props} />);
  const base = [
    section(5, "Use drip irrigation at the roots. Water less after rain.", { updates: [revise], evidence: [] }),
    section(6, "Sprinkle the leaves every evening.", { updates: [retire] }),
    section(2, "Water in the early morning. Avoid midday.", { cascade: done }),
    section(3, "Record rainfall once a week.", { cascade: running }),
    section(4, "Check soil moisture before every watering.", { cascade: review }),
    { id: `update:${add.id}`, text: add.after, headline: `New takeaway: ${add.after.slice(0, 90)}`, updates: [add] },
  ];
  const p = { updates: all, totalUpdates: 3 };
  const full = view(base, { ...p, activeUpdateId: revise.id });
  writeFileSync(`${outDir}/toolbar-indicator.html`, page(view(base.map(entry => ({ ...(entry as object), cascade: undefined })), p), "Toolbar indicator"));
  writeFileSync(`${outDir}/diff-changes.html`, page(full, "In-place diff, Changes"));
  writeFileSync(`${outDir}/diff-result.html`, page(resultView(full), "In-place diff, Result"));
  writeFileSync(`${outDir}/cascade-steps.html`, page(view([section(3, "Record rainfall once a week.", { cascade: running }), section(4, "Check soil moisture before every watering.", { cascade: review }),
    section(2, "Water in the early morning. Avoid midday.", { cascade: done })], { updates: [], totalUpdates: 0, activeUpdateId: undefined, }).replace("level=2", ""), "Cascade steps"));
  writeFileSync(`${outDir}/empty.html`, page(view([section(2, "Water in the early morning. Avoid midday.")], { updates: [], totalUpdates: 0 }), "No updates"));
}
main().catch(error => { console.error(error); process.exit(1); });
