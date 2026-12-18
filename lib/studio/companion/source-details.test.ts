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
    tools, chrome: async () => "/chrome", enabled: () => true, pacing: createYoutubePacing({ jitterMs: () => 0 }),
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

test("a comments-only job saves comments without running yt-dlp or writing metadata", async () => {
  const batches: SourceDetailsBatch[] = [];
  const handler = createSourceDetailsHandler({
    tools, chrome: async () => "/chrome", enabled: () => true, pacing: createYoutubePacing({ jitterMs: () => 0 }),
    run: async () => assert.fail("A comments-only job must skip metadata extraction"),
    save: async (_lease, batch) => { batches.push(batch); return true; },
    collect: async (_chrome, _video, _signal, publish) => {
      await publish([row, { ...row, id: "parent.reply", parentId: "parent" }]);
      return { status: "reached_end", unresolved_reply_threads: 0 };
    },
  });
  assert.deepEqual(await handler({ ...job, payload: { ...job.payload, mode: "comments" } }, context()), { sourceDetailsDone: true });
  assert.equal(batches.length, 2);
  assert.deepEqual(batches.flatMap(batch => batch.rows ?? []).map(item => item.id), ["parent", "parent.reply"]);
  assert.ok(batches.every(batch => !batch.meta));
});

test("uses a bounded yt-dlp fallback after a partial Chrome collection and keeps the original row", async () => {
  const batches: SourceDetailsBatch[] = [];
  const original = { ...row, id: "original" };
  const extractorRows = Array.from({ length: 60 }, (_, index) => ({
    id: `comment-${index}`, parent: index === 0 ? original.id : "root", text: "A new row",
  }));
  const handler = createSourceDetailsHandler({
    tools, chrome: async () => "/chrome", enabled: () => true, pacing: createYoutubePacing({ jitterMs: () => 0 }),
    run: async request => {
      assert.ok(request.args.includes("--skip-download") && request.args.includes("--write-comments"));
      assert.ok(request.args.includes("youtube:comment_sort=new;max_comments=250,250,250,50"));
      assert.equal(request.args.at(-1), job.payload.url);
      return { stdout: JSON.stringify({ comment_count: 61, comments: [
        { id: original.id, parent: "root", text: "Different text" }, ...extractorRows,
      ] }), stderr: "" };
    },
    save: async (_lease, batch) => { batches.push(batch); return true; },
    collect: async (_chrome, _video, _signal, publish) => {
      await publish([original]);
      return { status: "limited", unresolved_reply_threads: 0 };
    },
  });
  assert.deepEqual(await handler({ ...job, payload: { ...job.payload, mode: "comments" } }, context()), { sourceDetailsDone: true });
  const rows = batches.flatMap(batch => batch.rows ?? []);
  assert.equal(rows.length, 61);
  assert.deepEqual(rows[0], original);
  assert.equal(rows[1].parentId, original.id);
  assert.ok(batches.every(batch => (batch.rows?.length ?? 0) <= 8 && !batch.meta));
  assert.deepEqual(batches.at(-1), { outcome: "reached_end", unresolved: 0, reportedCommentCount: 61 });
});

test("fails visibly when Chrome is unavailable and yt-dlp finds no rows despite a positive count", async () => {
  const batches: SourceDetailsBatch[] = [];
  const handler = createSourceDetailsHandler({
    tools, chrome: async () => "/chrome", enabled: () => true, pacing: createYoutubePacing({ jitterMs: () => 0 }),
    run: async () => ({ stdout: '{"comment_count":57,"comments":[]}', stderr: "" }),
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
    tools, chrome: async () => "/chrome", enabled: () => true, pacing: createYoutubePacing({ jitterMs: () => 0 }),
    log: event => { logs.push(event); },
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
  assert.equal(logs[0].status, 502);
  assert.equal(logs[0].retry, true);
  assert.ok(!JSON.stringify(logs).includes("Private upstream error"));
  assert.ok(logs.some(event => event.event === "source_details_collected" && event.rowsSent === 1));
});

test("reports a rejected batch without retrying a permanent HTTP error", async () => {
  let requests = 0;
  const handler = createSourceDetailsHandler({
    tools, chrome: async () => "/chrome", enabled: () => true, pacing: createYoutubePacing({ jitterMs: () => 0 }),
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
  const pacing = createYoutubePacing({ jitterMs: () => 0 });
  let requests = 0;
  const handler = createSourceDetailsHandler({
    tools, chrome: async () => "/chrome", enabled: () => true, pacing,
    run: async () => { requests++; return { stdout: '{"title":"Test"}', stderr: "WARNING: HTTP Error 429" }; },
    save: async (_lease, batch) => { batches.push(batch); return true; },
    collect: async () => assert.fail("Chrome must stay closed during a cooldown"),
  });
  await assert.rejects(handler(job, context()), /30 minutes/);
  assert.equal(batches[0].meta?.title, "Test");
  assert.ok(pacing.coolingDown() > 1700);
  await assert.rejects(handler(job, context()), /cooldown/);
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
