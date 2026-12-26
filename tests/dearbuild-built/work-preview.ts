// Local rehearsal only. No real manifests, task rows or release acknowledgements.
import { projectChanges } from "../../lib/build/chat-task-server";
import type { Publication } from "../../lib/build/release-publication";

const [checkout, head, base] = process.argv.slice(2);
const { graph, sourceAreas } = require("../../scripts/dearbuild-release-graph.cjs") as {
  graph(root: string, revision: string): string;
  sourceAreas(root:string,revision:string):Record<string,string[]>;
};

function preview() {
  if (!base) return "No local release branch to compare.";
  if (base === head) return "Candidate matches the local release branch.";
  let source: string;
  try {
    source = graph(checkout, head);
  } catch {
    return "Could not verify local Git ancestry. Check the baseline before release.";
  }
  const parents = new Map<string, string[]>();
  for (const line of source.split("\n").reverse()) {
    const [id, ...edges] = line.split(" ");
    parents.set(id, edges);
  }
  if (!parents.has(base)) return "The local release branch is outside this candidate. Check again after integration.";
  const previous: Publication = {
    revision: base, buildId: "preview-base", fingerprint: "a".repeat(64),
    slot: "blue", at: "2099-01-01T00:00:00+00:00",
  };
  const candidate: Publication = {
    revision: head, buildId: "preview-head", fingerprint: "b".repeat(64),
    slot: "green", at: "2099-01-02T00:00:00+00:00",
  };
  let areas: Map<string,string[]> | undefined;
  try { areas = new Map(Object.entries(sourceAreas(checkout,head))); } catch { /* Optional build metadata. */ }
  const entries = projectChanges([], { releases: [candidate, previous], parents, areas, partial: false }, true);
  const titles = entries.filter(row => "reviewedEdit" in row && row.reviewedEdit &&
      "publishedIn" in row && row.publishedIn === head)
    .map(row => row.what);
  return titles.length ? titles.join(" / ") : entries.find(row=>row.revision===head && row.what.startsWith("Code changes · "))?.what ??
    "Only a generic title without a linked task. Add a reviewed edit before release. See change-history.md.";
}

console.log("Work preview (local Git, first page, no tasks) —", preview());
