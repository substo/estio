// scripts/test-mac-reply.sh uses fakes unless --use-subscription explicitly permits four Codex calls.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { dirname } from "node:path";
import { test, after } from "node:test";
import { createMacReplyHandler } from "./companion/mac-reply";
import { createLocalTextAdapter } from "./companion/providers";
import { runNativeProcess } from "./companion/process";
import { readNativeUsage } from "./companion/native-usage";
import { macResult } from "./mac-reply-policy";
import { stockReplyCase } from "./reply-device-policy";
import { readDeviceCommand } from "./devices-policy";
import { defaultReplyRules } from "../conversations/reply-rules";

const native = process.argv[2] === "--use-subscription";
assert.deepEqual(process.argv.slice(2), native ? ["--use-subscription"] : []);
const { TMPDIR, DATABASE_URL } = process.env;
assert.equal(process.env.NODE_ENV, "test");
assert.match(TMPDIR!, /^\/tmp\/mac-draft\.\w{6}\/cli$/);
assert.equal(DATABASE_URL, "postgresql://draft_test@localhost:57346/postgres?host=" + dirname(TMPDIR!) + "&connection_limit=3");
assert.equal(process.env.DIRECT_URL, DATABASE_URL);
let generations = 0;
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
    return { candidates: [{ deviceId, kind: "device_" + provider, model: null, paid: false, delegated: false }] };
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
    provider = native || app === "estio" ? "codex" : "claude";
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
    const sample = stockReplyCase(app, "product");
    let request = sample.sample + " [SYNTHETIC-" + app + "-01]";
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
    assert.equal(await admin.changeMacPermission("other-workspace", 0, allow), false);
    assert.equal(await admin.changeMacPermission(locationId, 0, allow), true);
    process.env.STUDIO_REPLY_DRAFT_ADAPTERS = (app === "estio" ? "substo" : "estio") + "/" + provider;
    assert.equal(await inbox.getMacReplyOffer(target), null);
    process.env.STUDIO_REPLY_DRAFT_ADAPTERS = app + "/" + provider;
    assert.equal(await inbox.getMacReplyOffer({ ...target, enquiry: "paste" } as typeof target), null);
    for (const key of ["translation", "dealParticipant", "notes", "knowledge"])
      assert.equal(await inbox.getMacReplyOffer({ ...target, [key]: "PRIVATE_EXTRA" }), null);
    assert.equal(await inbox.getMacReplyOffer({ ...target, accountId: "other" }), null);
    const offer = await inbox.getMacReplyOffer(target);
    assert.ok(offer);
    const args = { requestId: offer.requestId, token: offer.token, consent: true as const };
    const denied = { ...args, consent: false };
    assert.equal((await inbox.startMacReply(target, denied as typeof args)).status, "failed");
    assert.equal((await inbox.startMacReply(target, { ...args, token: "0".repeat(64) })).status, "failed");
    assert.equal((await inbox.readMacReply(target, args.requestId, true)).status, "cancelled");
    assert.equal((await inbox.startMacReply(target, args)).status, "cancelled");
    const newReview = async () => {
      const review = await inbox.getMacReplyOffer(target);
      assert.ok(review);
      assert.equal(review.message, request);
      assert.equal(review.style, "Keep it short.");
      assert.equal(review.procedure, "Business role: product\n" + sample.procedure);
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
    let calls = 0, expectedCalls = 1;
    let captured = "";
    const adapter = createLocalTextAdapter(provider, async (req) => {
      if (native && !req.subscriptionGeneration) {
        assert.equal(req.command, "codex");
        assert.ok(["--version", "exec --help", "login status"].includes(req.args.join(" ")));
        return runNativeProcess(req);
      }
      if (req.args[0] === "--version") return { stdout: "1.2.3", stderr: "" };
      if (req.args.includes("--help"))
        return {
          stdout:
            "--ignore-user-config --ignore-rules --ephemeral --output-schema --json --safe-mode --restricted --tools --strict-mcp-config --json-schema --no-session-persistence",
          stderr: "",
        };
      if (req.args[0] === "login") return { stdout: "Logged in using ChatGPT", stderr: "" };
      if (req.args[0] === "auth") return { stdout: '{"loggedIn":true,"authMethod":"claude.ai"}', stderr: "" };
      assert.equal(req.subscriptionGeneration, provider);
      assert.equal(++calls, expectedCalls, "never retry an uncertain generation");
      assert.ok(++generations <= 4);
      captured = req.input!;
      assert.ok(captured.includes("reply_device_draft"));
      assert.deepEqual(JSON.parse(captured.split("\n").at(-1)!), {
        message: request, style: "Keep it short.", procedure: "Business role: product\n" + sample.procedure,
      });
      assert.doesNotMatch(captured, /EARLIER_SECRET|PRIVATE_NOTES|PRIVATE_EXTRA|clerk|workspace|inbound-|thread-/);
      if (native) {
        assert.equal(req.command, "codex");
        for (const flag of ['forced_login_method="chatgpt"', 'web_search="disabled"', "--ignore-user-config", "--ephemeral"])
          assert.ok(req.args.includes(flag));
        if (calls === 1) return runNativeProcess(req);
      }
      if (calls === 2) {
        // A revocation after completion does not prove that permission changed during generation.
        let revoke: Promise<boolean> | undefined;
        let revoked = false, outputSeen = false, outputBeforeRevocation = false, lines = "";
        const observe = (chunk: Buffer) => {
          req.onStdout?.(chunk);
          lines += chunk.toString("utf8");
          const events = lines.split("\n");
          lines = events.pop()!;
          for (const line of events) {
            let event;
            try { event = JSON.parse(line); } catch { continue; }
            if (event?.type === "turn.started" && !revoke)
              revoke = admin.changeMacPermission(locationId, 1, null).then(ok => revoked = ok, () => false);
            if (event?.item?.type === "agent_message" || event?.type === "turn.completed") {
              outputSeen = true;
              outputBeforeRevocation ||= !revoked;
            }
          }
        };
        const response = native ? await runNativeProcess({ ...req, onStdout: observe }) : undefined;
        if (native) {
          assert.ok(revoked, "permission must be off before the CLI exits");
        } else {
          observe(Buffer.from('{"type":"turn.'));
          observe(Buffer.from('started"}\n'));
          await revoke;
          observe(Buffer.from('{"type":"turn.completed"}\n'));
        }
        assert.equal(await revoke, true);
        assert.equal(outputSeen, true);
        assert.equal(outputBeforeRevocation, false);
        assert.equal(await inbox.getMacReplyOffer(target), null);
        if (response) return response;
      }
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
      usage: async () => native ? readNativeUsage() : {},
      adapter: selected => { assert.equal(selected, provider); return adapter; },
    });
    const generate = async (item: typeof job) => {
      const result = macResult.parse(await handler(item, { workerId: worker, signal: AbortSignal.timeout(105000) }));
      assert.equal(result.requestId, item.payload.requestId);
      assert.equal(result.executionUsage.provider, provider);
      assert.equal(result.executionUsage.funding, "subscription");
      // The isolated device has no heartbeat loop. Keep it online for the permission check.
      await db.$executeRaw`UPDATE studio.studio_devices SET seen_at=now() WHERE id=${deviceId}::uuid`;
      return result;
    };
    const result = await generate(job);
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
    await db.$disconnect();
    const accepted = await inbox.readMacReply(target, args.requestId);
    assert.equal(accepted.status, "completed");
    assert.equal(accepted.reply, result.output.reply);
    if (native) {
      console.log(JSON.stringify({ app, prompt: captured }));
      console.log(JSON.stringify({ app, reply: accepted.reply, usage: result.executionUsage }));
    } else assert.equal(accepted.reply, "Which setup step do you need help with?");
    args.requestId = randomUUID();
    assert.equal((await start()).status, "failed", "a used offer cannot create a fresh request");
    request = sample.sample + " [SYNTHETIC-" + app + "-02]";
    await db.message.update({ where: { id: target.latestMessageId }, data: { body: request } });
    await newReview();
    assert.equal((await start()).status, "queued");
    const pending = await claim();
    assert.ok(pending);
    expectedCalls = 2;
    const discarded = await generate(pending);
    assert.equal((await admin.readMacPermission(locationId))?.approved, false);
    assert.equal(await admin.changeMacPermission(locationId, 2, allow), true);
    assert.equal(await complete(pending, discarded), false);
    assert.ok(!(await inbox.readMacReply(target, args.requestId)).reply);
    assert.equal(cache.has("studio:reply-preview:" + pending.id), false);
    assert.equal(await claim(), null);
    const durable = JSON.stringify(await db.$queryRaw`select payload,result from studio.studio_jobs`);
    assert.doesNotMatch(durable, /SYNTHETIC-|PRIVATE_NOTES|EARLIER_SECRET/);
    for (const draft of [result, discarded]) assert.ok(!durable.includes(JSON.stringify(draft.output.reply)));
    if (native) console.log(JSON.stringify({ app, revokedBeforeOutput: true, discarded: true, calls }));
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
    assert.equal(calls, 2);
  });
