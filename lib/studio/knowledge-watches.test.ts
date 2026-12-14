import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { PublicPage } from "../web/fetch-public-page";
import type { StudioDb } from "./db";
import {
  DEFAULT_REPOSITORY_GLOBS, normalizeEvidenceText, normalizeWatchUrl, parseWatchFeed, parseWatchSitemap,
  readWatchCadence, readWatchConfiguration, sectionUrl, watchDiffHint, watchFingerprint,
} from "./knowledge-watches-policy";
import { createKnowledgeWatchHandler } from "./knowledge-watches-collector";
import { createKnowledgeRepositoryHandler, repositoryWatchPathMatches } from "./knowledge-watches-repository";
import { collectWatchFeed, collectWatchSection, watchPageContent, watchRobots } from "./knowledge-watches-web";
import type { StudioJob } from "./worker/queue";

const base = "https://vendor.example";
const signal = new AbortController().signal;
const context = { signal, workerId: "fixture" };
const fixture = (name: string) => readFile(new URL(`./fixtures/knowledge-watches/${name}`, import.meta.url), "utf8");

test("normalizes URLs, enforces public targets, preserves authority and validates cadence", () => {
  assert.equal(normalizeWatchUrl(" HTTPS://Vendor.Example.:443/docs?utm_campaign=x&q=1#heading "), `${base}/docs?q=1`);
  for (const url of ["https://user:pass@vendor.example", "https://vendor.example:81", "http://127.1", "http://router.internal", "file:///etc/passwd"]) {
    assert.throws(() => normalizeWatchUrl(url), url);
  }
  for (const cadence of [6, 24, 168]) assert.equal(readWatchCadence(cadence), cadence);
  for (const cadence of [0, "24", 24.5, 48, 169]) assert.throws(() => readWatchCadence(cadence));
  const web = { sourceType: "web_page", target: { url: base }, cadenceHours: 24 } as const;
  assert.equal(readWatchConfiguration(web).authority, "expert");
  assert.equal(readWatchConfiguration({ ...web, authority: "official" }).trustAutoApply, false);
  assert.equal(readWatchConfiguration({ ...web, authority: "official", trustAutoApply: false }).trustAutoApply, false);
  assert.deepEqual(readWatchConfiguration({ ...web, sourceType: "youtube_comments", target: { url: "https://youtu.be/AbC123abc_8?si=x" } }).target,
    { url: "https://www.youtube.com/watch?v=AbC123abc_8", videoId: "AbC123abc_8" });
  assert.throws(() => readWatchConfiguration({ ...web, sourceType: "youtube_comments", authority: "official" }));
  const repo = readWatchConfiguration({ ...web, sourceType: "repository_docs", target: { repoPath: "/Users/owner/work/" } });
  assert.equal(repo.authority, "expert");
  assert.deepEqual(repo.target, { repoPath: "/Users/owner/work", includeGlobs: DEFAULT_REPOSITORY_GLOBS });
});

test("parses sitemap indexes and RSS/Atom, and bounds section links to origin and path segments", async () => {
  const { pages } = parseWatchSitemap(await fixture("sitemap.xml"));
  assert.equal(pages[0], `${base}/docs/new?lang=en&region=eu`);
  assert.deepEqual(pages.map(link => sectionUrl(link, base, base, "/docs")), [`${base}/docs/new`, null, null]);
  assert.equal(sectionUrl("/docs%2Fprivate", base, base, "/docs"), null);
  assert.deepEqual(parseWatchSitemap(await fixture("sitemap-index.xml")).sitemaps, [`${base}/sitemap-a.xml`]);
  assert.deepEqual(parseWatchFeed(await fixture("feed.xml"), base), [`${base}/docs/new`, `${base}/docs/older?release=1&language=en`]);
  assert.deepEqual(parseWatchFeed(await fixture("atom.xml"), base), [`${base}/docs/new`, `${base}/docs/old`]);
  assert.throws(() => parseWatchSitemap("<!DOCTYPE urlset [<!ENTITY x SYSTEM 'file:///etc/passwd'>]><urlset/>"));
  assert.throws(() => parseWatchFeed("<rss><channel>", base));
});

test("normalizes main evidence and returns bounded diff hints", () => {
  assert.equal(normalizeEvidenceText("  Plan  A\r\n\n  Two   words  "), "Plan A\nTwo words");
  assert.deepEqual(watchDiffHint("Price: £10 per month", "Price: £20 per month"), { offset: 8, removed: "1", added: "2" });
  assert.equal(watchDiffHint("same", "same"), null);
  assert.equal(watchDiffHint("old", "a".repeat(900))?.added.length, 500);
  const a = page(base, "<nav>Menus</nav><main><h1>Release</h1><p>New feature</p></main><footer>Today</footer>");
  const b = page(base, a.raw!.replace("Today", "Tomorrow"));
  assert.equal(watchPageContent(a).text, "Release\nNew feature");
  assert.equal(watchFingerprint(watchPageContent(a).text), watchFingerprint(watchPageContent(b).text));
});

function page(url: string, raw: string): PublicPage {
  return { url, finalUrl: url, status: 200, contentType: "text/html", title: "Release notes", description: null,
    ogTitle: null, ogDescription: null, ogImage: null, text: "", truncated: false, raw };
}

test("honors robot groups, path precedence, crawl delay and same-section pagination", async () => {
  const policy = watchRobots("User-agent: *\nDisallow: /docs\nUser-agent: StudioCrawler\nDisallow: /docs/private*\nAllow: /docs/private-intro$\nCrawl-delay: 2");
  assert.equal(policy.delayMs, 2000);
  assert.equal(policy.allowed(new URL("/docs/private", base)), false);
  assert.equal(policy.allowed(new URL("/docs/private-intro", base)), true);
  assert.equal(policy.allowed(new URL("/docs/private-intro?draft=1", base)), false);
  const collected: string[] = [];
  const checked: string[] = [];
  const web = {
    robots: async () => policy,
    read: async (url: string, options?: { scope?: (url: URL) => boolean }) => {
      checked.push(url);
      if (url.endsWith(".xml")) throw new Error("No sitemap");
      assert.ok(options?.scope?.(new URL(url)));
      return page(url, "<main><p>Docs</p>" + (url.endsWith("/docs")
        ? '<a href="/docs/start">Start</a><a href="/docs/private">Private</a><a href="/docs-old">Old</a>' : "") + "</main>");
    },
  };
  await collectWatchSection(web, `${base}/docs`, "/docs", {}, undefined, [], async item => { collected.push(item.key); });
  assert.deepEqual(collected, [`${base}/docs`, `${base}/docs/start`]);
  assert.ok(!checked.some(url => url.includes("private") || url.includes("-old")));
  const many = Array.from({ length: 60 }, (_, i) => `${base}/docs/${i.toString().padStart(2, "0")}`);
  const result = await collectWatchSection(web, `${base}/docs`, "/docs", {}, undefined, many, async () => {});
  assert.equal(result.cursor, `${base}/docs`);
  assert.ok(result.frontier.includes(many[59]));
  assert.ok(result.frontier.includes(`${base}/docs/start`));
});

test("an unchanged page bypasses both Library save and intake", async () => {
  const url = `${base}/docs`;
  const fingerprint = watchFingerprint("First edition");
  const calls: string[] = [];
  const intake: string[] = [];
  let previous: string | null = null;
  let current = "First edition";
  const recordId = randomUUID();
  const watchId = randomUUID();
  const subjectId = randomUUID();
  const db: StudioDb = {
    one: async <T>() => previous ? { text: previous, fingerprint: watchFingerprint(previous) } as T : null,
    rows: async () => [],
    call: async <T>(name: string, args?: Record<string, unknown>) => {
      calls.push(name);
      switch (name) {
        case "studio_begin_knowledge_watch": return {
          id: watchId, subject_id: subjectId, source_type: "web_page", authority: "official",
          target: { url, _watch: { app: "substo", actor: "watch-owner", items: { [url]: fingerprint } } },
        } as T;
        case "studio_pending_knowledge_watch_intake": return [] as T;
        case "studio_save_knowledge_watch_evidence":
          assert.equal(args?.p_fingerprint, watchFingerprint(current));
          assert.deepEqual((args?.p_patch as { importEvidence: { diff: unknown } }).importEvidence.diff,
            watchDiffHint("First edition", "Second edition"));
          return { id: recordId, version: 2 } as T;
        case "studio_offer_knowledge_watch_intake":
          assert.equal(args?.p_source, recordId);
          assert.equal(args?.p_watch, watchId);
          assert.ok(args?.p_worker_lease);
          intake.push(recordId);
          return randomUUID() as T;
        case "studio_checkpoint_knowledge_watch": return true as T;
        case "studio_record_knowledge_watch_check": return { accepted: true } as T;
        default: throw new Error(name);
      }
    },
  };
  const handler = createKnowledgeWatchHandler(db, {
    web: () => ({ robots: async () => watchRobots(""), read: async url => page(url, `<main><p>${current}</p></main>`) }),
  });
  const job = fixtureJob("studio.knowledge_watch", { watchId, token: randomUUID() });
  await handler(job, context);
  assert.deepEqual(calls, ["studio_begin_knowledge_watch", "studio_pending_knowledge_watch_intake", "studio_record_knowledge_watch_check"]);
  assert.deepEqual(intake, []);
  calls.length = 0;
  previous = current;
  current = "Second edition";
  await handler(job, context);
  assert.deepEqual(calls, ["studio_begin_knowledge_watch", "studio_pending_knowledge_watch_intake", "studio_save_knowledge_watch_evidence",
    "studio_offer_knowledge_watch_intake", "studio_checkpoint_knowledge_watch", "studio_record_knowledge_watch_check"]);
  assert.deepEqual(intake, [recordId]);
});

test("an item that could not start an agent run is not checkpointed and is retried", async () => {
  const url = `${base}/docs`;
  const calls: string[] = [];
  const watchId = randomUUID();
  const db: StudioDb = {
    one: async () => null,
    rows: async () => [],
    call: async <T>(name: string) => {
      calls.push(name);
      switch (name) {
        case "studio_begin_knowledge_watch": return {
          id: watchId, subject_id: randomUUID(), source_type: "web_page", authority: "official",
          target: { url, _watch: { app: "substo", actor: "watch-owner", items: {} } },
        } as T;
        case "studio_pending_knowledge_watch_intake": return [] as T;
        case "studio_save_knowledge_watch_evidence": return { id: randomUUID(), version: 1 } as T;
        case "studio_offer_knowledge_watch_intake": return null as T;
        case "studio_record_knowledge_watch_check": return { accepted: true } as T;
        default: throw new Error(name);
      }
    },
  };
  const handler = createKnowledgeWatchHandler(db, {
    web: () => ({ robots: async () => watchRobots(""), read: async address => page(address, "<main><p>New edition</p></main>") }),
  });
  await assert.rejects(handler(fixtureJob("studio.knowledge_watch", { watchId, token: randomUUID() }), context), /Waiting for your Mac/);
  assert.ok(!calls.includes("studio_checkpoint_knowledge_watch"));
  const last = fixtureJob("studio.knowledge_watch", { watchId, token: randomUUID() });
  last.attempts = last.max_attempts;
  calls.length = 0;
  await assert.rejects(handler(last, context), /not ready to read this update/);
  assert.ok(!calls.includes("studio_checkpoint_knowledge_watch"));
  assert.ok(calls.includes("studio_record_knowledge_watch_check"));
});

function fixtureJob(kind: string, payload: Record<string, unknown>): StudioJob {
  return { id: randomUUID(), location_id: "fixture", kind, payload, lease_token: randomUUID(),
    attempts: 1, max_attempts: 20, lease_expires_at: new Date().toISOString() };
}

test("repository protocol admits only configured committed Markdown files and skips known fingerprints", async () => {
  const root = await mkdtemp(join(tmpdir(), "knowledge-repo-fixture-"));
  try {
    await mkdir(join(root, "documentation", "nested"), { recursive: true });
    await writeFile(join(root, "documentation", "doc.md"), "Source evidence\n");
    await writeFile(join(root, "documentation", "nested", "guide.md"), "Guide evidence\n");
    await writeFile(join(root, "README.md"), "Readme evidence\n");
    await writeFile(join(root, "SECRET.md"), "Secret\n");
    await writeFile(join(root, "documentation", "private.txt"), "Private\n");
    await symlink("../SECRET.md", join(root, "documentation", "symlink.md"));
    const git = (...args: string[]) => execFileSync("/usr/bin/git", args, { cwd: root, stdio: "pipe" });
    git("init");
    git("add", ".");
    git("-c", "user.name=Watch Fixture", "-c", "user.email=watch@example.invalid", "commit", "-m", "Document fixture");
    await writeFile(join(root, "documentation", "doc.md"), "Uncommitted content\n");
    const denied = createKnowledgeRepositoryHandler({ enabled: () => true, repositories: () => [] });
    const job = fixtureJob("studio.knowledge_repository", { repoPath: root, includeGlobs: DEFAULT_REPOSITORY_GLOBS });
    await assert.rejects(denied(job, context), /Allow this checkout/);
    const handler = createKnowledgeRepositoryHandler({ enabled: () => true, repositories: () => [root] });
    const result = await handler(job, context);
    const alias = join(root, "unconfigured-alias");
    await symlink(root, alias);
    await assert.rejects(handler(fixtureJob("studio.knowledge_repository", { ...job.payload, repoPath: alias }), context),
      /Allow this checkout/);
    assert.deepEqual(result.repositoryFiles, [
      { path: "README.md", text: "Readme evidence" },
      { path: "documentation/doc.md", text: "Source evidence" },
      { path: "documentation/nested/guide.md", text: "Guide evidence" },
    ]);
    assert.match(String(result.history), /Document fixture/);
    assert.equal(repositoryWatchPathMatches("documentation/../SECRET.md", DEFAULT_REPOSITORY_GLOBS), false);
    const files = result.repositoryFiles as Array<{ path: string; text: string }>;
    job.payload.items = Object.fromEntries(files.map(({ path, text }) => [path, createHash("sha256").update(text).digest("hex")]));
    assert.deepEqual(await handler(job, context), { repositoryFiles: [], cursor: null, history: "" });
  } finally { await rm(root, { force: true, recursive: true }); }
});

test("section work finds new HTML and sitemap URLs with 200 known pages", async () => {
  const start = `${base}/docs`;
  const known = Object.fromEntries(Array.from({ length: 200 }, (_, i) =>
    [`${start}/${String(i).padStart(3, "0")}`, "known"]));
  const htmlNew = `${start}/from-html`;
  const mapNew = `${start}/from-map`;
  const collected = new Set<string>();
  let pageReads = 0;
  let mapReads = 0;
  const web = {
    robots: async () => watchRobots(""),
    read: async (url: string) => {
      if (url.endsWith("/sitemap.xml")) {
        mapReads++;
        return page(url, `<urlset><url><loc>${mapNew}</loc></url></urlset>`);
      }
      pageReads++;
      return page(url, `<main><p>Saved text</p><a href="${htmlNew}">New article</a></main>`);
    },
  };
  let position: { cursor?: string; frontier: string[] } = { frontier: [] };
  for (let run = 0; run < 16; run++) {
    pageReads = 0;
    position = await collectWatchSection(web, start, "/docs", known, position.cursor, position.frontier,
      async item => { collected.add(item.key); });
    assert.ok(pageReads <= 25);
  }
  assert.equal(mapReads, 16);
  assert.ok(collected.has(htmlNew));
  assert.ok(collected.has(mapNew));
  assert.ok(Object.keys(known).every(key => collected.has(key)));
});

test("rechecks the body at a known URL and retains a failed entry that leaves a partial feed", async () => {
  const feed = `${base}/feed.xml`;
  const changed = `${base}/revised`;
  const unread = `${base}/unread`;
  const original = "Old edition";
  const versions: string[] = [];
  const known = { [changed]: watchFingerprint(original) } as Record<string, string>;
  let xml = `<rss><channel><item><link>${changed}</link><pubDate>New date</pubDate></item>
    <item><link>${unread}</link></item></channel></rss>`;
  let unavailable = true;
  const web = {
    robots: async () => watchRobots(""),
    read: async (url: string) => {
      if (url === feed) return page(url, xml);
      if (url === unread && unavailable) throw new Error("Temporary unavailable");
      return page(url, `<main><p>${url === changed ? "Revised edition" : "First read"}</p></main>`);
    },
  };
  const save = async (item: { key: string; text: string }) => {
    const version = watchFingerprint(item.text);
    if (known[item.key] !== version) versions.push(item.text);
    known[item.key] = version;
  };
  const first = await collectWatchFeed(web, feed, known, undefined, [], save);
  assert.equal(first.failed, true);
  assert.deepEqual(first.frontier, [unread]);
  assert.deepEqual(versions, ["Revised edition"]);
  unavailable = false;
  xml = `<feed><entry><link rel="alternate" href="${changed}"/><updated>Changed metadata only</updated></entry></feed>`;
  const second = await collectWatchFeed(web, feed, known, first.cursor, first.frontier, save);
  assert.equal(second.failed, false);
  assert.deepEqual(second.frontier, []);
  assert.deepEqual(versions, ["Revised edition", "First read"]);
});

test("the existing YouTube comments adapter offers scoped saved comment evidence", async () => {
  const watchId = randomUUID();
  const videoId = "fixture000A";
  const recordId = randomUUID();
  const deviceId = randomUUID();
  const excerptId = randomUUID();
  const url = `https://www.youtube.com/watch?v=${videoId}`;
  const job = fixtureJob("studio.knowledge_watch", { watchId, token: randomUUID() });
  const commands: string[] = [];
  const db: StudioDb = {
    one: async <T>(query: import("@prisma/client").Prisma.Sql) => query.values.includes(url) ? { id: recordId, version: 1 } as T : null,
    rows: async <T>(query: import("@prisma/client").Prisma.Sql) => {
      assert.deepEqual(query.values, [job.location_id, deviceId]);
      return [{ data: { id: "fixture-comment", author: "Fixture reader", text: "The updated filter fits." } }] as T[];
    },
    call: async <T>(name: string, args?: Record<string, unknown>) => {
      commands.push(name);
      switch (name) {
        case "studio_begin_knowledge_watch":
          return { id: watchId, subject_id: randomUUID(), source_type: "youtube_comments", authority: "community",
            target: { videoId, url, _watch: { app: "substo", actor: "watch-owner" } } } as T;
        case "studio_pending_knowledge_watch_intake": return [] as T;
        case "studio_knowledge_watch_companion_job":
          assert.equal(args?.p_record, recordId);
          assert.equal(args?.p_url, url);
          return { id: deviceId, status: "succeeded", result: { outcome: "reached_end" } } as T;
        case "studio_save_knowledge_watch_evidence":
          assert.equal(args?.p_key, videoId);
          assert.equal(args?.p_fingerprint, watchFingerprint("Fixture reader: The updated filter fits."));
          return { id: excerptId, version: 1 } as T;
        case "studio_offer_knowledge_watch_intake":
          assert.equal(args?.p_source, excerptId);
          return randomUUID() as T;
        case "studio_checkpoint_knowledge_watch": return true as T;
        case "studio_record_knowledge_watch_check": return { accepted: true } as T;
        default: throw new Error(name);
      }
    },
  };
  await createKnowledgeWatchHandler(db)(job, context);
  assert.ok(commands.includes("studio_offer_knowledge_watch_intake"));
});
