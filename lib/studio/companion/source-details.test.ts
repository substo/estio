import { recommendedAutomationPacing } from "../automation-policy";
import { createAutomationGuard } from "./automation-guard";
import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";
import { z } from "zod";
import type { SourceDetailsBatch, SourceDetailsRow } from "../source-details-policy";
import { readDeviceCommand } from "../devices-policy";
import type { StudioJob } from "../worker/queue";
import { StudioJobError } from "../worker/handlers";
import { createSourceDetailsHandler } from "./source-details";
import { createYoutubePacing } from "./video-transcribe";
import type { VideoTools } from "./video-tools";
import { collectYoutubeComments } from "./youtube-comments";
import { findChrome } from "./youtube-search";
import { deviceCall } from "./http-queue";

const job: StudioJob = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  lease_token: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  location_id: "fixture", kind: "studio.source_details", attempts: 1, max_attempts: 1,
  payload: { url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" },
};
const context = () => ({ workerId: "mac", signal: new AbortController().signal });
const tools = async () => ({ paths: { ytDlp: "/usr/bin/yt-dlp" } } as VideoTools);
const row = { id: "parent", parentId: null, text: "A visible comment", author: "Reader", likes: 3,
  replies: 1, at: null, published: "2 months ago", pinned: false, byUploader: false };

test("fetches metadata without downloading or asking yt-dlp for comments, then saves browser batches before completion", async () => {
  const batches: SourceDetailsBatch[] = [];
  const handler = createSourceDetailsHandler({
    tools, chrome: async () => "/chrome", enabled: () => true, pacing: createYoutubePacing(),
    run: async request => {
      assert.ok(request.args.includes("--skip-download"));
      assert.ok(!request.args.includes("--write-comments"));
      assert.ok(request.args.includes("--print") && !request.args.includes("--dump-single-json"));
      return { stdout: JSON.stringify({ title: "Test", description: "Description", comment_count: 2, upload_date: "20261127" }), stderr: "" };
    },
    save: async (_lease, batch) => { batches.push(batch); return true; },
    collect: async (_chrome, _video, _signal, publish) => {
      assert.equal(batches[0].meta?.description, "Description");
      await publish([row]);
      await publish([{ ...row, id: "reply", parentId: "parent" }]);
      return { status: "interrupted", reason: "Some replies could not be loaded.", unresolved_reply_threads: 1 };
    },
  });
  assert.deepEqual(await handler(job, context()), { sourceDetailsDone: true });
  assert.equal(batches[0].meta?.uploadDate, "2026-11-27");
  assert.equal(batches[1].rows?.[0].id, "parent");
  assert.equal(batches[2].rows?.[0].parentId, "parent");
  assert.deepEqual(batches[3], { outcome: "interrupted", reason: "Some replies could not be loaded.", unresolved: 1 });
});

const extractorOutput = (count: number, data: object) =>
  `[youtube] Downloading ~${count} comments\n[youtube] Sorting comments by newest first\n${JSON.stringify(data)}\n`;

const commentsJob = { ...job, payload: { ...job.payload, mode: "comments", automationBucket: "comments" } };

test("refreshes comments using bounded yt-dlp and skips Chrome after a complete read", async () => {
  const saved = new Map<string, SourceDetailsRow>();
  const outcomes: SourceDetailsBatch[] = [];
  const added: number[] = [];
  let fetch = 0;
  let now = 60_000;
  let inserted = 0;
  const pacing = createAutomationGuard({ platform: "YouTube", now: () => now,
    policy: () => ({ ...recommendedAutomationPacing, commentsPerHour: 2 }) });
  const handler = createSourceDetailsHandler({
    tools, chrome: async () => "/chrome", enabled: () => true, pacing,
    run: async request => {
      assert.ok(request.args.includes("--skip-download") && request.args.includes("--write-comments"));
      assert.ok(request.args.includes("youtube:comment_sort=new;max_comments=250,250,250,50"));
      assert.equal(request.args.at(-1), job.payload.url);
      const comments = [
        { id: "parent", text: fetch ? "Changed text" : row.text },
        { id: "reply", parent: "parent", text: "First reply" },
        ...(fetch ? [{ id: "new-parent", text: "New comment" }, { id: "new-reply", parent: "parent", text: "New reply" }] : []),
      ];
      fetch++;
      return { stdout: extractorOutput(comments.length, { comment_count: comments.length, comments }), stderr: "" };
    },
    save: async (_lease, batch) => {
      assert.ok(!batch.meta && (batch.rows?.length ?? 0) <= 8);
      for (const comment of batch.rows ?? []) {
        if (saved.has(comment.id)) continue;
        saved.set(comment.id, comment);
        inserted++;
      }
      if (batch.outcome) {
        outcomes.push(batch);
        added.push(inserted);
        inserted = 0;
      }
      return true;
    },
    collect: async () => assert.fail("A complete extraction must skip Chrome"),
  });
  for (let attempt = 0; attempt < 3; attempt++) {
    assert.deepEqual(await handler(commentsJob, context()), { sourceDetailsDone: true });
    now += 3_600_000;
  }
  assert.deepEqual(added, [2, 2, 0]);
  assert.deepEqual(outcomes.map(batch => batch.reportedCommentCount), [2, 4, 4]);
  assert.ok(outcomes.every(batch => batch.outcome === "reached_end"));
  assert.equal(saved.get("parent")?.text, row.text);
  assert.equal(saved.get("new-reply")?.parentId, "parent");
});

test("Chrome supplements an incomplete extraction, but cannot declare an unverified end", async () => {
  const batches: SourceDetailsBatch[] = [];
  const handler = createSourceDetailsHandler({
    tools, chrome: async () => "/chrome", enabled: () => true, pacing: createYoutubePacing(),
    run: async () => ({ stdout: extractorOutput(4, { comment_count: 1, comments: [{ id: row.id, text: row.text }] }), stderr: "" }),
    save: async (_lease, batch) => { batches.push(batch); return true; },
    collect: async (_chrome, _video, _signal, publish) => {
      assert.equal(batches[0].rows?.[0].id, row.id);
      await publish([{ ...row, text: "Duplicate" }, { ...row, id: "reply", parentId: row.id }]);
      return { status: "reached_end", unresolved_reply_threads: 0 };
    },
  });
  assert.deepEqual(await handler(commentsJob, context()), { sourceDetailsDone: true });
  const rows = batches.flatMap(batch => batch.rows ?? []);
  assert.deepEqual(rows.map(item => item.id), ["parent", "reply"]);
  assert.equal(rows[0].text, row.text);
  assert.equal(batches.at(-1)?.outcome, "limited");
  assert.equal(batches.at(-1)?.reportedCommentCount, 4);
});

test("counts an extractor and Chrome fallback as one hourly request per click", async () => {
  let extractions = 0;
  let browserReads = 0;
  let now = 60_000;
  const pacing = createAutomationGuard({ platform: "YouTube", now: () => now,
    policy: () => ({ ...recommendedAutomationPacing, commentsPerHour: 2 }) });
  const handler = createSourceDetailsHandler({
    tools, chrome: async () => "/chrome", enabled: () => true, pacing,
    run: async () => {
      extractions++;
      return { stdout: extractorOutput(2, { comment_count: 1, comments: [{ id: row.id, text: row.text }] }), stderr: "" };
    },
    save: async () => true,
    collect: async (_chrome, _video, _signal, publish) => {
      browserReads++;
      await publish([{ ...row, id: "reply", parentId: row.id }]);
      return { status: "reached_end", unresolved_reply_threads: 0, reportedCommentCount: 2 };
    },
  });
  for (let attempt = 0; attempt < 2; attempt++) {
    await handler(commentsJob, context());
    now += 60_000;
  }
  await assert.rejects(handler(commentsJob, context()), { code: "automation_hourly_limit" });
  assert.equal(extractions, 2);
  assert.equal(browserReads, 2);
});

test("an empty extraction needs an explicit zero and a successful comment read", async () => {
  for (const [stdout, stderr] of [
    ['{"comment_count":0,"comments":[]}', ""],
    ['{"comment_count":0}', ""],
    ['{"comment_count":0,"comments":[]}', "WARNING: Comments are disabled"],
  ]) {
    const batches: SourceDetailsBatch[] = [];
    let opened = false;
    const handler = createSourceDetailsHandler({
      tools, chrome: async () => "/chrome", enabled: () => true, pacing: createYoutubePacing(),
      run: async () => ({ stdout: extractorOutput(0, JSON.parse(stdout)), stderr }),
      save: async (_lease, batch) => { batches.push(batch); return true; },
      collect: async () => { opened = true; return { status: "limited", unresolved_reply_threads: 0 }; },
    });
    if (stdout.includes("[]") && !stderr) {
      await handler(commentsJob, context());
      assert.equal(opened, false);
      assert.equal(batches.at(-1)?.outcome, "reached_end");
    } else {
      await assert.rejects(handler(commentsJob, context()), /YouTube returned no comments|Comments are turned off/);
      assert.equal(opened, true);
      assert.equal(batches.at(-1)?.outcome, "unavailable");
    }
  }
});

test("fails visibly when Chrome is unavailable and yt-dlp finds no rows despite a positive count", async () => {
  const batches: SourceDetailsBatch[] = [];
  const handler = createSourceDetailsHandler({
    tools, chrome: async () => "/chrome", enabled: () => true, pacing: createYoutubePacing(),
    run: async () => ({ stdout: extractorOutput(57, { comment_count: 0, comments: [] }), stderr: "" }),
    save: async (_lease, batch) => { batches.push(batch); return true; },
    collect: async () => {
      throw new StudioJobError("source_details_browser", "The page failed to load.", false);
    },
  });
  await assert.rejects(handler({ ...job, payload: { ...job.payload, mode: "comments" } }, context()), /YouTube returned no comments/);
  assert.equal(batches.length, 1);
  assert.equal(batches[0].outcome, "unavailable");
  assert.equal(batches[0].reportedCommentCount, 57);
});

test("retries the same batch after a proxy reset and keeps HTTP details out of the user-facing result", async () => {
  const bodies: unknown[] = [];
  const logs: Record<string, unknown>[] = [];
  const handler = createSourceDetailsHandler({
    tools, chrome: async () => "/chrome", enabled: () => true, pacing: createYoutubePacing(),
    log: event => { logs.push(event); },
    run: async () => ({ stdout: "{}", stderr: "" }),
    save: (lease, batch) => deviceCall("https://substo.com", null, "source_details_batch", { ...lease, ...batch }, z.boolean(), {
      fetcher: async (_url, init) => {
        bodies.push(JSON.parse(String(init?.body)));
        return bodies.length === 1 ? new Response("Private upstream error", { status: 502 }) : Response.json({ ok: true, data: true });
      },
    }),
    collect: async (_chrome, _video, _signal, publish) => {
      await publish([row]);
      return { status: "reached_end", unresolved_reply_threads: 0 };
    },
  });
  assert.deepEqual(await handler({ ...job, payload: { ...job.payload, mode: "comments" } }, context()), { sourceDetailsDone: true });
  assert.equal(bodies.length, 3);
  assert.deepEqual(bodies[0], bodies[1]);
  const writeError = logs.find(event => event.event === "source_details_batch_error");
  assert.equal(writeError?.status, 502);
  assert.equal(writeError?.retry, true);
  assert.ok(!JSON.stringify(logs).includes("Private upstream error"));
  assert.ok(logs.some(event => event.event === "source_details_collected" && event.rowsSent === 1));
});

test("reports a rejected batch without retrying a permanent HTTP error", async () => {
  let requests = 0;
  const handler = createSourceDetailsHandler({
    tools, chrome: async () => "/chrome", enabled: () => true, pacing: createYoutubePacing(),
    run: async () => ({ stdout: "{}", stderr: "" }),
    save: (lease, batch) => deviceCall("https://substo.com", null, "source_details_batch", { ...lease, ...batch }, z.boolean(), {
      fetcher: async () => { requests++; return new Response("Private upstream error", { status: 400 }); },
    }),
    collect: async (_chrome, _video, _signal, publish) => {
      await publish([row]);
      return { status: "reached_end", unresolved_reply_threads: 0 };
    },
  });
  await assert.rejects(handler({ ...job, payload: { ...job.payload, mode: "comments" } }, context()), /Earlier saved/);
  assert.equal(requests, 1);
});

test("a 429 warning saves available metadata and blocks another fetch before it touches YouTube", async () => {
  const batches: SourceDetailsBatch[] = [];
  const pacing = createYoutubePacing();
  let requests = 0;
  const handler = createSourceDetailsHandler({
    tools, chrome: async () => "/chrome", enabled: () => true, pacing,
    run: async () => { requests++; return { stdout: '{"title":"Test"}', stderr: "WARNING: HTTP Error 429" }; },
    save: async (_lease, batch) => { batches.push(batch); return true; },
    collect: async () => assert.fail("Chrome must stay closed during a cooldown"),
  });
  await assert.rejects(handler(job, context()), { code: "automation_rate_limit" });
  assert.equal(batches[0].meta?.title, "Test");
  assert.equal(pacing.hold("comments")?.reason, "rate_limit");
  await assert.rejects(handler(commentsJob, context()), { code: "automation_rate_limit" });
  assert.equal(requests, 1);
});

test("extractor verification stops Chrome fallback and puts both job buckets on hold", async () => {
  const pacing = createYoutubePacing();
  let requests = 0;
  const handler = createSourceDetailsHandler({
    tools, chrome: async () => "/chrome", enabled: () => true, pacing,
    run: async () => { requests++; return { stdout: "", stderr: "Sign in to confirm you’re not a bot" }; },
    save: async () => assert.fail("There is nothing to save"),
    collect: async () => assert.fail("Verification must stop Chrome fallback"),
  });
  await assert.rejects(handler(commentsJob, context()), { code: "automation_verification" });
  await assert.rejects(handler(job, context()), { code: "automation_verification" });
  assert.equal(requests, 1);
});

test("rejects oversized batches and malformed reply references", () => {
  const lease = { workerId: "mac", jobId: job.id, leaseToken: job.lease_token };
  assert.deepEqual(readDeviceCommand("source_details_batch", { ...lease, rows: [row] }).rows, [row]);
  assert.throws(() => readDeviceCommand("source_details_batch", { ...lease, rows: Array(9).fill(row) }));
  assert.throws(() => readDeviceCommand("source_details_batch", { ...lease, rows: [{ ...row, parentId: "parent" }] }));
  assert.throws(() => readDeviceCommand("source_details_batch", { ...lease, outcome: "unexpected", unresolved: 0 }));
  assert.equal(readDeviceCommand("source_details_batch", { ...lease, outcome: "reached_end", unresolved: 0, reportedCommentCount: 61 }).reportedCommentCount, 61);
  assert.throws(() => readDeviceCommand("source_details_batch", { ...lease, outcome: "reached_end", unresolved: 0, reportedCommentCount: -1 }));
});

test("publishes a visible thread before opening replies and publishes the reply before loading the next page", async t => {
  const executablePath = await findChrome();
  if (!executablePath) return t.skip("Chrome is not installed");
  const browser = await chromium.launch({ executablePath });
  try {
    const page = await browser.newPage();
    const comment = (id: string, text: string) => `<ytd-comment-view-model style="display:block">
      <div id="author-text">Reader</div><div id="content-text">${text}</div><div id="vote-count-middle">12</div>
      <a href="https://www.youtube.com/watch?v=dQw4w9WgXcQ&amp;lc=${id}">Comment link</a></ytd-comment-view-model>`;
    await page.setContent(`<ytd-comments><div id="sections"><div id="contents">
      <ytd-comment-thread-renderer>${comment("parent111", "First comment")}
        <ytd-comment-replies-renderer><div id="more-replies"><button id="open">1 reply</button></div></ytd-comment-replies-renderer>
      </ytd-comment-thread-renderer>
      <div data-layout="page"><ytd-continuation-item-renderer><button id="next">More comments</button></ytd-continuation-item-renderer></div>
      </div></div></ytd-comments>`);
    await page.evaluate(({ reply, next }) => {
      document.getElementById("open")!.onclick = () => {
        document.body.dataset.opened = "true";
        document.querySelector("ytd-comment-replies-renderer")!.insertAdjacentHTML("beforeend", reply);
      };
      document.getElementById("next")!.onclick = event => {
        document.body.dataset.next = "true";
        (event.target as HTMLElement).parentElement!.outerHTML = `<ytd-comment-thread-renderer>${next}</ytd-comment-thread-renderer>`;
      };
    }, { reply: comment("reply1111", "A reply"), next: comment("parent222", "Second comment") });
    const batches: Array<{ rows: SourceDetailsRow[]; opened?: string; next?: string }> = [];
    const result = await collectYoutubeComments(page, "dQw4w9WgXcQ", 250, undefined, false, {
      signal: new AbortController().signal,
      rows: async rows => { batches.push({ rows, ...await page.evaluate(() => ({ ...document.body.dataset })) }); },
    });
    assert.equal(result.status, "reached_end");
    assert.equal(batches.length, 3);
    assert.equal(batches[0].opened, undefined);
    assert.equal(batches[0].rows[0].author, "Reader");
    assert.equal(batches[0].rows[0].likes, 12);
    assert.equal(batches[0].rows[0].replies, 1);
    assert.equal(batches[1].next, undefined);
    assert.equal(batches[1].rows[0].parentId, "parent111");
    assert.equal(batches[2].rows[0].id, "parent222");
  } finally { await browser.close(); }
});

test("selects YouTube's Newest option and reports when the view returns fewer rows than advertised", async t => {
  const executablePath = await findChrome();
  if (!executablePath) return t.skip("Chrome is not installed");
  const browser = await chromium.launch({ executablePath });
  try {
    const page = await browser.newPage();
    await page.setContent(`<ytd-comments>
      <ytd-comments-header-renderer><span id="count">2 Comments</span>
      <div id="sort-menu"><button aria-label="Sort by">Sort by</button></div></ytd-comments-header-renderer>
      <button id="newest" hidden>Newest</button>
      <ytd-comment-thread-renderer><ytd-comment-view-model data-comment-id="topfirst"><div id="content-text">Top</div></ytd-comment-view-model></ytd-comment-thread-renderer>
    </ytd-comments>`);
    await page.evaluate(() => {
      const option = document.querySelector<HTMLButtonElement>("#newest")!;
      document.querySelector<HTMLButtonElement>("#sort-menu button")!.onclick = () => { option.hidden = false; };
      option.onclick = () => {
        option.hidden = true;
        const old = document.querySelector("ytd-comment-thread-renderer")!;
        old.outerHTML = '<ytd-comment-thread-renderer><ytd-comment-view-model data-comment-id="newest1x"><div id="content-text">Recent</div></ytd-comment-view-model></ytd-comment-thread-renderer>';
      };
    });
    const result = await collectYoutubeComments(page, "dQw4w9WgXcQ", 250, undefined, true, {
      rows: async () => {}, signal: new AbortController().signal,
    });
    assert.equal(result.order, "newest_first");
    assert.deepEqual(result.comments.map(row => row.comment_id), ["newest1x"]);
    assert.equal(result.status, "limited");
    assert.match(result.reason ?? "", /reports 2 .* returned 1/);
  } finally { await browser.close(); }
});
