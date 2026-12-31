// Run via scripts/test-mac-reply.sh. The two fake subscriptions cannot make network calls.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test, after } from "node:test";
import { createMacReplyHandler } from "./companion/mac-reply";
import { createLocalTextAdapter } from "./companion/providers";
import { readDeviceCommand } from "./devices-policy";
import { defaultReplyRules } from "../conversations/reply-rules";

const { HOME, DATABASE_URL } = process.env;
assert.match(HOME!, /^\/tmp\/mac-draft\.\w+$/);
assert.equal(DATABASE_URL, "postgresql://draft_test@localhost:57346/postgres?host=" + HOME + "&connection_limit=3");
global.fetch = async () => {
  throw Error("no network");
};
function stub(name: string, exports: unknown) {
  require.cache[require.resolve(name)] = { exports, loaded: true } as NodeModule;
}
let app: "estio" | "substo" = "estio",
  accountId = "",
  locationId = "",
  deviceId = "",
  userId = "";
let provider: "codex" | "claude" = "codex";
const cache = new Map<string, string>();
stub("server-only", {});
stub(
  "ioredis",
  class {
    on() {}
    ping() {
      return "PONG";
    }
    get(k: string) {
      return cache.get(k);
    }
    async del(k: string) {
      cache.delete(k);
    }
    set(k: string, v: string, px: string, ttl: number, nx: string) {
      assert.equal(px, "PX");
      assert.equal(nx, "NX");
      assert.ok(ttl > 0 && ttl <= 240000);
      if (cache.has(k)) return null;
      cache.set(k, v);
      return "OK";
    }
  },
);
stub("@clerk/nextjs/server", { auth: async () => ({ userId: accountId, sessionId: "session", actor: null }) });
stub("next/headers", {
  headers: async () => new Headers({ host: app === "estio" ? "estio.co" : "substo.com" }),
  cookies: async () => ({ get: (key: string) => (key === "active_location_id" ? { value: locationId } : undefined) }),
});
stub("next/cache", { revalidatePath() {}, unstable_cache: (f: unknown) => f });
stub("./access", { getStudioAccess: async () => ({ app, locationId, userId: accountId, role: "ADMIN" }) });
stub("@/lib/auth/request-realm", { getRequestAuthRealm: async () => app });
stub("../ai/location-ai-route", {
  resolveLocationAiRoute: async (id: string, operation: string) => {
    assert.equal(id, locationId);
    assert.equal(operation, "reply_device_draft");
    return { candidates: [{ deviceId, kind: "device_" + provider, model: "fixture", paid: false, delegated: false }] };
  },
});
stub("../ai/routing-store", { readLocationAiRouting: async () => ({ version: 1 }) });
const db: typeof import("@/lib/db").default = require("@/lib/db").default;
const queue: typeof import("./mac-reply-queue") = require("./mac-reply-queue");

const admin: typeof import("@/app/(main)/settings/conversations/mac-permission-actions") = require("@/app/(main)/settings/conversations/mac-permission-actions");
const inbox: typeof import("@/app/(main)/admin/conversations/mac-reply-actions") = require("@/app/(main)/admin/conversations/mac-reply-actions");
after(async () => db.$disconnect());
for (const edition of ["estio", "substo"] as const)
  test(edition + " restricted Mac workflow", async () => {
    app = edition;
    provider = app === "estio" ? "codex" : "claude";
    accountId = app + "-clerk";
    locationId = app + "-workspace";
    userId = app + "-user";
    deviceId = randomUUID();
    const target = {
      locationId,
      accountId,
      contactId: "person-" + app,
      conversationId: "thread-" + app,
      latestMessageId: "inbound-" + app,
    };
    const hash = (app === "estio" ? "a" : "b").repeat(64),
      worker = "mac:fixture";
    const request = "How do I use the software on my Mac?";
    await db.location.create({ data: { id: locationId, name: app, authRealm: app } });
    await db.user.create({
      data: {
        id: userId,
        clerkId: accountId,
        email: app + "@example.test",
        authRealm: app,
        locations: { connect: { id: locationId } },
        locationRoles: { create: { locationId, role: "ADMIN" } },
      },
    });
    await db.$executeRaw`insert into access_request values(${app},${accountId},'active')`;
    await db.contact.create({
      data: { id: target.contactId, locationId, status: "active", notes: "PRIVATE_NOTES", assignedUserId: userId },
    });
    await db.conversation.create({ data: { id: target.conversationId, locationId, contactId: target.contactId } });
    for (const [index, body] of ["EARLIER_SECRET", request].entries())
      await db.message.create({
        data: {
          conversationId: target.conversationId,
          id: index ? target.latestMessageId : "old-" + app,
          type: index ? "SMS" : "TYPE_NOTE",
          status: "read",
          createdAt: new Date(100000 + index * 1000),
          direction: "inbound",
          body,
        },
      });
    await db.settingsDocument.create({
      data: {
        scopeType: "LOCATION",
        scopeId: locationId,
        domain: "location.replies",
        payload: { ...defaultReplyRules, setup: { role: "product", profileVersion: 1 }, style: "Keep it short." },
      },
    });
    await db.$executeRaw`insert into studio.studio_location_members(role,location_app,location_id,clerk_user_id)
    values('admin',${app},${locationId},${accountId})`;
    await db.$executeRaw`insert into studio.studio_devices(id,location_id,app,name,created_by,token_hash,request_id,allowed_kinds,
    seen_at,processing_enabled,config_version,applied_config_version,config_status,desired_config,report)
    values(${deviceId}::uuid,${locationId},${app},'Fixture Mac',${accountId},${hash},gen_random_uuid(),
      array['studio.diagnostic','studio.text_run'],now(),true,1,1,'applied','{"features":{"text":true}}',
      '{"replyDraftVersion":1,"nativeSubscriptionVersion":1,"textRouteVersion":1,"handlers":["studio.reply_draft"]}')`;
    delete process.env.STUDIO_REPLY_DRAFT_ADAPTERS;
    assert.equal(await inbox.getMacReplyOffer(target), null);
    process.env.STUDIO_REPLY_DRAFT_ADAPTERS = app + "/" + provider;
    assert.equal(await inbox.getMacReplyOffer(target), null);
    const allow = { deviceId, provider, consent: true as const };
    assert.equal(await admin.changeMacPermission(locationId, 0, allow), true);
    assert.equal(await inbox.getMacReplyOffer({ ...target, enquiry: "paste" } as typeof target), null);
    assert.equal(await inbox.getMacReplyOffer({ ...target, accountId: "other" }), null);
    const offer = await inbox.getMacReplyOffer(target);
    assert.ok(offer);
    const args = { requestId: offer.requestId, token: offer.token, consent: true as const };
    assert.equal((await inbox.startMacReply(target, { ...args, token: "0".repeat(64) })).status, "failed");
    assert.equal((await inbox.readMacReply(target, args.requestId, true)).status, "cancelled");
    assert.equal((await inbox.startMacReply(target, args)).status, "cancelled");
    const newReview = async () => {
      const review = await inbox.getMacReplyOffer(target);
      assert.ok(review);
      args.requestId = review.requestId;
      args.token = review.token;
    };
    await newReview();
    const start = () => inbox.startMacReply(target, args);
    const claim = () => queue.claimMacReply(hash, app, worker, 120);
    assert.deepEqual(
      (await Promise.all([start(), start()])).map((r) => r.status),
      ["queued", "queued"],
    );
    await db.$executeRaw`insert into studio.studio_knowledge_embedding_work values(${locationId},${deviceId}::uuid,'leased',now()+interval '60 seconds')`;
    assert.ok(!(await claim()), "respect the shared Mac resource lease");
    await db.$executeRaw`delete from studio.studio_knowledge_embedding_work where location_id=${locationId}`;
    const claimed = (await Promise.all([claim(), claim()])).filter(Boolean);
    assert.equal(claimed.length, 1);
    const job = claimed[0]!;
    await assert.rejects(
      db.$executeRaw`update studio.studio_jobs set payload='{}' where id=${job.id}::uuid`,
      /cannot be reassigned/,
    );
    await assert.rejects(
      db.$executeRaw`update studio.studio_jobs set status='queued' where id=${job.id}::uuid`,
      /cannot be reassigned/,
    );
    let calls = 0;
    const adapter = createLocalTextAdapter(provider, async (req) => {
      if (req.args[0] === "--version") return { stdout: "1.2.3", stderr: "" };
      if (req.args.includes("--help"))
        return {
          stdout:
            "--ignore-user-config --ignore-rules --ephemeral --output-schema --json --safe-mode --restricted --tools --strict-mcp-config --json-schema --no-session-persistence",
          stderr: "",
        };
      if (req.args[0] === "login") return { stdout: "Logged in using ChatGPT", stderr: "" };
      if (req.args[0] === "auth") return { stdout: '{"loggedIn":true,"authMethod":"claude.ai"}', stderr: "" };
      calls++;
      assert.ok(
        req.input!.includes(request) &&
          req.input!.includes("Keep it short.") &&
          req.input!.includes("reply_device_draft"),
      );
      assert.doesNotMatch(req.input!, /EARLIER_SECRET|PRIVATE_NOTES|clerk|workspace|inbound-|thread-/);
      const output = { reply: "Which setup step do you need help with?" };
      const events =
        provider === "codex"
          ? [
              { type: "item.completed", item: { type: "agent_message", text: JSON.stringify(output) } },
              { type: "turn.completed" },
            ]
          : [{ type: "result", subtype: "success", is_error: false, structured_output: output }];
      return { stdout: events.map((e) => JSON.stringify(e)).join("\n"), stderr: "" };
    });
    const handler = createMacReplyHandler({
      deviceId,
      queue: {
        extend: async (jobId, workerId, leaseSeconds, leaseToken) =>
          (await queue.finishMacReply(hash, app, "extend", { workerId, jobId, leaseSeconds, leaseToken })) === true,
      },
      enabled: () => true,
      configVersion: () => 1,
      usage: async () => ({}),
      adapter: () => adapter,
    });
    const result = await handler(job, { workerId: worker, signal: new AbortController().signal });
    const complete = (item: typeof job, output: typeof result) =>
      queue.finishMacReply(
        hash,
        app,
        "complete",
        readDeviceCommand("complete", {
          workerId: worker,
          jobId: item.id,
          leaseToken: item.lease_token,
          result: output,
        }),
      );
    assert.equal(await complete(job, result), true);
    assert.equal(await complete(job, result), false);
    assert.equal(calls, 1);
    assert.equal((await inbox.readMacReply(target, args.requestId)).reply, "Which setup step do you need help with?");
    assert.doesNotMatch(
      JSON.stringify(await db.$queryRaw`select payload,result from studio.studio_jobs`),
      /software on my Mac|Which setup step|PRIVATE_NOTES/,
    );
    args.requestId = randomUUID();
    assert.equal((await start()).status, "failed", "a used offer cannot create a fresh request");
    await newReview();
    assert.equal((await start()).status, "queued");
    const pending = await claim();
    assert.ok(pending);
    assert.equal(await admin.changeMacPermission(locationId, 1, null), true);
    assert.equal(await admin.changeMacPermission(locationId, 2, allow), true);
    assert.equal(await complete(pending, { ...result, requestId: args.requestId }), false);
    assert.equal((await inbox.readMacReply(target, job.payload.requestId)).reply, undefined);
    await newReview();
    assert.equal((await start()).status, "queued");
    await db.$executeRaw`update access_request set state='suspended',version=version+1 where realm=${app}`;
    assert.equal(await claim(), null);
    await db.$executeRaw`update access_request set state='active',version=version+1 where realm=${app}`;
    assert.equal((await start()).status, "failed");
    await newReview();
    assert.equal((await start()).status, "queued");
    const interrupted = await claim();
    assert.ok(interrupted);
    let interruptedCalls = 0;
    const lateAdapter = createLocalTextAdapter(provider, async (req) => {
      if (req.args[0] === "--version") return { stdout: "1.2.3", stderr: "" };
      if (req.args.includes("--help"))
        return {
          stdout:
            "--ignore-user-config --ignore-rules --ephemeral --output-schema --json --safe-mode --restricted --tools --strict-mcp-config --json-schema --no-session-persistence",
          stderr: "",
        };
      if (req.args[0] === "login" || req.args[0] === "auth") {
        await inbox.readMacReply(target, args.requestId, true);
        return {
          stdout: provider === "codex" ? "Logged in using ChatGPT" : '{"loggedIn":true,"authMethod":"claude.ai"}',
          stderr: "",
        };
      }
      interruptedCalls++;
      throw Error("cancelled job reached subscription");
    });
    const interruptedHandler = createMacReplyHandler({
      deviceId,
      enabled: () => true,
      configVersion: () => 1,
      usage: async () => ({}),
      adapter: () => lateAdapter,
      queue: {
        extend: async (jobId, workerId, leaseSeconds, leaseToken) =>
          (await queue.finishMacReply(hash, app, "extend", { workerId, jobId, leaseSeconds, leaseToken })) === true,
      },
    });
    await assert.rejects(interruptedHandler(interrupted, { workerId: worker, signal: new AbortController().signal }));
    assert.equal(interruptedCalls, 0);
    assert.equal((await inbox.readMacReply(target, args.requestId)).status, "cancelled");
    await newReview();
    assert.equal((await start()).status, "queued");
    await db.message.update({ where: { id: target.latestMessageId }, data: { body: "Please stop contacting me." } });
    assert.equal(await claim(), null);
    assert.equal(await inbox.getMacReplyOffer(target), null);
    assert.equal(calls, 1);
  });
