import test from "node:test";
import assert from "node:assert/strict";
import { applyFilters, defaultFilters, firstLine, productMap, techOf, workStatus } from "./features";
import { deployed, mergeWords, releaseFrom } from "./release";

const file = (id: string, path: string, kind = "resource", extra: object = {}) => ({ id, spec: { kind, name: path, purpose: "Source inventory; purpose needs owner curation", sourceRefs: [path], ...extra } });
const page = (id: string, path: string, section: string, name: string, route: string) => file(id, path, "page", { section, name, route });
const at = (h: number) => new Date(Date.UTC(2026, 10, 6, h)).toISOString();
const story = (area: string, concept: string, h = 1) => ({ area, concept, achieved: [], howItWorks: [], next: [], updatedAt: at(h) });
const job = (id: string, state: string, opts: { title?: string; scope?: string[]; nodeIds?: string[]; story?: object; merge?: object; h?: number } = {}) => ({
  id, state, updatedAt: at(opts.h ?? 1),
  spec: { title: opts.title ?? id, outcome: `${id} outcome. More.`, scope: opts.scope ?? ["lib/x.ts"], nodeIds: opts.nodeIds ?? [] },
  checkpoint: { ...(opts.story ? { story: opts.story } : {}), ...(opts.merge ? { merge: opts.merge } : {}) },
});

const nodes = [
  page("p-lib", "app/(main)/studio/library/page.tsx", "Studio", "Library", "/studio/library"),
  page("p-conv", "app/(main)/admin/conversations/page.tsx", "CRM", "Conversations", "/admin/conversations"),
  page("p-onb", "app/(main)/admin/onboarding/page.tsx", "CRM", "Onboarding", "/admin/onboarding"),
  file("f-libimport", "lib/studio/library-import.ts"),
  file("f-libcomp", "app/(main)/studio/library/_components/card.tsx"),
  file("f-convlist", "components/conversations/list.tsx"),
  file("f-wa", "lib/whatsapp/send.ts"),
  file("f-cron", "app/api/cron/whatsapp-outbound/route.ts"),
  file("f-queue", "lib/queue/whatsapp-outbound.ts"),
  file("f-jobid", "lib/queue/job-id.ts"),
  file("f-onb", "lib/onboarding/flow.ts"),
  { id: "concept-research", spec: { kind: "feature", name: "Continuous research", purpose: "Idea: find outlier videos; explain why.", product: "studio", coverage: "inferred", sourceRefs: ["lib/studio/library-import.ts"] } },
  { id: "feature-abc", spec: { kind: "feature", name: "Conversation list", purpose: "Shows every conversation.", product: "crm", coverage: "confirmed", sourceRefs: [] } },
  { id: "rule-x", spec: { kind: "rule", name: "Boundaries", purpose: "Rules", sourceRefs: [] } },
];
const edges = [
  { fromId: "p-conv", toId: "f-convlist", kind: "uses" }, { fromId: "f-convlist", toId: "f-wa", kind: "uses" },
  { fromId: "f-cron", toId: "f-queue", kind: "uses" }, { fromId: "f-queue", toId: "f-wa", kind: "uses" },
  { fromId: "p-lib", toId: "f-libcomp", kind: "uses" }, { fromId: "f-libcomp", toId: "f-libimport", kind: "uses" },
  { fromId: "p-lib", toId: "concept-research", kind: "contains" }, { fromId: "p-conv", toId: "feature-abc", kind: "contains" },
  { fromId: "concept-research", toId: "f-libimport", kind: "reads" },
];
const jobs = [
  job("lib-1", "external-working", { title: "Studio Library redesign", scope: ["app/(main)/studio/", "lib/studio/"], story: story("Studio Library", "The Library keeps sources.", 5), h: 5 }),
  job("lib-2", "done", { title: "Library cards", scope: ["app/(main)/studio/library/_components/card.tsx"], story: story("Studio Library", "Cards only.", 6), h: 6, merge: { state: "merged", at: at(6), sha: "a".repeat(40) } }),
  job("onb", "external-done", { title: "Business onboarding", scope: ["lib/onboarding/", "app/(main)/admin/onboarding/"], story: story("Onboarding", "Research-first chat.") }),
  job("idea-1", "proposed", { title: "Tidy conversations", nodeIds: ["f-convlist"] }),
  job("research", "approved", { nodeIds: ["concept-research"] }),
  job("wa", "done", { scope: ["lib/whatsapp/send.ts"], story: story("WhatsApp", "WhatsApp sending."), merge: { state: "queued", at: at(2) } }),
  job("loose", "failed", { title: "Loose task" }),
  job("dropped", "revoked", { title: "Dropped" }),
];
const map = productMap({ nodes, edges, jobs });
const item = (name: string) => map.features.find(f => f.name === name)!;

test("each piece of work belongs to exactly one entry, in the documented order", () => {
  const attached = map.features.flatMap(f => f.jobIds);
  assert.equal(attached.length, new Set(attached).size);
  assert.deepEqual([...attached].sort(), ["idea-1", "lib-1", "lib-2", "loose", "onb", "research", "wa"]);
  assert.equal(map.byJob.get("research"), "concept-research"); // 1. a feature record it names
  assert.equal(map.byJob.get("wa"), "tech:whatsapp"); // 2. an entry named like its story area
  assert.deepEqual(item("Studio Library").jobIds, ["lib-2", "lib-1"]); // 3. a shared story area, newest first
  assert.equal(map.byJob.get("idea-1"), "page:p-conv"); // 4. the page importing a named file
  assert.equal(item("Loose task").kind, "feature"); // 5. itself
  assert.ok(!map.features.some(f => f.name === "Dropped" || f.name === "Boundaries"));
});

test("status: doing beats done beats ideas; things that exist are done", () => {
  assert.equal(item("Studio Library").status, "doing");
  assert.equal(item("Onboarding").status, "done");
  assert.equal(item("CRM › Conversations").status, "idea");
  assert.equal(item("Continuous research").status, "doing");
  assert.equal(item("Conversation list").status, "done"); // confirmed from a screen: exists
  assert.equal(item("WhatsApp").status, "doing"); // finished but its merge is queued
  assert.equal(item("WhatsApp outbound").status, "done");
  assert.equal(workStatus({ state: "revoked", checkpoint: null }), null);
  assert.equal(workStatus({ state: "review", checkpoint: null }), "doing");
  const bare = productMap({ nodes: [nodes[11]], edges: [], jobs: [] });
  assert.equal(bare.features[0].status, "idea");
});

test("the story is told by the record covering the most, and the summary is its first sentence", () => {
  assert.equal(item("Studio Library").story?.concept, "The Library keeps sources.");
  assert.equal(item("Studio Library").summary, "The Library keeps sources.");
  assert.equal(item("Continuous research").summary, "Find outlier videos.");
  assert.equal(firstLine("Owner clarified scope 2026-11-05: PLATFORM BUILD owns requests; more"), "Platform Build owns requests.");
});

test("places, apps, pages and technologies come from paths and links", () => {
  const lib = item("Studio Library");
  assert.deepEqual(lib.areas, ["Studio"]);
  assert.equal(lib.app, "both");
  assert.deepEqual(lib.pageIds, ["p-lib"]);
  assert.deepEqual(lib.workPageIds, ["p-lib"]); // a file in the page's private folder
  assert.deepEqual(item("Onboarding").areas, ["Platform"]);
  assert.deepEqual(item("Onboarding").workPageIds, ["p-onb"]);
  const proc = item("WhatsApp outbound");
  assert.equal(proc.kind, "process");
  assert.equal(proc.app, "unknown");
  assert.deepEqual(proc.tech, ["WhatsApp"]);
  assert.match(proc.summary, /^Runs on a schedule and through the background queue\. Uses WhatsApp\.$/);
  assert.ok(!map.features.some(f => f.name === "Job id"));
  const wa = item("WhatsApp");
  assert.equal(wa.app, "both");
  assert.deepEqual(wa.pageIds, ["p-conv"]); // reached within two imports
  assert.deepEqual(wa.processIds, [proc.id]);
  assert.deepEqual(item("CRM › Conversations").tech, ["WhatsApp"]);
  assert.deepEqual(item("Continuous research").relatedIds, []);
  assert.deepEqual(item("CRM › Conversations").relatedIds, ["feature-abc"]);
  assert.deepEqual(map.featuresOfPage.get("p-lib"), ["concept-research"]);
  assert.deepEqual(techOf("lib/crm/puppeteer-service.ts"), ["Puppeteer", "Old CRM"]);
});

test("filters: open work by default, then area, app, kind, technology and search words", () => {
  const names = (f = defaultFilters) => applyFilters(map.features, f).shown.map(x => x.name);
  assert.ok(!names().includes("Onboarding"));
  assert.ok(names({ statuses: ["done"] }).includes("Onboarding"));
  assert.deepEqual(applyFilters(map.features, defaultFilters).counts, { doing: 4, idea: 1, done: 3 });
  assert.deepEqual(names({ ...defaultFilters, area: "Studio" }), ["Studio Library", "Continuous research"]);
  for (const app of ["estio", "substo"] as const) {
    assert.ok(names({ ...defaultFilters, app }).includes("Studio Library"));
    assert.ok(names({ ...defaultFilters, app }).includes("CRM › Conversations"));
    assert.ok(!names({ ...defaultFilters, app }).includes("Loose task"));
  }
  assert.deepEqual(names({ ...defaultFilters, kind: "technology" }), ["WhatsApp"]);
  assert.deepEqual(names({ statuses: ["doing", "idea", "done"], tech: "WhatsApp" }).sort(), ["CRM › Conversations", "WhatsApp", "WhatsApp outbound"].sort());
  assert.deepEqual(names({ ...defaultFilters, q: "library sources" }), ["Studio Library"]);
  assert.deepEqual(names({ ...defaultFilters, q: "nothing like this" }), []);
});

const feature = (id: string, extra: object = {}) => ({ id, spec: { kind: "feature", name: id, purpose: id, ...extra } });
const contains = (fromId: string, toId: string) => ({ fromId, toId, kind: "contains" });
const scannedPage = (id: string, path: string, section: string, route: string) => ({
  id: `file-${id}`,
  spec: { ...file(id, path, "page").spec, section, name: id, route, app: "both" as const, naming: "derived" },
});

test("scanned routes use host policy and keep their owner names and links", () => {
  const listings = { id: "file-listings", spec: { ...scannedPage("listings", "app/(main)/admin/properties/[id]/view/page.tsx", "CRM", "/admin/properties/[id]/view").spec, naming: "owner", name: "Listing details" } };
  const sharedContact = scannedPage("contact", "app/(main)/admin/contacts/[id]/view/page.tsx", "CRM", "/admin/contacts/[id]/view");
  const sharedEditor = scannedPage("editor", "app/(main)/admin/content/website/appearance/page.tsx", "CRM", "/admin/content/website/appearance");
  const studio = scannedPage("library", "app/(main)/studio/(tenant)/library/page.tsx", "Studio", "/studio/library");
  const platform = scannedPage("build", "app/(main)/admin/platform/build/page.tsx", "Platform admin", "/admin/platform/build");
  const substoSite = scannedPage("generic site", "app/(substo-site)/sites/[siteSlug]/page.tsx", "Public website", "/sites/[siteSlug]");
  const estioSite = scannedPage("property site", "app/(public-site)/[domain]/page.tsx", "Public website", "/[domain]");
  const settings = { id: "file-settings", spec: { kind: "page", name: "Team", purpose: "Team settings", route: "/settings/team", app: "both" as const, naming: "derived" } };
  const entries = [listings, sharedContact, sharedEditor, studio, platform, substoSite, estioSite, settings];
  const sharedFile = file("common", "lib/website/config.ts");
  const { byId, byJob } = productMap({ nodes: [...entries, sharedFile],
    edges: [{ fromId: listings.id, toId: sharedFile.id, kind: "uses" }],
    jobs: entries.map(p => job(`work-${p.id}`, "proposed", { nodeIds: [p.id], scope: ["lib/website/config.ts"] })) });
  assert.deepEqual(entries.map(p => byId.get(`page:${p.id}`)?.app), ["estio", "both", "both", "both", "estio", "substo", "estio", "both"]);
  assert.equal(byId.get("page:file-listings")?.name, "CRM › Listing details");
  assert.deepEqual(byId.get("page:file-listings")?.workPageIds, ["file-listings"]);
  assert.equal(byJob.get("work-file-listings"), "page:file-listings");
});

test("explicit edition scope survives mixed work and confirmed drafts inherit the route scope", () => {
  const propertyPage = scannedPage("properties", "app/(main)/admin/properties/page.tsx", "CRM", "/admin/properties");
  const studio = scannedPage("library", "app/(main)/studio/library/page.tsx", "Studio", "/studio/library");
  const curated = feature("curated", { app: "substo", product: "studio", naming: "owner" });
  const curatedShared = feature("curated shared", { app: "both", product: "crm", naming: "owner" });
  const confirmed = feature("confirmed", { app: "both", product: "crm", naming: "owner", observed: "Drafted by review r1; confirmed by owner", coverage: "confirmed", route: propertyPage.spec.route });
  const crmConcept = feature("crm concept", { product: "crm" });
  const { byId } = productMap({ nodes: [propertyPage, studio, curated, curatedShared, confirmed, crmConcept],
    edges: [contains(propertyPage.id, curated.id), contains(studio.id, curated.id), contains(propertyPage.id, curatedShared.id), contains(propertyPage.id, confirmed.id)],
    jobs: [job("curated work", "approved", { nodeIds: [curated.id, propertyPage.id, studio.id] }), job("restricted work", "approved", { nodeIds: [crmConcept.id, propertyPage.id] })] });
  assert.equal(byId.get(curated.id)?.app, "substo");
  assert.deepEqual(byId.get(curated.id)?.jobIds, ["curated work"]);
  assert.equal(byId.get(curatedShared.id)?.app, "both");
  assert.equal(byId.get(confirmed.id)?.app, "estio");
  assert.equal(byId.get(crmConcept.id)?.app, "estio");
});

test("feature and job scope combine across areas without using guessed links as edition evidence", () => {
  const estioPages = ["", "/search", "/add"].map((suffix, index) => scannedPage(`estio${index}`, `app/(public-site)/[domain]/properties${suffix}/page.tsx`, "Public website", `/[domain]/properties${suffix}`));
  const substoSite = "app/(substo-site)/sites/[siteSlug]/";
  const platforms = "app/(main)/admin/platform/build/page.tsx";
  const sharedCode = file("shared", "lib/website/config.ts");
  const unknownCode = file("file-generic", "lib/tooling/entry.ts", "resource", { app: "both", naming: "derived" });
  const studioProcess = file("file-studio-schedule", "app/api/cron/studio-schedules/route.ts");
  const mixed = feature("Mixed publication");
  const result = productMap({ nodes: [...estioPages, sharedCode, unknownCode, studioProcess, mixed],
    edges: [...estioPages.map(p => contains(p.id, mixed.id)), { fromId: estioPages[0].id, toId: unknownCode.id, kind: "uses" }],
    jobs: [
      job("generic site work", "approved", { nodeIds: [mixed.id], scope: [substoSite] }),
      job("two scopes", "approved", { scope: [platforms, substoSite], title: "Mixed route work" }),
      job("website config", "approved", { scope: [sharedCode.spec.sourceRefs[0]] }),
      job("unknown", "approved", { nodeIds: [unknownCode.id], story: story("Ambiguous tool", "Shared wording alone") }),
      job("api", "approved", { scope: ["app/api/notifications/events/route.ts"], title: "Notifications stream" }),
    ] });
  assert.equal(result.byId.get(mixed.id)?.app, "both");
  assert.equal(result.byId.get("job:two scopes")?.app, "both");
  assert.equal(result.byId.get("job:website config")?.app, "both");
  assert.equal(result.byId.get("job:api")?.app, "both");
  assert.equal(result.byId.get("process:studio-schedules")?.app, "both");
  assert.equal(result.byId.get("area:ambiguous-tool")?.app, "unknown");
  assert.deepEqual(result.byId.get("area:ambiguous-tool")?.pageIds, [estioPages[0].id]);
  assert.equal(result.byJob.get("unknown"), "area:ambiguous-tool");
  for (const app of ["estio", "substo"] as const) {
    assert.deepEqual(applyFilters(result.features, { ...defaultFilters, app, q: "mixed route" }).shown.map(f => f.id), ["job:two scopes"]);
    assert.deepEqual(applyFilters(result.features, { ...defaultFilters, app, q: "ambiguous tool" }).shown, []);
  }
  assert.deepEqual(applyFilters(result.features, { ...defaultFilters, q: "ambiguous tool" }).shown.map(f => f.id), ["area:ambiguous-tool"]);
});

test("an exact commit match identifies the recorded release regardless of timestamp order", () => {
  const merge = { state: "merged", at: at(6), sha: "a".repeat(40) };
  for (const published of [at(5), at(6), at(7)]) {
    const release = { revision: merge.sha, at: published };
    assert.equal(deployed(merge, release), true);
    assert.equal(mergeWords(merge, release), "Merged. Commit matches the recorded release");
    assert.equal(mergeWords({ ...merge, state: "failed", reason: "Conflict" }, release), "Merge failed: Conflict");
  }
});

test("an independent hotfix and a republished base after rollback cannot establish membership", () => {
  // Synthetic graph: base -> feature and base -> hotfix. Only the two compared IDs reach the UI.
  const base = "b".repeat(40), feature = "f".repeat(40), hotfix = "c".repeat(40);
  const merge = { state: "merged", at: at(6), sha: feature };
  for (const revision of [hotfix, base]) {
    for (const published of [at(5), at(6), at(7)]) {
      const release = { revision, at: published };
      assert.equal(deployed(merge, release), null);
      assert.equal(mergeWords(merge, release), "Merged. Release inclusion unknown");
    }
  }
});

test("missing and malformed evidence stays unknown, including equal short revisions", () => {
  const merge = { state: "merged", at: at(6), sha: "a".repeat(40) };
  const release = { revision: merge.sha, at: at(7) };
  for (const missing of [null, undefined, { ...release, at: "invalid" }]) {
    assert.equal(deployed(merge, missing), null);
    assert.equal(mergeWords(merge, missing), "Merged. Release inclusion unknown");
  }
  for (const sha of [undefined, "", merge.sha.slice(0, 7)]) {
    assert.equal(deployed({ ...merge, sha }, release), null);
  }
  assert.equal(deployed({ ...merge, sha: "short" }, { ...release, revision: "short" }), null);
  assert.equal(releaseFrom({ revision: "short", at: at(1) }), null);
  assert.deepEqual(releaseFrom({ revision: "c".repeat(40), at: at(1), slot: "blue" }), { revision: "c".repeat(40), at: at(1) });
});
