import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import vm from "node:vm";
import { setTimeout as pause } from "node:timers/promises";
import { createDrainWatcher, watchStreamDrain } from "./stream-drain";
import { selectViewingSessionRealtimeReplayEvents } from "./viewing-session-events";

test("one poll serves all streams and stops when the last stream leaves", async () => {
  let polls = 0;
  let active = 0;
  let peak = 0;
  let drains = 0;
  const watch = createDrainWatcher(async () => {
    peak = Math.max(peak, ++active);
    await pause(5);
    active--;
    if (++polls === 1) throw Error("not yet published");
    return polls >= 3;
  }, 1);
  const cancel = watch(() => assert.fail("disconnected client"));
  cancel();
  for (let i = 0; i < 80; i++) {
    const stop = watch(() => { drains++; stop(); });
  }
  for (let i = 0; i < 200 && !drains; i++) await pause(2);
  assert.equal(peak, 1);
  assert.equal(drains, 80);
  await pause(10);
  assert.equal(polls, 3);
});

test("an abort during a marker read cannot finish the same stream twice", async () => {
  let resolve!: (value: boolean) => void;
  const watch = createDrainWatcher(() => new Promise<boolean>((done) => { resolve = done; }), 1);
  let calls = 0;
  const stop = watch(() => { calls++; });
  await pause(10);
  stop();
  resolve(true);
  await pause(5);
  assert.equal(calls, 0);
});

test("handoff emits a staggered retry, retains the browser cursor and ends the response", async () => {
  for (const needsCursor of [false, true]) {
    let dispatch!: () => void;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        watchStreamDrain(controller, () => controller.close(), {
          watch(fn) { dispatch = fn; return () => {}; }, needsCursor: () => needsCursor,
        });
      },
    });
    dispatch();
    const frame = await new Response(stream).text();
    assert.match(frame, /retry: [12]\d{3}\nevent: app-handoff\ndata: \{\}\n\n$/);
    if (needsCursor) assert.match(frame, /^id: handoff-\d{13}\n/);
    else assert.doesNotMatch(frame, /id:/);
  }
});

test("a viewing handoff before the first event can catch up only in a bounded window", () => {
  const now = Date.now();
  const events = [0, 1, 2].map((n) => ({
    id: String(n), ts: new Date(now - 200 + n * 100).toISOString(),
    sessionId: "test", locationId: "local", type: "test", payloadVersion: 1, payload: {},
  }));
  const replay = (id: string, limit = 5) => selectViewingSessionRealtimeReplayEvents(events, id, limit);
  assert.deepEqual(replay("handoff-" + (now - 100), 1), [events[1]]);
  assert.deepEqual(replay("handoff-" + (now - 61_000)), []);
  assert.deepEqual(replay("handoff-" + (now + 60_000)), []);
  assert.deepEqual(replay("1"), [events[2]]);
  assert.deepEqual(replay("unknown"), []);
});

test("only the four persistent read feeds hand off, and deployment preserves socket admission", () => {
  for (const path of ["notifications/events", "conversations/events", "viewings/sessions/events", "admin/prospecting/deep-runs/stream"]) {
    const source = readFileSync("app/api/" + path + "/route.ts", "utf8");
    assert.match(source, /stopDrain = watchStreamDrain\(controller, onAbort/);
    assert.match(source, /stopDrain\?\.\(\)/);
    assert.match(source, /removeEventListener\("abort", onAbort\)/);
  }
  for (const path of ["admin/scrape-listing", "admin/bazaraki-auth", "conversations/draft-stream", "conversations/summarize-stream", "whatsapp/sync"]) {
    assert.doesNotMatch(readFileSync("app/api/" + path + "/route.ts", "utf8"), /watchStreamDrain/);
  }
  const deploy = readFileSync("deploy-local-build.sh", "utf8");
  assert.match(deploy, /deploy-guard.py publish[\s\S]+mark_rollout published[\s\S]+TARGET_DIR\/.next\/estio-published[\s\S]+ACTIVE_DIR\/.next\/estio-draining[\s\S]+web-slot.py" drain/);
  assert.match(deploy, /rollback_on_error\(\)[\s\S]+systemctl reload caddy[\s\S]+rollback > .*TARGET_DIR\/.next\/estio-draining/);
  assert.match(deploy, /web-slot.py" idle/);
});

// Exercise the deployed route functions with isolated data sources. In particular,
// a slow subscribe can finish after the drain and must not restart heartbeats.

async function openFeed(path: string, slowSubscribe = false) {
  const timers = new Set<number>();
  const disconnects: string[] = [];
  const listeners = new Set<() => void>();
  const abort = new AbortController();
  let resume!: () => void;
  const delayed = new Promise<void>((done) => { resume = done; });
  class Subscriber {
    on() {}
    async subscribe() { if (slowSubscribe) await delayed; }
    disconnect() { disconnects.push(path); }
  }
  const sources: Record<string, unknown> = {
    "next/server": { NextResponse: Response },
    "ioredis": Subscriber,
    "@/lib/contacts/active-location-access": { getActiveContactsAccess: async () => ({ internalUserId: "user", locationId: "loc" }) },
    "@/lib/auth/location-context": { getLocationContext: async () => ({ id: "loc" }) },
    "@/lib/feature-flags": { getConversationFeatureFlags: () => ({ realtimeSse: true }) },
    "@/lib/notifications/feature-flags": { getNotificationFeatureFlags: () => ({ notificationSse: true }) },
    "@/lib/realtime/notification-events": { getNotificationEventsChannel: () => "notification" },
    "@/lib/realtime/conversation-events": { getConversationEventsChannel: () => "conversation" },
    "@/lib/conversations/contact-assignment-access": {},
    "@/lib/viewings/sessions/auth": { resolveViewingSessionRequestContext: async () => ({ sessionId: "test" }) },
    "@/lib/realtime/viewing-session-events": { getViewingSessionEventsChannel: () => "viewing" },
    "@/lib/db": { deepScrapeRun: { findMany: async () => [] } },
    "@clerk/nextjs/server": { auth: async () => ({ userId: "user" }) },
    "@/lib/auth/permissions": { verifyUserIsLocationAdmin: async () => true },
    "@/lib/queue/scraping-queue": { getScrapingQueueDiagnostics: async () => ({ recentFailedJobs: [] }) },
    "@/lib/realtime/stream-drain": {
      watchStreamDrain(controller: ReadableStreamDefaultController<Uint8Array>, close: () => void, options: object) {
        return watchStreamDrain(controller, close, { ...options, watch(fn) {
          listeners.add(fn);
          return () => { listeners.delete(fn); };
        } });
      },
    },
  };
  const handlers = {} as { GET: (r: object) => Promise<Response> };
  const code = ts.transpileModule(readFileSync("app/api/" + path + "/route.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(code, {
    exports: handlers, require: (id: string) => { assert.ok(id in sources, id); return sources[id]; },
    process: { env: {} }, TextEncoder, ReadableStream, Response,
    setInterval: () => { const id = timers.size + 1; timers.add(id); return id; },
    clearInterval: (id: number) => timers.delete(id),
  });
  const result = await handlers.GET({
    nextUrl: new URL("https://local.test/?sessionId=test&locationId=loc"),
    signal: abort.signal, headers: new Headers(),
  });
  await pause(0);
  assert.equal(result.status, 200);
  assert.equal(listeners.size, 1);
  return { abort, listeners, timers, result, resume, disconnects };
}

for (const path of ["notifications/events", "conversations/events", "viewings/sessions/events", "admin/prospecting/deep-runs/stream"]) {
  test(path + " releases subscribers and timers once on drain or abort", async () => {
    for (const mode of ["drain", "abort", "slow"]) {
      const feed = await openFeed(path, mode === "slow");
      if (mode === "abort") feed.abort.abort();
      else for (const signal of feed.listeners) signal();
      feed.abort.abort();
      feed.resume();
      const body = await feed.result.text();
      if (mode === "abort") assert.doesNotMatch(body, /app-handoff/);
      else assert.match(body, /event: app-handoff/);
      if (mode === "drain") assert.match(body, /event: connected/);
      if (path === "viewings/sessions/events" && mode === "drain") assert.match(body, /id: handoff-/);
      assert.equal(feed.listeners.size, 0);
      assert.equal(feed.timers.size, 0);
      assert.deepEqual(feed.disconnects, path.startsWith("admin/") ? [] : [path]);
    }
  });
}
